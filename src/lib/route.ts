import { isValidPayAddress } from "@anomaorg/anoma-app-sdk";
import bs58 from "bs58";
import { formatUnits, isAddress, parseUnits, zeroAddress } from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { postJson, requestJson } from "./http";

const NEAR_INTENTS = "https://1click.chaindefuser.com/v0";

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

export type Quote = { receives: string; symbol: string; seconds: number };

/** A price check only. `dry` means NEAR Intents creates no deposit address, so no money can move. */
export async function previewCrossChain(request: {
  amount: bigint;
  symbol: string;
  chain: ChainId;
  recipient: string;
}): Promise<Quote> {
  const [from, to] = await Promise.all([assetFor(request.symbol, "bsc"), assetFor("USDC", request.chain)]);
  const { quote } = await postJson<{ quote: { amountOut: string; timeEstimate: number } }>(`${NEAR_INTENTS}/quote`, {
    dry: true,
    swapType: "EXACT_INPUT",
    slippageTolerance: 100,
    originAsset: from.assetId,
    depositType: "ORIGIN_CHAIN",
    destinationAsset: to.assetId,
    amount: request.amount.toString(),
    // Previews need a refund address but never use it. Real transfers will keep this key.
    refundTo: privateKeyToAddress(generatePrivateKey()),
    refundType: "ORIGIN_CHAIN",
    recipient: request.recipient.trim(),
    recipientType: "DESTINATION_CHAIN",
    deadline: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  });
  return { receives: formatUnits(BigInt(quote.amountOut), to.decimals), symbol: "USDC", seconds: quote.timeEstimate };
}
