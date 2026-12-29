import { TransferBuilder, type Parameters, type UserKeyring } from "@anomaorg/anoma-app-sdk";
import {
  BaseError,
  bytesToBigInt,
  createPublicClient,
  createWalletClient,
  custom,
  erc20Abi,
  hexToBytes,
  UserRejectedRequestError,
  type Address,
  type EIP1193Provider,
  type Hex,
} from "viem";
import { bsc } from "viem/chains";
import { BNB_CHAIN_ID, type ChainConfig, type Token } from "./anoma";
import { PERMIT2 } from "./send";
import { estimateWith, PaymentError, type Estimate } from "./transaction";

const SIGNATURE_LIFETIME = 5 * 60;

const TYPES = {
  PermitWitnessTransferFrom: [
    { name: "permitted", type: "TokenPermissions" },
    { name: "spender", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
    { name: "witness", type: "Witness" },
  ],
  TokenPermissions: [
    { name: "token", type: "address" },
    { name: "amount", type: "uint256" },
  ],
  Witness: [{ name: "actionTreeRoot", type: "bytes32" }],
} as const;

const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const prefixed = (hex: string) => `0x${hex.replace(/^0x/, "")}` as Hex;

export const permitFor = (request: { chain: ChainConfig; token: Token; amount: bigint; nonce: Uint8Array; deadline: number; root: Hex }) =>
  ({
    domain: { name: "Permit2", chainId: BNB_CHAIN_ID, verifyingContract: PERMIT2 },
    types: TYPES,
    primaryType: "PermitWitnessTransferFrom",
    message: {
      permitted: { token: request.token.address, amount: request.amount },
      spender: request.chain.forwarderAddress,
      nonce: bytesToBigInt(request.nonce),
      deadline: BigInt(request.deadline),
      witness: { actionTreeRoot: request.root },
    },
  }) as const;
export type Permit = ReturnType<typeof permitFor>;

/** The contract needs a plain 65-byte signature whose last byte is 27 or 28. Some wallets write 0 or 1. */
export function readSignature(signature: Hex): Uint8Array {
  const bytes = hexToBytes(signature);
  if (bytes.length !== 65) throw new PaymentError("refused", "This kind of wallet can't sign AnomaPay deposits. Use a regular wallet such as MetaMask or Rabby.");
  if (bytes[64]! < 27) bytes[64]! += 27;
  return bytes;
}

/** Builds a deposit and has the wallet sign it. The signature covers this exact deposit and nothing else. */
export async function prepareDeposit(request: {
  keyring: UserKeyring;
  chain: ChainConfig;
  token: Token;
  amount: bigint;
  from: Address;
  sign: (permit: Permit) => Promise<Hex>;
  estimate?: Estimate;
  now?: number;
}): Promise<Parameters> {
  const { keyring, chain, token, amount, from } = request;
  const builder = await TransferBuilder.init(chain.transferLogicVerifyingKey);
  const mint = builder.client.createMintResources({ userAddress: from, forwarderAddress: chain.forwarderAddress, token: token.address, quantity: amount, keyring });
  const nonce = crypto.getRandomValues(new Uint8Array(32));
  const build = (signature: Uint8Array, deadline: number) =>
    builder.buildMintParameters(mint, { deadline, nonce: base64(nonce), signature: base64(signature) }, from, token.address, keyring);
  const deadline = () => Math.floor((request.now ?? Date.now()) / 1000) + SIGNATURE_LIFETIME;

  const placeholder = new Uint8Array(65);
  placeholder[64] = 27;
  const fee = await (request.estimate ?? estimateWith(chain, token))(build(placeholder, deadline()));
  if (fee > 0n) throw new PaymentError("refused", "AnomaPay has started charging for deposits, which Farsend can't pay yet. No money moved.");

  const until = deadline();
  const root = prefixed(mint.actionTree.root().toHex());
  return build(readSignature(await request.sign(permitFor({ chain, token, amount, nonce, deadline: until, root }))), until);
}

export type WalletOption = { id: string; name: string; provider: EIP1193Provider };

/** Finds browser wallets that announce themselves, plus older ones that only set `window.ethereum`. */
export async function findWallets(): Promise<WalletOption[]> {
  const found = new Map<string, WalletOption>();
  const listen = (event: Event) => {
    const { info, provider } = (event as CustomEvent<{ info: { uuid: string; name: string }; provider: EIP1193Provider }>).detail;
    found.set(info.uuid, { id: info.uuid, name: info.name, provider });
  };
  window.addEventListener("eip6963:announceProvider", listen);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  await new Promise(resolve => setTimeout(resolve, 150));
  window.removeEventListener("eip6963:announceProvider", listen);
  const legacy = (window as { ethereum?: EIP1193Provider }).ethereum;
  if (found.size === 0 && legacy) found.set("legacy", { id: "legacy", name: "Browser wallet", provider: legacy });
  return [...found.values()];
}

export type ConnectedWallet = Awaited<ReturnType<typeof connect>>;

export async function connect({ name, provider }: WalletOption) {
  const wallet = createWalletClient({ chain: bsc, transport: custom(provider) });
  const reader = createPublicClient({ chain: bsc, transport: custom(provider) });
  const [address] = await wallet.requestAddresses();
  if (!address) throw new Error("The wallet didn't share an address.");

  const useBnbChain = async () => {
    if ((await wallet.getChainId()) === bsc.id) return;
    try {
      await wallet.switchChain({ id: bsc.id });
    } catch (error) {
      if (wasRejected(error)) throw error;
      await wallet.addChain({ chain: bsc });
      await wallet.switchChain({ id: bsc.id });
    }
  };
  await useBnbChain();

  return {
    name,
    address,
    useBnbChain,
    balanceOf: (token: Token) => reader.readContract({ address: token.address, abi: erc20Abi, functionName: "balanceOf", args: [address] }),
    allowance: (token: Token) => reader.readContract({ address: token.address, abi: erc20Abi, functionName: "allowance", args: [address, PERMIT2] }),
    approve: async (token: Token, amount: bigint) => {
      const hash = await wallet.writeContract({ account: address, address: token.address, abi: erc20Abi, functionName: "approve", args: [PERMIT2, amount] });
      const receipt = await reader.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("The approval failed on BNB Chain. No money moved.");
    },
    sign: (permit: Permit) => wallet.signTypedData({ account: address, ...permit }),
  };
}

export const wasRejected = (error: unknown) =>
  (error instanceof BaseError && !!error.walk(item => item instanceof UserRejectedRequestError)) ||
  (error as { code?: unknown } | null)?.code === 4001;

export const depositMessage = (error: unknown) =>
  wasRejected(error)
    ? "You cancelled it in your wallet. No money moved."
    : error instanceof BaseError
      ? error.shortMessage
      : error instanceof Error
        ? error.message
        : "Something went wrong. Try again.";
