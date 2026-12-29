import { AuthorityVerifyingKey, attachNullifiers, NullifierKey, TransferBuilder, getUserPublicKeysFromKeyring } from "@anomaorg/anoma-app-sdk";
import { beforeAll, describe, expect, it } from "vitest";
import { accountFromSecret, type Account } from "../src/lib/account";
import { isGenuine, sumBalances, type ChainConfig } from "../src/lib/anoma";

const usdt = { symbol: "USDT", name: "Tether USD", decimals: 18, address: "0x55d398326f99059ff775485246999027b3197955" } as const;
const chain: ChainConfig = {
  chain: "bsc",
  chainId: 56,
  enabled: true,
  forwarderAddress: "0x4902fdf89caa9f5957892367fe6ef2fa65daa607",
  transferLogicVerifyingKey: "bcab4a348e091a47923a602d09d79077ff8a31f227355c9acdf628b6900db9f3",
  tokens: [usdt],
};
const trivial = "f89e46714963f36128f3954890e30e6c85212c3a33c57714664d85741e7cc78e";

describe("sumBalances", () => {
  it("ignores spent, repeated and unlisted payments", () => {
    const pay = (id: string, amount: bigint, token: `0x${string}` = usdt.address) => ({ id, amount, token });
    const other = "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d";
    expect(
      sumBalances([pay("a", 5n), pay("a", 5n), pay("b", 7n), pay("c", 9n), pay("d", 1n, other)], new Set(["b"]), [usdt])
    ).toEqual([{ token: usdt, amount: 14n }]);
    expect(sumBalances([], new Set(), [usdt])).toEqual([]);
  });
});

describe("isGenuine", () => {
  let me: Account, stranger: Account;
  beforeAll(async () => {
    me = await accountFromSecret(new Uint8Array(32).fill(1));
    stranger = await accountFromSecret(new Uint8Array(32).fill(2));
    expect(AuthorityVerifyingKey).toBeDefined();
  });

  const paymentTo = async (account: Account) => {
    const builder = await TransferBuilder.init(chain.transferLogicVerifyingKey);
    const resource = builder.client.createTransferResource({
      forwarderAddress: chain.forwarderAddress,
      token: usdt.address,
      quantity: 10n,
      receiverPublicKeys: getUserPublicKeysFromKeyring(account.keyring),
    });
    return attachNullifiers(
      [{ resource, encoded: resource.encode(), forwarder: chain.forwarderAddress, erc20TokenAddress: usdt.address, transactionHash: "0x", transactionTimestamp: 0, chainId: 56 }],
      new NullifierKey(account.keyring.nullifierKeyPair.nk)
    )[0]!;
  };

  it("accepts a real payment to me and refuses the rest", async () => {
    const mine = await paymentTo(me);
    expect(isGenuine(mine, me.keyring, chain)).toBe(true);
    expect(isGenuine(await paymentTo(stranger), me.keyring, chain)).toBe(false);
    expect(isGenuine({ ...mine, chainId: 1 }, me.keyring, chain)).toBe(false);
    expect(isGenuine({ ...mine, erc20TokenAddress: "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d" }, me.keyring, chain)).toBe(false);
    expect(isGenuine(mine, me.keyring, { ...chain, transferLogicVerifyingKey: trivial })).toBe(false);
  });
});
