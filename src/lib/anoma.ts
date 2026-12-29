import {
  attachNullifiers,
  AuthorityVerifyingKey,
  calculateLabelRef,
  calculateValueRefFromAuth,
  deserializeResourcesPayload,
  NullifierKey,
  pickNonEphemeralResources,
  type ResourceWithNullifier,
  type UserKeyring,
} from "@anomaorg/anoma-app-sdk";
import { bytesToHex, hexToBytes, isAddressEqual, type Address, type Hex } from "viem";
import { HttpError, postJson, requestJson } from "./http";

export const BACKEND = "https://pay.v2.prod.heliax.app";
export const INDEXER = "https://galileo.v2.prod.heliax.app";
export const BNB_CHAIN_ID = 56;

export type Token = { symbol: string; name: string; decimals: number; address: Address };
export type ChainConfig = {
  chain: string;
  chainId: number;
  enabled: boolean;
  forwarderAddress: Address;
  transferLogicVerifyingKey: string;
  tokens: Token[];
};
export type Balance = { token: Token; amount: bigint };

type TagsResponse = {
  resources: {
    chain: number;
    resources: { resource_payload: { blob: string }; transaction_hash: string; transaction_timestamp: number }[];
  }[];
};
type SpentResponse = { chain_id: number; nullifiers: { tag: string }[] }[];

const canonical = (hex: string) => hex.replace(/^0x/, "").toLowerCase();
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

export async function loadBnbChain(): Promise<ChainConfig> {
  const { configurations } = await requestJson<{ configurations: ChainConfig[] }>(`${BACKEND}/configuration/all`);
  const chain = configurations.find(item => item.chainId === BNB_CHAIN_ID);
  if (!chain?.enabled) throw new Error("AnomaPay has paused BNB Chain. Your money is safe. Try again later.");
  return chain;
}

/**
 * The indexer needs the discovery key to find payments addressed to us. With it,
 * AnomaPay can tell which payments are ours, but can't open or spend them.
 */
function fetchPayments(keyring: UserKeyring): Promise<TagsResponse> {
  const secret = bytesToHex(keyring.discoveryKeyPair.privateKey);
  // Share one request between overlapping checks. Registering twice at once trips the rate limit.
  const running = inFlight.get(secret);
  if (running) return running;
  const request = readOrRegister(keyring, secret).finally(() => inFlight.delete(secret));
  inFlight.set(secret, request);
  return request;
}
const inFlight = new Map<string, Promise<TagsResponse>>();

async function readOrRegister(keyring: UserKeyring, secret: Hex): Promise<TagsResponse> {
  const read = () => requestJson<TagsResponse>(`${INDEXER}/tags`, { headers: { "x-discovery-key": secret } });
  try {
    return await read();
  } catch (error) {
    // A discovery key the indexer hasn't seen before gets a 401 (404 on older versions).
    if (!(error instanceof HttpError) || ![401, 404].includes(error.status)) throw error;
    await postJson(`${INDEXER}/add_key`, {
      public_key: bytesToHex(keyring.discoveryKeyPair.publicKey),
      secret_key: secret,
    });
    return read();
  }
}

/** Anyone can send us a payment that only looks real, so compare its contents with what AnomaPay would create. */
export function isGenuine(item: ResourceWithNullifier, keyring: UserKeyring, chain: ChainConfig): boolean {
  const { encoded } = item;
  const owner = new AuthorityVerifyingKey(keyring.authorityKeyPair.publicKey);
  return (
    item.chainId === chain.chainId &&
    isAddressEqual(item.forwarder, chain.forwarderAddress) &&
    encoded.logicRef === base64(hexToBytes(`0x${canonical(chain.transferLogicVerifyingKey)}`)) &&
    encoded.labelRef === base64(calculateLabelRef(chain.forwarderAddress, item.erc20TokenAddress).toBytes()) &&
    encoded.valueRef ===
      base64(calculateValueRefFromAuth(owner, bytesToHex(keyring.encryptionKeyPair.publicKey)).toBytes()) &&
    encoded.nkCommitment === base64(keyring.nullifierKeyPair.cnk)
  );
}

export async function loadBalances(keyring: UserKeyring, chain: ChainConfig): Promise<Balance[]> {
  const { resources } = await fetchPayments(keyring);
  const opened = await deserializeResourcesPayload(
    keyring.encryptionKeyPair.privateKey,
    resources.flatMap(group =>
      group.resources.map(item => ({
        payload: `0x${canonical(item.resource_payload.blob)}` as Hex,
        transactionHash: item.transaction_hash,
        transactionTimestamp: item.transaction_timestamp,
        chainId: group.chain,
      }))
    )
  );
  const mine = attachNullifiers(
    pickNonEphemeralResources(opened),
    new NullifierKey(keyring.nullifierKeyPair.nk)
  ).filter(item => isGenuine(item, keyring, chain));

  const spent = new Set<string>();
  if (mine.length > 0) {
    const response = await postJson<SpentResponse>(`${INDEXER}/nullifying-transactions`, {
      nullifiers: mine.map(item => item.nullifierHex),
    });
    for (const group of response) for (const { tag } of group.nullifiers) spent.add(canonical(tag));
  }
  return sumBalances(
    mine.map(item => ({ id: canonical(item.nullifierHex), token: item.erc20TokenAddress, amount: item.encoded.quantity })),
    spent,
    chain.tokens
  );
}

export function sumBalances(
  payments: { id: string; token: Address; amount: bigint }[],
  spent: ReadonlySet<string>,
  tokens: Token[]
): Balance[] {
  const unique = new Map(payments.map(payment => [payment.id, payment]));
  return tokens.flatMap(token => {
    let amount = 0n;
    for (const payment of unique.values())
      if (!spent.has(payment.id) && isAddressEqual(payment.token, token.address)) amount += payment.amount;
    return amount > 0n ? [{ token, amount }] : [];
  });
}
