import type { Parameters } from "@anomaorg/anoma-app-sdk";
import { formatUnits, parseUnits, type Hex } from "viem";
import { BACKEND, type ChainConfig, type Token } from "./anoma";
import { HttpError, postJson, requestJson } from "./http";

export type Status = "pending" | "validating" | "proofGeneration" | "broadcast" | "completed" | "failed";
export type Estimate = (transaction: Parameters) => Promise<bigint>;

/**
 * refused: AnomaPay never accepted it, so no money moved.
 * failed: AnomaPay accepted it, then gave up.
 * unknown: it may still go through, so it must not be rebuilt and sent again.
 */
export class PaymentError extends Error {
  constructor(readonly outcome: "refused" | "failed" | "unknown", message: string) {
    super(message);
    this.name = "PaymentError";
  }
}

const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

const snakeKeys = (value: object) =>
  Object.fromEntries(Object.entries(value).map(([key, item]) => [key.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`), item]));

/** The server wants the fields inside each `resource` in snake_case and everything else as the SDK writes it. */
export const toWire = ({ resources }: Parameters) => ({
  resources: resources.map(item =>
    "consumed" in item
      ? { consumed: { ...item.consumed, resource: snakeKeys(item.consumed.resource) } }
      : { created: { ...item.created, resource: snakeKeys(item.created.resource) } }
  ),
});

export const estimateWith =
  (chain: ChainConfig, token: Token): Estimate =>
  async transaction => {
    const { baseFee, percentageFee } = await postJson<{ baseFee: string; percentageFee: string }>(
      `${BACKEND}/transactions/${chain.chain}/estimate-fee`,
      { feeToken: token.address, transaction: toWire(transaction) }
    );
    const [base, percentage] = [BigInt(baseFee), BigInt(percentageFee)];
    return base > percentage ? base : percentage;
  };

const MAX_FEE = "0.5";
const MAX_ROUNDS = 6;

/** Including the fee changes the transaction, which can change the fee, so ask until the two agree. */
export async function settleFee(build: (fee: bigint) => Parameters, estimate: Estimate, token: Token) {
  const limit = parseUnits(MAX_FEE, token.decimals);
  let fee = 0n;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const transaction = build(fee);
    const wanted = await estimate(transaction);
    // The server accepts a fee within 5% of its latest price.
    if (fee * 100n >= wanted * 95n) return { transaction, fee };
    if (wanted > limit)
      throw new PaymentError("refused", `AnomaPay's fee is unusually high (${formatUnits(wanted, token.decimals)} ${token.symbol}). Try again later.`);
    fee = wanted;
  }
  throw new PaymentError("refused", "AnomaPay's fee kept changing. Try again in a minute.");
}

/**
 * Repeating the same built transaction is safe, because it can only be spent once.
 * After one unclear try, even a refusal may just mean the first try got through.
 */
export async function submit(chain: ChainConfig, transaction: Parameters, wait = pause): Promise<string> {
  const body = toWire(transaction);
  for (let attempt = 1; ; attempt++) {
    try {
      const { requestId } = await postJson<{ requestId?: string }>(`${BACKEND}/transactions/${chain.chain}`, body);
      if (!requestId) throw new PaymentError("unknown", "AnomaPay didn't confirm the payment. Don't send it again yet. We'll keep checking, and History will show how it ended.");
      return requestId;
    } catch (error) {
      if (error instanceof PaymentError) throw error;
      const clear = error instanceof HttpError && error.status >= 400 && error.status < 500 && error.status !== 429;
      if (clear && attempt === 1) throw new PaymentError("refused", `AnomaPay refused the payment, so no money moved. ${error.message}`);
      if (clear || attempt === 3)
        throw new PaymentError("unknown", "We couldn't confirm the payment. Don't send it again yet. We'll keep checking, and History will show how it ended.");
      await wait(2_000 * attempt);
    }
  }
}

export async function waitFor(
  requestId: string,
  { onStatus, timeout = 6 * 60_000, interval = 2_500, wait = pause }: { onStatus?: (status: Status) => void; timeout?: number; interval?: number; wait?: typeof pause } = {}
): Promise<Hex | undefined> {
  for (let elapsed = 0; elapsed < timeout; elapsed += interval) {
    try {
      const result = await requestJson<{ status: Status; transactionHash?: Hex | null; error?: string | null }>(
        `${BACKEND}/transactions/${encodeURIComponent(requestId)}`
      );
      onStatus?.(result.status);
      if (result.status === "completed") return result.transactionHash ?? undefined;
      if (result.status === "failed")
        throw new PaymentError("failed", `AnomaPay couldn't finish the payment. ${result.error ?? "Check your balance, then try again."}`);
    } catch (error) {
      // Losing the connection says nothing about the payment, so keep asking.
      if (error instanceof PaymentError) throw error;
    }
    await wait(interval);
  }
  throw new PaymentError("unknown", "The payment is taking longer than usual. Don't send it again. We'll keep checking, and History will show how it ended.");
}
