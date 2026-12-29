import type { ChainConfig } from "../../src/lib/anoma";

/** AnomaPay's public BNB Chain settings, copied on 2026-12-29. */
export const usdt = { symbol: "USDT", name: "Tether USD", decimals: 18, address: "0x55d398326f99059ff775485246999027b3197955", feeEnabled: true } as const;
export const usdc = { symbol: "USDC", name: "USD Coin", decimals: 18, address: "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d", feeEnabled: true } as const;
export const chain: ChainConfig = {
  chain: "bsc",
  chainId: 56,
  enabled: true,
  protocolAdapterAddress: "0x96F77C57a9fD3C3bD9fa249dEd3D81335BFD053b",
  forwarderAddress: "0x4902fdf89caa9f5957892367fe6ef2fa65daa607",
  genericCallForwarderAddress: "0xd6809e7fee86a353986ddda268d081559b722bcc",
  transferLogicVerifyingKey: "bcab4a348e091a47923a602d09d79077ff8a31f227355c9acdf628b6900db9f3",
  feeDiscoveryPk: "02fd2a878febe36d6f57169e690bcaf8a928c677e41c6e6217a605d6a4b89a960d",
  feeEncryptionPk: "023b99eaf171f57ff084294bdaf344b38b432a33b3e1398d750b3ce37ff3f269dd",
  feeAuthorityPk: "03686d8de6a67b1a968341f0905262a14390ed15fe3cd162ceb81b3d4fdf47fd5c",
  feeNullifierKeyCommitment: "74df491f5ab2a755887cb75e4c6d6562d237bd13a9ae72f9539e6cd290de994b",
  tokens: [usdt, usdc],
};
