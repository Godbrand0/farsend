import { getConsumedResources, getCreatedResources } from "@anomaorg/anoma-app-sdk";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { accountFromSecret, type Account } from "../src/lib/account";
import { loadPayments, type Payment } from "../src/lib/anoma";
import { cover, prepareSend } from "../src/lib/send";
import { chain, usdc, usdt } from "./helpers/chain";
import { sealPayment } from "./helpers/payment";

const FRIEND = "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc";
let me: Account, friend: Account;
beforeAll(async () => {
  me = await accountFromSecret(new Uint8Array(32).fill(1));
  friend = await accountFromSecret(new Uint8Array(32).fill(2));
});
afterEach(() => vi.unstubAllGlobals());

async function holding(...amounts: bigint[]): Promise<Payment[]> {
  const resources = await Promise.all([...amounts.map(amount => sealPayment(me, chain, usdt, amount)), sealPayment(me, chain, usdc, 1_000n)]);
  vi.stubGlobal("fetch", async (url: string) => Response.json(url.endsWith("/tags") ? { resources: [{ chain: 56, resources }] } : []));
  return loadPayments(me.keyring, chain);
}
const estimate = async () => 3n;

describe("prepareSend", () => {
  it("pays a normal address, the fee and my change, and nothing else", async () => {
    const payments = await holding(60n, 50n, 5n);
    const prepared = await prepareSend({ keyring: me.keyring, chain, payments, token: usdt, to: FRIEND, amount: 80n, estimate });
    const [spent, made] = [getConsumedResources(prepared.transaction), getCreatedResources(prepared.transaction)];
    expect(prepared.fee).toBe(3n);
    expect(spent.map(item => item.resource.quantity).sort()).toEqual([50n, 60n]);
    expect(made.map(item => item.resource.quantity)).toEqual([80n, 3n, 27n]);
    expect(made[0]!.witnessData).toMatchObject({ TokenTransferEphemeralUnwrap: { receiverWalletAddress: FRIEND, tokenContractAddress: usdt.address } });
    expect(prepared.spends.sort()).toEqual(payments.filter(({ resource }) => resource.quantity >= 50n && resource.erc20TokenAddress.toLowerCase() === usdt.address).map(payment => payment.id).sort());
    expect(spent.every(item => item.witnessData.TokenTransferPersistent?.senderAuthorizationSignature)).toBe(true);
  });

  it("pays an AnomaPay address without naming a public wallet", async () => {
    const prepared = await prepareSend({ keyring: me.keyring, chain, payments: await holding(50n), token: usdt, to: friend.payAddress, amount: 47n, estimate });
    const made = getCreatedResources(prepared.transaction);
    expect(made.map(item => item.resource.quantity)).toEqual([47n, 3n]);
    expect(JSON.stringify(made.map(item => item.witnessData))).not.toContain("receiverWalletAddress");
  });

  it("counts the fee when checking the balance", async () => {
    const payments = await holding(50n);
    await expect(prepareSend({ keyring: me.keyring, chain, payments, token: usdt, to: FRIEND, amount: 48n, estimate })).rejects.toThrow(/including the fee/);
  });

  it("refuses contracts and addresses on other chains", async () => {
    const payments = await holding(50n);
    const send = (to: string) => prepareSend({ keyring: me.keyring, chain, payments, token: usdt, to, amount: 1n, estimate });
    for (const to of [usdt.address, chain.forwarderAddress, chain.protocolAdapterAddress]) await expect(send(to)).rejects.toThrow(/contract/);
    await expect(send("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU")).rejects.toThrow(/BNB Chain/);
  });
});

it("refuses to spend too many pieces at once", async () => {
  const payments = await holding(...Array.from({ length: 12 }, () => 1n));
  expect(cover(payments, usdt, 10n)).toHaveLength(10);
  expect(() => cover(payments, usdt, 11n)).toThrow(/many small payments/);
  expect(() => cover(payments, usdt, 13n)).toThrow(/you have/);
});
