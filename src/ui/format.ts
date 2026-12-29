import { formatUnits } from "viem";
import type { Token } from "../lib/anoma";
import type { Status } from "../lib/transaction";

/** Rounds down, so the app never shows more money than there is. */
export function showAmount(amount: bigint, token: Token): string {
  const [whole, fraction = ""] = formatUnits(amount, token.decimals).split(".");
  const short = fraction.slice(0, 6).replace(/0+$/, "");
  if (amount > 0n && whole === "0" && !short) return `less than 0.000001 ${token.symbol}`;
  return `${whole}${short ? `.${short}` : ""} ${token.symbol}`;
}

export const shorten = (value: string) => `${value.slice(0, 8)}…${value.slice(-6)}`;

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong. Try again.");

export const STATUS_TEXT: Record<Status, string> = {
  pending: "Waiting for AnomaPay…",
  validating: "AnomaPay is checking it…",
  proofGeneration: "Creating the privacy proof…",
  broadcast: "Confirming on BNB Chain…",
  completed: "Done",
  failed: "Failed",
};
