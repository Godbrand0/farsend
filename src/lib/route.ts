import { isValidPayAddress } from "@anomaorg/anoma-app-sdk";
import bs58 from "bs58";
import { isAddress, parseUnits, zeroAddress } from "viem";

export type ChainId = "bsc" | "base" | "arb" | "eth" | "op" | "pol" | "sol";
export const CHAINS: { id: ChainId; name: string }[] = [
  { id: "bsc", name: "BNB Chain" },
  { id: "base", name: "Base" },
  { id: "arb", name: "Arbitrum" },
  { id: "eth", name: "Ethereum" },
  { id: "op", name: "Optimism" },
  { id: "pol", name: "Polygon" },
  { id: "sol", name: "Solana" },
];
export const chainName = (id: ChainId) => CHAINS.find(chain => chain.id === id)!.name;

export type Destination = "anoma" | "evm" | "solana" | "unknown";

export function readDestination(input: string): Destination {
  const value = input.trim();
  if (value === zeroAddress) return "unknown";
  if (value.startsWith("0x")) return isAddress(value) ? "evm" : "unknown";
  if (isValidPayAddress(value)) return "anoma";
  try {
    return bs58.decode(value).length === 32 ? "solana" : "unknown";
  } catch {
    return "unknown";
  }
}

export const chainsFor = (destination: Destination): ChainId[] =>
  destination === "evm"
    ? CHAINS.filter(chain => chain.id !== "sol").map(chain => chain.id)
    : destination === "solana"
      ? ["sol"]
      : destination === "anoma"
        ? ["bsc"]
        : [];

export type Route = "private" | "withdraw" | "crosschain";
export const routeFor = (destination: Destination, chain: ChainId): Route =>
  destination === "anoma" ? "private" : chain === "bsc" ? "withdraw" : "crosschain";

/** Returns the smallest-unit amount, or undefined when the text isn't a usable amount. */
export function readAmount(input: string, decimals: number): bigint | undefined {
  const value = input.trim();
  if (!/^\d+(\.\d+)?$/.test(value) || (value.split(".")[1]?.length ?? 0) > decimals) return undefined;
  const amount = parseUnits(value, decimals);
  return amount > 0n ? amount : undefined;
}
