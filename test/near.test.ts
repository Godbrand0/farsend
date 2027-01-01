import { getConsumedResources, getCreatedResources } from "@anomaorg/anoma-app-sdk";
import { formatUnits } from "viem";
import { privateKeyToAddress } from "viem/accounts";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { accountFromSecret, type Account } from "../src/lib/account";
import { loadPayments, paymentId } from "../src/lib/anoma";
import { openHistory, settle, type Entry } from "../src/lib/history";
import { checkCrossing, firmQuote, refundAddress, refundKey, type Crossing } from "../src/lib/near";
import { prepareAcross } from "../src/lib/send";
import { chain, usdt } from "./helpers/chain";
import { sealPayment } from "./helpers/payment";

const FRIEND = "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc";
const DEPOSIT = "0x0A27D708cE133E7E4B319e21890012f77d24d213";
const UNIT = 10n ** 18n;
let me: Account;
beforeAll(async () => void (me = await accountFromSecret(new Uint8Array(32).fill(1))));
afterEach(() => vi.unstubAllGlobals());

type Body = Record<string, string>;
/** Answers like NEAR Intents did on 2027-01-01. */
const near = (change: (reply: { quote: Body; quoteRequest: Body }) => void = () => {}, other: (url: string) => unknown = () => []) => {
  const asked: Body[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("/tokens"))
      return Response.json([{ assetId: "from", blockchain: "bsc", symbol: "USDT", decimals: 18 }, { assetId: "to", blockchain: "base", symbol: "USDC", decimals: 6 }]);
    if (!url.endsWith("/quote")) return Response.json(other(url));
    const body = JSON.parse(String(init!.body)) as Body;
    asked.push(body);
    const out = (BigInt(body.amount!) * 997n) / 1000n / 10n ** 12n;
    const reply = {
      quote: { amountIn: body.amount!, minAmountIn: body.amount!, amountOut: String(out), minAmountOut: String((out * 99n) / 100n), timeEstimate: 39, deadline: new Date(Date.now() + 72 * 3_600_000).toISOString(), depositAddress: DEPOSIT } as unknown as Body,
      quoteRequest: { ...body },
    };
    change(reply);
    return Response.json(reply);
  });
  return asked;
};
const ask = () => firmQuote({ amount: 2n * UNIT, symbol: "USDT", chain: "base", recipient: FRIEND }, refundAddress(me, "ab".repeat(32)));

describe("firmQuote", () => {
  it("returns a deposit address and the least they can get", async () => {
    const asked = near();
    expect(await ask()).toMatchObject({ receives: "1.994", atLeast: "1.97406", depositAddress: DEPOSIT });
    expect(asked[0]).toMatchObject({ dry: false, recipient: FRIEND, amount: String(2n * UNIT), refundTo: refundAddress(me, "ab".repeat(32)) });
  });

  it("refuses an answer that doesn't match the request", async () => {
    const wrong: Parameters<typeof near>[0][] = [
      reply => (reply!.quoteRequest.recipient = DEPOSIT),
      reply => (reply!.quoteRequest.refundTo = DEPOSIT),
      reply => (reply!.quoteRequest.destinationAsset = "other"),
      reply => (reply!.quote.amountIn = "1"),
      reply => (reply!.quote.minAmountIn = String(3n * UNIT)),
      reply => (reply!.quote.depositMemo = "42"),
      reply => delete reply!.quote.depositAddress,
      reply => (reply!.quote.deadline = new Date(Date.now() + 60_000).toISOString()),
      reply => delete reply!.quote.deadline,
    ];
    for (const change of wrong) {
      near(change);
      await expect(ask()).rejects.toMatchObject({ outcome: "refused" });
    }
  });
});

describe("refund address", () => {
  it("never changes, and differs for each payment and account", async () => {
    const [one, two] = ["ab".repeat(32), "cd".repeat(32)];
    expect(refundAddress(me, one)).toMatchInlineSnapshot(`"0xE73df3c36059FFD62876aD26AB6afF5397C40ea1"`);
    expect(privateKeyToAddress(refundKey(me, one))).toBe(refundAddress(me, one));
    const other = await accountFromSecret(new Uint8Array(32).fill(2));
    expect(new Set([refundAddress(me, one), refundAddress(me, two), refundAddress(other, one)]).size).toBe(3);
  });
});

