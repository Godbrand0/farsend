import { beforeAll, describe, expect, it } from "vitest";
import { accountFromSecret } from "../src/lib/account";
import { chainsFor, readAmount, readDestination, routeFor } from "../src/lib/route";

let payAddress = "";
beforeAll(async () => {
  payAddress = (await accountFromSecret(new Uint8Array(32).fill(7))).payAddress;
});

describe("route", () => {
  it("recognises each kind of address", () => {
    expect(readDestination(payAddress)).toBe("anoma");
    expect(readDestination("0x55d398326f99059fF775485246999027B3197955")).toBe("evm");
    expect(readDestination("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v")).toBe("solana");
  });

  it("rejects typos", () => {
    expect(readDestination(payAddress.slice(0, -1) + (payAddress.endsWith("2") ? "3" : "2"))).toBe("unknown");
    expect(readDestination("0x55d398326f99059fF775485246999027B319795")).toBe("unknown");
    expect(readDestination("0x55D398326f99059fF775485246999027B3197955")).toBe("unknown");
    expect(readDestination("0x0000000000000000000000000000000000000000")).toBe("unknown");
    expect(readDestination("")).toBe("unknown");
  });

  it("picks the route", () => {
    expect(routeFor("anoma", "bsc")).toBe("private");
    expect(routeFor("evm", "bsc")).toBe("withdraw");
    expect(routeFor("evm", "base")).toBe("crosschain");
    expect(chainsFor("solana")).toEqual(["sol"]);
    expect(chainsFor("evm")).not.toContain("sol");
  });

  it("reads amounts exactly", () => {
    expect(readAmount("20", 18)).toBe(20n * 10n ** 18n);
    expect(readAmount("0.1", 18)).toBe(10n ** 17n);
    for (const bad of ["", "0", "-1", "1e3", "1,5", "abc", "1."]) expect(readAmount(bad, 18)).toBeUndefined();
    expect(readAmount("1.1234567", 6)).toBeUndefined();
  });
});
