import type { Parameters } from "@anomaorg/anoma-app-sdk";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { accountFromSecret, type Account } from "../src/lib/account";
import { loadLedger, type Ledger } from "../src/lib/anoma";
import { arriving, lookalikeDeposit, openHistory, sendAndRecord, settle, spentBy, type Entry, type History } from "../src/lib/history";
import { prepareSend, type Prepared } from "../src/lib/send";
import { toWire } from "../src/lib/transaction";
import { chain, usdt } from "./helpers/chain";
import { land, sealPayment, type Wire } from "./helpers/payment";

const FRIEND = "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc";
const LATER = 31 * 60_000;
let me: Account;
beforeAll(async () => void (me = await accountFromSecret(new Uint8Array(32).fill(1))));
afterEach(() => vi.unstubAllGlobals());

let stored: Map<string, string>, history: History, prepared: Prepared, before: Ledger, after: Ledger;
const storage = () => ({ getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value) });
const ledger = async (resources: unknown[], spent: string[]) => {
  vi.stubGlobal("fetch", async (url: string) =>
    Response.json(url.endsWith("/tags") ? { resources: [{ chain: 56, resources }] } : [{ chain_id: 56, nullifiers: spent.map(tag => ({ tag })) }])
  );
  return loadLedger(me.keyring, chain);
};
const server = (answer: (url: string, init?: RequestInit) => Response) => vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => answer(url, init));
const wire = (transaction: Parameters) => JSON.parse(JSON.stringify(toWire(transaction), (_key, value: unknown) => (typeof value === "bigint" ? String(value) : value))) as Wire;
const pay = () =>
  sendAndRecord({ history, keyring: me.keyring, chain, transaction: prepared.transaction, entry: { kind: "send", amount: prepared.amount, symbol: "USDT", to: FRIEND, spends: prepared.spends } });
const only = async (): Promise<Entry> => {
  const entries = await history.list();
  expect(entries).toHaveLength(1);
  return entries[0]!;
};

beforeEach(async () => {
  stored = new Map();
  history = openHistory(me.keyring, storage());
  const first = await sealPayment(me, chain, usdt, 20n);
  before = await ledger([first], []);
  prepared = await prepareSend({ keyring: me.keyring, chain, payments: before.payments, token: usdt, to: FRIEND, amount: 5n, estimate: async () => 1n });
  const landed = land(me, chain, usdt, wire(prepared.transaction));
  after = await ledger([first, ...landed.held], landed.spent);
});

describe("payment records", () => {
  it("are saved before sending, and are unreadable without the account", async () => {
    let atSend: Entry | undefined;
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.endsWith("/transactions/bsc")) atSend = await only();
      return Response.json(url.endsWith("/transactions/bsc") ? { requestId: "r1" } : { status: "completed", transactionHash: "0xabc" });
    });
    expect(await pay()).toBe("0xabc");
    expect(atSend).toMatchObject({ state: "sending", amount: 5n, incoming: [{ amount: 14n }] });
    expect(await only()).toMatchObject({ state: "done", requestId: "r1", hash: "0xabc" });

    const [[name, value]] = [...stored] as [[string, string]];
    for (const secret of [FRIEND, "USDT", "r1", me.payAddress]) expect(name + value).not.toContain(secret);
    const stranger = await accountFromSecret(new Uint8Array(32).fill(2));
    expect(await openHistory(stranger.keyring, storage()).list()).toEqual([]);
  });

  it("aren't optional: nothing is sent if the record can't be saved", async () => {
    let calls = 0;
    server(() => (calls++, Response.json({})));
    history = openHistory(me.keyring, { getItem: () => null, setItem: () => { throw new Error("full"); } });
    await expect(pay()).rejects.toMatchObject({ outcome: "refused" });
    expect(calls).toBe(0);
  });

  it("give the money back after a clear failure", async () => {
    server(() => Response.json({ message: "no" }, { status: 422 }));
    await expect(pay()).rejects.toMatchObject({ outcome: "refused" });
    const entry = await only();
    expect(entry.state).toBe("failed");
    expect(spentBy([entry]).size).toBe(0);
    expect(arriving([entry], "USDT", before)).toBe(0n);
  });
});

describe("settle", () => {
  const interrupted = async (patch: Partial<Entry> = {}) => {
    server(() => Response.json({ message: "no" }, { status: 422 }));
    await pay().catch(() => {});
    await history.update((await only()).id, { state: "sending", ...patch });
  };

  it("shows change as on its way until the indexer lists it", async () => {
    await interrupted();
    const entry = await only();
    expect([arriving([entry], "USDT", before), arriving([entry], "USDC", before), arriving([entry], "USDT", after)]).toEqual([14n, 0n, 0n]);
    expect([...spentBy([entry])]).toEqual(before.payments.map(payment => payment.id));
  });

  it("recognises a payment that landed even though no answer came back", async () => {
    await interrupted();
    await settle(history, after);
    expect(await only()).toMatchObject({ state: "done", hash: `0x${"ab".repeat(32)}` });
  });

  it("keeps the money aside while it's unsure, then gives it back", async () => {
    await interrupted();
    await settle(history, before);
    expect((await only()).state).toBe("sending");
    await settle(history, before, Date.now() + LATER);
    expect((await only()).state).toBe("failed");
  });

  it("asks the server about payments it accepted", async () => {
    const outcomes: [Response, Entry["state"]][] = [
      [Response.json({ status: "proofGeneration" }), "waiting"],
      [Response.json({}, { status: 503 }), "waiting"],
      [Response.json({}, { status: 404 }), "failed"],
      [Response.json({ status: "failed" }), "failed"],
      [Response.json({ status: "completed", transactionHash: "0xabc" }), "done"],
    ];
    for (const [response, state] of outcomes) {
      stored.clear();
      await interrupted({ state: "waiting", requestId: "r1" });
      server(() => response);
      await settle(history, before, Date.now() + LATER);
      expect((await only()).state).toBe(state);
    }
  });

  it("never reopens a finished payment, and keeps every record when several change at once", async () => {
    const entry = { kind: "send", at: 1, amount: 1n, symbol: "USDT", spends: [], incoming: [], state: "sending" } as const;
    await Promise.all(["a", "b", "c"].map(id => history.add({ ...entry, spends: [], incoming: [], id })));
    await history.update("a", { state: "done" });
    await history.update("a", { state: "failed", hash: "0xabc" });
    const entries = await history.list();
    expect(entries.map(item => item.id).sort()).toEqual(["a", "b", "c"]);
    expect(entries.find(item => item.id === "a")).toMatchObject({ state: "done", hash: "0xabc" });
  });
});

it("notices a payment that looks like a recent deposit", () => {
  const deposit: Entry = { id: "d", kind: "deposit", at: 1_000, amount: 1_000n, symbol: "USDT", spends: [], incoming: [], state: "done" };
  const match = (amount: bigint, change: Partial<Entry> = {}, now = 2_000) => !!lookalikeDeposit([{ ...deposit, ...change }], amount, "USDT", now);
  expect([match(1_000n), match(980n), match(1_020n)]).toEqual([true, true, true]);
  expect([match(979n), match(1_021n), match(500n)]).toEqual([false, false, false]);
  expect([match(1_000n, { symbol: "USDC" }), match(1_000n, { kind: "send" }), match(1_000n, { state: "failed" }), match(1_000n, {}, 90_000_000)]).toEqual([false, false, false, false]);
});