it("withdraws the exact quoted amount to the deposit address, with a refund key tied to a spent payment", async () => {
  const sealed = [await sealPayment(me, chain, usdt, 3n * UNIT), await sealPayment(me, chain, usdt, 9n * UNIT)];
  const asked = near(undefined, url => (url.endsWith("/tags") ? { resources: [{ chain: 56, resources: sealed }] } : []));
  const payments = await loadPayments(me.keyring, chain);
  const prepared = await prepareAcross({ account: me, chain, payments, token: usdt, to: ` ${FRIEND} `, on: "base", amount: 2n * UNIT, estimate: async () => 5n });
  const [spent] = getConsumedResources(prepared.transaction), [out] = getCreatedResources(prepared.transaction);
  expect([spent!.resource.quantity, out!.resource.quantity]).toEqual([9n * UNIT, 2n * UNIT]);
  expect(out!.witnessData.TokenTransferEphemeralUnwrap!.receiverWalletAddress).toBe(DEPOSIT);
  const { crossing } = prepared.across!;
  expect(crossing).toMatchObject({ recipient: FRIEND, depositAddress: DEPOSIT, state: "moving" });
  expect(prepared.spends.map(paymentId)).toContain(crossing.refundId);
  expect(asked[0]!.refundTo).toBe(refundAddress(me, crossing.refundId));
  expect(formatUnits(prepared.fee, 0)).toBe("5");
  await expect(prepareAcross({ account: me, chain, payments, token: usdt, to: FRIEND, on: "base", amount: 20n * UNIT })).rejects.toThrow(/you have 12/);
  expect(asked).toHaveLength(1);
});

describe("following a payment", () => {
  const crossing: Crossing = { chain: "base", recipient: FRIEND, depositAddress: DEPOSIT, refundId: "ab".repeat(32), receives: "1.994", symbol: "USDC", state: "moving" };

  it("only settles on a final answer", async () => {
    const status = (body: unknown, code = 200) => vi.stubGlobal("fetch", async () => Response.json(body, { status: code }));
    for (const name of ["PENDING_DEPOSIT", "KNOWN_DEPOSIT_TX", "INCOMPLETE_DEPOSIT", "PROCESSING", "SOMETHING_NEW"]) {
      status({ status: name });
      expect(await checkCrossing(crossing)).toBeUndefined();
    }
    status({}, 500);
    expect(await checkCrossing(crossing)).toBeUndefined();
    status({ status: "SUCCESS", swapDetails: { amountOutFormatted: "1.99" } });
    expect(await checkCrossing(crossing)).toMatchObject({ state: "delivered", receives: "1.99" });
    for (const [name, state] of [["REFUNDED", "refunded"], ["FAILED", "failed"]]) {
      status({ status: name });
      expect((await checkCrossing(crossing))?.state).toBe(state);
    }
  });

  it("is saved on the record, once the withdrawal is done", async () => {
    const stored = new Map<string, string>();
    const history = openHistory(me.keyring, { getItem: key => stored.get(key) ?? null, setItem: (key, value) => void stored.set(key, value) });
    const entry: Entry = { id: "a", kind: "send", at: Date.now(), amount: 2n, symbol: "USDT", spends: ["x"], incoming: [], state: "sending", crossing };
    const ledger = { payments: [], seen: new Map(), spent: new Set<string>() };
    let calls = 0;
    vi.stubGlobal("fetch", async () => (calls++, Response.json({ status: "SUCCESS" })));
    await history.add(entry);
    await settle(history, ledger);
    expect([calls, (await history.list())[0]!.crossing!.state]).toEqual([0, "moving"]);
    await history.update("a", { state: "done" });
    await settle(history, ledger);
    await settle(history, ledger);
    expect([calls, (await history.list())[0]!.crossing!.state]).toEqual([1, "delivered"]);
  });
});
