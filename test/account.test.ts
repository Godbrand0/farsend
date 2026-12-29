import { createUserKeyringFromPasskey, isValidPayAddress } from "@anomaorg/anoma-app-sdk";
import { describe, expect, it } from "vitest";
import { accountFromSecret, formatRecoveryCode, parseRecoveryCode, restore } from "../src/lib/account";

const secret = Uint8Array.from({ length: 32 }, (_, i) => i);

describe("account", () => {
  it("always gives the same secret the same address", async () => {
    const account = await accountFromSecret(secret);
    expect(isValidPayAddress(account.payAddress)).toBe(true);
    expect((await accountFromSecret(secret)).payAddress).toBe(account.payAddress);
    expect((await accountFromSecret(new Uint8Array(32).fill(9))).payAddress).not.toBe(account.payAddress);
  });

  it("pins the derivation, because changing it would lock people out", async () => {
    expect((await accountFromSecret(secret)).payAddress).toMatchSnapshot();
  });

  it("matches the SDK's own passkey derivation", async () => {
    const account = await accountFromSecret(secret);
    const fromSdk = createUserKeyringFromPasskey(
      { getClientExtensionResults: () => ({ prf: { results: { first: secret.buffer } } }) },
      "farsend:keyring:v1"
    );
    expect(account.keyring.authorityKeyPair.publicKey).toEqual(fromSdk.authorityKeyPair.publicKey);
  });

  it("restores the same account from its recovery code", async () => {
    const account = await accountFromSecret(secret);
    expect((await restore(` ${account.recoveryCode.toUpperCase()} `)).payAddress).toBe(account.payAddress);
    expect(parseRecoveryCode(formatRecoveryCode(secret))).toEqual(secret);
  });

  it("refuses a damaged recovery code", () => {
    expect(() => parseRecoveryCode("0001-0203")).toThrow(/64/);
    expect(() => parseRecoveryCode("z".repeat(64))).toThrow(/64/);
  });
});
