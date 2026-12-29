import { Ciphertext, getUserPublicKeysFromKeyring, NullifierKey, PublicKey, Resource, SecretKey, TransferBuilder, type EncodedResource } from "@anomaorg/anoma-app-sdk";
import { bytesToHex, concatBytes, hexToBytes, type Hex } from "viem";
import type { Account } from "../../src/lib/account";
import type { ChainConfig, Token } from "../../src/lib/anoma";

const raw = (text: string) => Uint8Array.from(atob(text), character => character.charCodeAt(0));
const little = (value: bigint, size: number) => Uint8Array.from({ length: size }, (_, i) => Number((value >> BigInt(8 * i)) & 255n));
const address = (value: Hex) => concatBytes([little(20n, 8), hexToBytes(value)]);

const contents = (resource: EncodedResource, chain: ChainConfig, token: Token) =>
  concatBytes([
    raw(resource.logicRef),
    raw(resource.labelRef),
    little(resource.quantity, 16),
    raw(resource.valueRef),
    Uint8Array.of(resource.isEphemeral ? 1 : 0),
    raw(resource.nonce),
    raw(resource.nkCommitment),
    raw(resource.randSeed),
    address(chain.forwarderAddress),
    address(token.address),
  ]);

/** Seals a payment the way AnomaPay does on chain. The byte layout was read from a real BNB Chain payment. */
export async function sealPayment(account: Account, chain: ChainConfig, token: Token, quantity: bigint) {
  const { client } = await TransferBuilder.init(chain.transferLogicVerifyingKey);
  const to = getUserPublicKeysFromKeyring(account.keyring);
  const resource = client.createTransferResource({ forwarderAddress: chain.forwarderAddress, token: token.address, quantity, receiverPublicKeys: to });
  return seal(account, chain, token, resource.encode());
}

function seal(account: Account, chain: ChainConfig, token: Token, resource: EncodedResource) {
  const to = getUserPublicKeysFromKeyring(account.keyring);
  const words = Ciphertext.encrypt(contents(resource, chain, token), new PublicKey(to.encryptionPublicKey), SecretKey.random()).asWords();
  const blob = new Uint8Array(words.length * 4);
  words.forEach((word, i) => new DataView(blob.buffer).setUint32(i * 4, word >>> 0, true));
  return { resource_payload: { blob: bytesToHex(blob).slice(2), id: "0" }, transaction_hash: `0x${"ab".repeat(32)}`, transaction_timestamp: 1_798_000_000 };
}

type WireItem = { nullifierKey?: string; resource: Record<string, unknown> };
export type Wire = { resources: { consumed?: WireItem; created?: WireItem }[] };

/** What the indexer would list once a submitted transaction is on chain: our new payments and the spent ones. */
export function land(account: Account, chain: ChainConfig, token: Token, wire: Wire) {
  const read = ({ resource }: WireItem) => {
    const fields = Object.entries(resource).map(([key, value]) => [key.replace(/_[a-z]/g, part => part[1]!.toUpperCase()), value]);
    const encoded = Object.fromEntries(fields) as EncodedResource;
    return { ...encoded, quantity: BigInt(encoded.quantity) };
  };
  const mine = btoa(String.fromCharCode(...account.keyring.nullifierKeyPair.cnk));
  const key = new NullifierKey(account.keyring.nullifierKeyPair.nk);
  const created = wire.resources.flatMap(item => (item.created ? [read(item.created)] : []));
  const consumed = wire.resources.flatMap(item => (item.consumed ? [read(item.consumed)] : []));
  return {
    held: created.filter(item => !item.isEphemeral && item.nkCommitment === mine).map(item => seal(account, chain, token, item)),
    spent: consumed.filter(item => !item.isEphemeral).map(item => Resource.decode(item).nullifier(key).toHex().replace(/^0x/, "").toLowerCase()),
  };
}
