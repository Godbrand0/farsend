import type { Parameters } from "@anomaorg/anoma-app-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { settleFee, submit, toWire, waitFor } from "../src/lib/transaction";
import { chain, usdt } from "./helpers/chain";

afterEach(() => vi.unstubAllGlobals());
const now = async () => {};
const empty = { resources: [] } as Parameters;
const replies = (...list: (Response | Error)[]) => {
  const bodies: unknown[] = [];
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    bodies.push(init?.body);
    const next = list.length > 1 ? list.shift()! : list[0]!;
    if (next instanceof Error) throw next;
    return next.clone();
  });
  return bodies;
};
const cent = 10n ** 16n;

describe("toWire", () => {
  it("renames only the fields inside each resource", () => {
    const transaction = { resources: [{ consumed: { nullifierKey: "k", witnessData: { someThing: 1 }, resource: { logicRef: "a", isEphemeral: true } } }] } as unknown as Parameters;
    expect(toWire(transaction)).toEqual({ resources: [{ consumed: { nullifierKey: "k", witnessData: { someThing: 1 }, resource: { logic_ref: "a", is_ephemeral: true } } }] });
  });
});

describe("settleFee", () => {
  it("accepts no fee, and asks again until the fee settles", async () => {
    expect((await settleFee(() => empty, async () => 0n, usdt)).fee).toBe(0n);
    let current = 0n;
    const build = (fee: bigint) => ((current = fee), empty);
    expect((await settleFee(build, async () => (current ? 2n * cent : cent), usdt)).fee).toBe(2n * cent);
  });

  it("stops at a high fee or one that never settles", async () => {
    await expect(settleFee(() => empty, async () => 100n * cent, usdt)).rejects.toThrow(/unusually high/);
    let price = cent;
    await expect(settleFee(() => empty, async () => (price = (price * 3n) / 2n), usdt)).rejects.toThrow(/kept changing/);
  });
});

describe("submit", () => {
  it("retries the identical payment after a lost connection", async () => {
    const bodies = replies(new TypeError("offline"), Response.json({ requestId: "r1" }));
    expect(await submit(chain, empty, now)).toBe("r1");
    expect(bodies[0]).toBe(bodies[1]);
  });

  it("only promises that no money moved when the first answer is a clear no", async () => {
    replies(Response.json({ message: "bad" }, { status: 422 }));
    await expect(submit(chain, empty, now)).rejects.toMatchObject({ outcome: "refused" });
    replies(new TypeError("offline"), Response.json({ message: "already used" }, { status: 422 }));
    await expect(submit(chain, empty, now)).rejects.toMatchObject({ outcome: "unknown" });
    replies(Response.json({}, { status: 503 }));
    await expect(submit(chain, empty, now)).rejects.toMatchObject({ outcome: "unknown" });
  });
});

describe("waitFor", () => {
  it("reports each status and keeps asking through a lost connection", async () => {
    replies(Response.json({ status: "pending" }), new TypeError("offline"), Response.json({ status: "proofGeneration" }), Response.json({ status: "completed", transactionHash: "0xabc" }));
    const seen: string[] = [];
    expect(await waitFor("r1", { onStatus: status => seen.push(status), wait: now })).toBe("0xabc");
    expect(seen).toEqual(["pending", "proofGeneration", "completed"]);
  });

  it("tells a failure apart from a timeout", async () => {
    replies(Response.json({ status: "failed", error: "Proof failed." }));
    await expect(waitFor("r1", { wait: now })).rejects.toMatchObject({ outcome: "failed", message: expect.stringContaining("Proof failed.") });
    replies(Response.json({ status: "pending" }));
    await expect(waitFor("r1", { wait: now, timeout: 10_000 })).rejects.toMatchObject({ outcome: "unknown" });
  });
});
