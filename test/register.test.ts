import { afterEach, expect, it, vi } from "vitest";
import { accountFromSecret } from "../src/lib/account";
import { loadPayments } from "../src/lib/anoma";
import { chain } from "./helpers/chain";

afterEach(() => vi.unstubAllGlobals());

it("registers a new account once, even when two balance checks overlap", async () => {
  const { keyring } = await accountFromSecret(new Uint8Array(32).fill(3));
  let registered = 0;
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.endsWith("/add_key")) {
      registered++;
      return Response.json({ status: "ok" });
    }
    return registered
      ? Response.json({ resources: [] })
      : Response.json({ errors: { detail: "invalid or missing discovery key" } }, { status: 401 });
  });
  expect(await Promise.all([loadPayments(keyring, chain), loadPayments(keyring, chain)])).toEqual([[], []]);
  expect(registered).toBe(1);
});
