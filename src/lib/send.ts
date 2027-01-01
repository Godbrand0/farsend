import {
  decodePayAddress,
  getConsumedResources,
  getUserPublicKeysFromKeyring,
  NullifierKey,
  ParametersDraftResolver,
  PayloadBuilder,
  Resource,
  TransferBuilder,
  type Parameters,
  type UserKeyring,
} from "@anomaorg/anoma-app-sdk";
import { formatUnits, getAddress, isAddressEqual, zeroAddress, type Address } from "viem";
import type { Account } from "./account";
import { feeKeys, paymentId, sdkChain, sdkToken, type ChainConfig, type Payment, type Token } from "./anoma";
import { firmQuote, refundAddress, type Crossing } from "./near";
import { readDestination, type ChainId } from "./route";
import { estimateWith, PaymentError, settleFee, type Estimate } from "./transaction";

export const PERMIT2: Address = "0x000000000022D473030F116dDEE9F6B43aC78BA3";

/** AnomaPay allows more, but large proofs have been reported to fail. */
export const MAX_PIECES = 10;

export type Prepared = { transaction: Parameters; fee: bigint; amount: bigint; token: Token; to: string; spends: string[]; across?: Across };
export type Across = { crossing: Crossing; atLeast: string; seconds: number; payBefore: number };

/** Money sent to one of these contracts would be lost. */
const isContract = (address: Address, chain: ChainConfig) =>
  [
    zeroAddress,
    PERMIT2,
    chain.forwarderAddress,
    chain.protocolAdapterAddress,
    chain.genericCallForwarderAddress,
    ...chain.tokens.map(token => token.address),
  ].some(item => isAddressEqual(item, address));

const largestFirst = (payments: Payment[], token: Token) =>
  payments
    .filter(({ resource }) => isAddressEqual(resource.erc20TokenAddress, token.address))
    .sort((a, b) => (a.resource.quantity < b.resource.quantity ? 1 : a.resource.quantity > b.resource.quantity ? -1 : 0));

/** Picks the largest payments first, so the transaction stays small. */
export function cover(payments: Payment[], token: Token, total: bigint): Payment[] {
  const usable = largestFirst(payments, token);
  const available = usable.reduce((sum, { resource }) => sum + resource.quantity, 0n);
  if (available < total)
    throw new PaymentError(
      "refused",
      `You need ${formatUnits(total, token.decimals)} ${token.symbol} including the fee, and you have ${formatUnits(available, token.decimals)}.`
    );
  const picked: Payment[] = [];
  let sum = 0n;
  for (const payment of usable) {
    if (sum >= total) break;
    picked.push(payment);
    sum += payment.resource.quantity;
  }
  if (picked.length > MAX_PIECES)
    throw new PaymentError("refused", "Your balance is made of many small payments. Send a smaller amount, or send some to your own private address first to combine them.");
  return picked;
}

/** Prices, builds and signs a payment. Nothing is sent until it is submitted. */
export async function prepareSend(request: {
  keyring: UserKeyring;
  chain: ChainConfig;
  payments: Payment[];
  token: Token;
  to: string;
  amount: bigint;
  estimate?: Estimate;
}): Promise<Prepared> {
  const { keyring, chain, payments, token, amount } = request;
  const to = request.to.trim();
  const destination = readDestination(to);
  const item = sdkToken(chain, token);
  if (destination === "evm" && isContract(getAddress(to), chain))
    throw new PaymentError("refused", "That address is a contract, not a person's wallet. Money sent there would be lost.");

  const receiver =
    destination === "anoma"
      ? ({ type: "AnomaAddress", userPublicKeys: decodePayAddress(to), quantity: amount, token: item } as const)
      : destination === "evm"
        ? ({ type: "EvmAddress", address: getAddress(to), quantity: amount, token: item } as const)
        : undefined;
  if (!receiver) throw new PaymentError("refused", "That address can't be paid on BNB Chain.");

  const builder = await TransferBuilder.init(chain.transferLogicVerifyingKey);
  const build = (fee: bigint) => {
    const resolver = new ParametersDraftResolver(
      builder,
      getUserPublicKeysFromKeyring(keyring),
      Uint8Array.from(keyring.nullifierKeyPair.nk),
      sdkChain(chain)
    ).addReceiver(receiver);
    if (fee > 0n) resolver.addReceiver({ type: "AnomaAddress", userPublicKeys: feeKeys(chain), quantity: fee, token: item });
    const resolved = resolver.build(cover(payments, token, amount + fee).map(payment => payment.resource));
    return new PayloadBuilder(resolved).withAuthorization(keyring.authorityKeyPair.privateKey).build();
  };

  const { transaction, fee } = await settleFee(build, request.estimate ?? estimateWith(chain, token), token);
  const nullifierKey = new NullifierKey(keyring.nullifierKeyPair.nk);
  const spends = getConsumedResources(transaction).map(({ resource }) => paymentId(Resource.decode(resource).nullifier(nullifierKey).toHex()));
  return { transaction, fee, amount, token, to, spends };
}

/** Pays someone on another chain: a withdrawal to a one-time address, from which NEAR Intents delivers it. */
export async function prepareAcross(request: {
  account: Account;
  chain: ChainConfig;
  payments: Payment[];
  token: Token;
  to: string;
  on: ChainId;
  amount: bigint;
  estimate?: Estimate;
}): Promise<Prepared> {
  const { account, chain, payments, token, amount, on } = request;
  const recipient = request.to.trim();
  // Checks the balance before asking for an address. The largest payment is always spent, whatever the fee.
  const refundId = cover(payments, token, amount)[0]!.id;
  const quote = await firmQuote({ amount, symbol: token.symbol, chain: on, recipient }, refundAddress(account, refundId));
  const prepared = await prepareSend({ keyring: account.keyring, chain, payments, token, to: quote.depositAddress, amount, estimate: request.estimate });
  if (!prepared.spends.includes(refundId)) throw new PaymentError("refused", "Your balance changed. Review the payment again.");
  const { depositAddress, receives, symbol, atLeast, seconds, payBefore } = quote;
  return { ...prepared, across: { crossing: { chain: on, recipient, depositAddress, refundId, receives, symbol, state: "moving" }, atLeast, seconds, payBefore } };
}
