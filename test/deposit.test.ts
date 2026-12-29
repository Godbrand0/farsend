import { ActionTree, getConsumedResources, getCreatedResources, NullifierKey, Resource } from "@anomaorg/anoma-app-sdk";
import { recoverTypedDataAddress, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { beforeAll, describe, expect, it } from "vitest";
import { accountFromSecret, type Account } from "../src/lib/account";
import { prepareDeposit, readSignature, type Permit } from "../src/lib/deposit";
import { chain, usdt } from "./helpers/chain";

const wallet = privateKeyToAccount(generatePrivateKey());
let me: Account;
beforeAll(async () => void (me = await accountFromSecret(new Uint8Array(32).fill(1))));
const bytes = (text: string) => Uint8Array.from(atob(text), character => character.charCodeAt(0));
const hex = (value: Uint8Array) => `0x${Buffer.from(value).toString("hex")}` as Hex;

describe("deposit", () => {
  it("has the wallet sign exactly this deposit", async () => {
    let permit!: Permit;
    const transaction = await prepareDeposit({
      keyring: me.keyring, chain, token: usdt, amount: 20n, from: wallet.address, estimate: async () => 0n, now: 1_000_000,
      sign: async asked => wallet.signTypedData((permit = asked)),
    });
    const [spent] = getConsumedResources(transaction), [made] = getCreatedResources(transaction);
    expect([spent!.resource.quantity, made!.resource.quantity]).toEqual([20n, 20n]);

    const sent = spent!.witnessData.TokenTransferEphemeralWrap!.permit2Data;
    expect(sent.deadline).toBe(1_300);
    expect(BigInt(hex(bytes(sent.nonce)))).toBe(permit.message.nonce);
    expect(await recoverTypedDataAddress({ ...permit, signature: hex(bytes(sent.signature)) })).toBe(wallet.address);
    expect(permit.message.permitted).toEqual({ token: usdt.address, amount: 20n });
    expect(permit.message.spender).toBe(chain.forwarderAddress);

    const nullifier = Resource.decode(spent!.resource).nullifier(new NullifierKey(me.keyring.nullifierKeyPair.nk));
    const root = new ActionTree([nullifier, Resource.decode(made!.resource).commitment()]).root().toHex();
    expect(permit.message.witness.actionTreeRoot.replace("0x", "")).toBe(root.replace("0x", ""));
  });

  it("stops before signing if deposits stop being free", async () => {
    let asked = false;
    const attempt = prepareDeposit({ keyring: me.keyring, chain, token: usdt, amount: 20n, from: wallet.address, estimate: async () => 1n, sign: async () => ((asked = true), "0x") });
    await expect(attempt).rejects.toThrow(/charging for deposits/);
    expect(asked).toBe(false);
  });

  it("fixes old-style signatures and refuses smart-wallet ones", () => {
    expect(readSignature(`0x${"11".repeat(64)}01`)[64]).toBe(28);
    expect(readSignature(`0x${"11".repeat(64)}1b`)[64]).toBe(27);
    expect(() => readSignature(`0x${"11".repeat(100)}`)).toThrow(/wallet/);
  });
});
