import { concatBytes, formatUnits, hexToBytes, isAddress, isAddressEqual, keccak256, stringToBytes, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { parseRecoveryCode, type Account } from "./account";
import { HttpError, postJson, requestJson } from "./http";
import { chainName, type ChainId } from "./route";
import { PaymentError } from "./transaction";

const NEAR_INTENTS = "https://1click.chaindefuser.com/v0";
const HOUR = 60 * 60_000;
/** AnomaPay's proof takes time, and money that reaches NEAR Intents after the deadline may be lost. */
const TIME_TO_PAY = HOUR / 2;
const PRICE_LASTS = 5 * 60_000;

/** Chains a real payment has reached. Others only show a price. Set it when building, for example VITE_CROSS_CHAIN=base,sol */
export const isSwitchedOn = (chain: ChainId) => (import.meta.env.VITE_CROSS_CHAIN ?? "").split(",").includes(chain);

type NearToken = { assetId: string; blockchain: string; symbol: string; decimals: number };
let tokens: Promise<NearToken[]> | undefined;
const loadTokens = () =>
  (tokens ??= requestJson<NearToken[]>(`${NEAR_INTENTS}/tokens`).catch((error: unknown) => {
    tokens = undefined;
    throw error;
  }));

const assetFor = async (symbol: string, chain: ChainId) => {
  const asset = (await loadTokens()).find(token => token.symbol === symbol && token.blockchain === chain);
  if (!asset) throw new Error(`${symbol} can't be sent to ${chainName(chain)} right now.`);
  return asset;
};

type Request = { amount: bigint; symbol: string; chain: ChainId; recipient: string };
type Reply = {
  quote: { amountIn: string; minAmountIn: string; amountOut: string; minAmountOut: string; timeEstimate: number; deadline?: string; depositAddress?: string; depositMemo?: string | null };
  quoteRequest: { originAsset: string; destinationAsset: string; recipient: string; refundTo: string };
};

async function askQuote(request: Request, refundTo: Address, dry: boolean) {
  const [from, to] = await Promise.all([assetFor(request.symbol, "bsc"), assetFor("USDC", request.chain)]);
  const wanted = { originAsset: from.assetId, destinationAsset: to.assetId, recipient: request.recipient.trim(), refundTo };
  const reply = await postJson<Reply>(`${NEAR_INTENTS}/quote`, {
    ...wanted,
    dry,
    swapType: "EXACT_INPUT",
    slippageTolerance: 100,
    depositType: "ORIGIN_CHAIN",
    amount: request.amount.toString(),
    refundType: "ORIGIN_CHAIN",
    recipientType: "DESTINATION_CHAIN",
    deadline: new Date(Date.now() + HOUR).toISOString(),
  });
  return { reply, wanted, decimals: to.decimals };
}

export type Quote = { receives: string; symbol: string; seconds: number };

/** A price check only. `dry` means NEAR Intents creates no deposit address, so no money can move. */
export async function previewCrossChain(request: Request): Promise<Quote> {
  // A preview needs a refund address but never uses it.
  const { reply, decimals } = await askQuote(request, privateKeyToAddress(generatePrivateKey()), true);
  return { receives: formatUnits(BigInt(reply.quote.amountOut), decimals), symbol: "USDC", seconds: reply.quote.timeEstimate };
}

/**
 * Where NEAR Intents returns the money if it can't deliver it. The key comes from the account secret
 * and one of the private payments being spent, so each transfer gets its own address and the
 * recovery code is enough to recreate it. Changing this would strand refunds.
 */
export const refundKey = (account: Pick<Account, "recoveryCode">, spentId: string): Hex =>
  keccak256(concatBytes([parseRecoveryCode(account.recoveryCode), stringToBytes("farsend/refund/v1"), hexToBytes(`0x${spentId}`)]));
export const refundAddress = (account: Pick<Account, "recoveryCode">, spentId: string) => privateKeyToAddress(refundKey(account, spentId));

export type FirmQuote = Quote & { atLeast: string; depositAddress: Address; payBefore: number };

/** Gets a real deposit address. Nothing moves until money is sent to it. */
export async function firmQuote(request: Request, refundTo: Address, now = Date.now()): Promise<FirmQuote> {
  const { reply, wanted, decimals } = await askQuote(request, refundTo, false);
  const { quote, quoteRequest } = reply;
  const refuse = (why: string) => new PaymentError("refused", `${why} No money moved.`);
  const same = (Object.keys(wanted) as (keyof typeof wanted)[]).every(key => quoteRequest?.[key] === wanted[key]);
  const { depositAddress } = quote;
  if (!same || BigInt(quote.amountIn) !== request.amount || BigInt(quote.minAmountIn) > request.amount || !depositAddress || !isAddress(depositAddress) || isAddressEqual(depositAddress, refundTo))
    throw refuse("NEAR Intents answered with different payment details.");
  // AnomaPay can't attach a memo, and a payment without the memo it expects would be lost.
  if (quote.depositMemo) throw refuse("NEAR Intents asked for a memo, which AnomaPay can't send.");
  const deadline = Date.parse(quote.deadline ?? "");
  if (!(deadline - now > TIME_TO_PAY)) throw refuse("NEAR Intents didn't leave enough time for this payment.");
  return {
    receives: formatUnits(BigInt(quote.amountOut), decimals),
    atLeast: formatUnits(BigInt(quote.minAmountOut), decimals),
    symbol: "USDC",
    seconds: quote.timeEstimate,
    depositAddress,
    payBefore: Math.min(now + PRICE_LASTS, deadline - TIME_TO_PAY),
  };
}

/** The part of a payment that happens after the money leaves AnomaPay. */
export type Crossing = {
  chain: ChainId;
  recipient: string;
  depositAddress: Address;
  /** The private payment whose ID recreates the refund key. */
  refundId: string;
  receives: string;
  symbol: string;
  state: "moving" | "delivered" | "refunded" | "failed";
};

const reported = new Set<string>();

/** Asks NEAR Intents how a payment is going. Returns nothing while it's unsure. */
export async function checkCrossing(crossing: Crossing, hash?: Hex): Promise<Crossing | undefined> {
  const { depositAddress } = crossing;
  try {
    const { status, swapDetails } = await requestJson<{ status: string; swapDetails?: { amountOutFormatted?: string | null } }>(
      `${NEAR_INTENTS}/status?depositAddress=${encodeURIComponent(depositAddress)}`
    );
    if (status === "SUCCESS") return { ...crossing, state: "delivered", receives: swapDetails?.amountOutFormatted ?? crossing.receives };
    if (status === "REFUNDED") return { ...crossing, state: "refunded" };
    if (status === "FAILED") return { ...crossing, state: "failed" };
    if (status === "PENDING_DEPOSIT" && hash && !reported.has(hash)) {
      // Optional. Pointing out the transaction helps NEAR Intents find it sooner.
      reported.add(hash);
      await postJson(`${NEAR_INTENTS}/deposit/submit`, { txHash: hash, depositAddress });
    }
  } catch (error) {
    if (!(error instanceof HttpError) && !(error instanceof TypeError) && !(error instanceof DOMException)) throw error;
  }
  return undefined;
}
