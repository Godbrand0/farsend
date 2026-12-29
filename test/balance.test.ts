import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { accountFromSecret, type Account } from "../src/lib/account";
import { loadPayments, sumPayments } from "../src/lib/anoma";
import { chain, usdc, usdt } from "./helpers/chain";
import { sealPayment } from "./helpers/payment";

let me: Account, stranger: Account;
beforeAll(async () => {
  me = await accountFromSecret(new Uint8Array(32).fill(1));
  stranger = await accountFromSecret(new Uint8Array(32).fill(2));
});
afterEach(() => vi.unstubAllGlobals());

type Sealed = Awaited<ReturnType<typeof sealPayment>>;
const indexer = (resources: Sealed[], spent: string[] = [], chainId = 56) =>
  vi.stubGlobal("fetch", async (url: string) =>
    url.endsWith("/tags")
      ? Response.json({ resources: [{ chain: chainId, resources }] })
      : Response.json(spent.length ? [{ chain_id: 56, nullifiers: spent.map(tag => ({ tag })) }] : [])
  );

describe("private balance", () => {
  it("opens encrypted payments and adds them up by token", async () => {
    indexer([await sealPayment(me, chain, usdt, 5n), await sealPayment(me, chain, usdt, 7n), await sealPayment(me, chain, usdc, 2n)]);
    expect(sumPayments(await loadPayments(me.keyring, chain), chain.tokens)).toEqual([
      { token: usdt, amount: 12n },
      { token: usdc, amount: 2n },
    ]);
  });

  it("counts a repeated payment once and leaves out spent ones", async () => {
    const [one, two] = [await sealPayment(me, chain, usdt, 5n), await sealPayment(me, chain, usdt, 7n)];
    indexer([one]);
    const [spent] = await loadPayments(me.keyring, chain);
    indexer([one, two, two], [`0x${spent!.id.toUpperCase()}`]);
    expect(sumPayments(await loadPayments(me.keyring, chain), chain.tokens)).toEqual([{ token: usdt, amount: 7n }]);
  });

  it("ignores payments that aren't genuine", async () => {
    const other = { ...chain, forwarderAddress: usdc.address };
    const oldRules = { ...chain, transferLogicVerifyingKey: "11".repeat(32) };
    // Sealed to me, but the money belongs to someone else.
    const stolen = { ...stranger, keyring: { ...stranger.keyring, encryptionKeyPair: me.keyring.encryptionKeyPair } };
    indexer([
      await sealPayment(stranger, chain, usdt, 1n),
      await sealPayment(me, other, usdt, 1n),
      await sealPayment(me, oldRules, usdt, 1n),
      await sealPayment(stolen, chain, usdt, 1n),
    ]);
    expect(await loadPayments(me.keyring, chain)).toEqual([]);
    indexer([await sealPayment(me, chain, usdt, 1n)], [], 8453);
    expect(await loadPayments(me.keyring, chain)).toEqual([]);
  });
});
