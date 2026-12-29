import { afterEach, expect, it, vi } from "vitest";
import { accountFromSecret } from "../src/lib/account";
import { loadBalances, type ChainConfig } from "../src/lib/anoma";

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
  const chain = { chainId: 56, tokens: [] } as unknown as ChainConfig;
  expect(await Promise.all([loadBalances(keyring, chain), loadBalances(keyring, chain)])).toEqual([[], []]);
  expect(registered).toBe(1);
});
