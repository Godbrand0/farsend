// A deposit, a withdrawal and a private send through the real screens, with stand-in services.
import assert from "node:assert/strict";
import { maxUint256, recoverTypedDataAddress } from "viem";
import { FEE, friend, UNIT, withApp } from "./standin.mjs";

await withApp({ port: 5198 }, async ({ page, state, wallet, sent, balance, pay, shot }) => {
  // Deposit. The first try is rejected in the wallet.
  await page.getByRole("button", { name: "Add money", exact: true }).first().click();
  await page.getByRole("button", { name: "Connect Test wallet" }).click();
  await page.getByText("has 25 USDT").waitFor();
  const add = page.locator(".deposit form button.primary");
  await page.getByLabel("Amount to add").fill("26");
  assert.ok(await add.isDisabled(), "can't deposit more than the wallet holds");
  await page.getByLabel("Amount to add").fill("20");
  await shot("6-deposit");
  state.rejectNext = true;
  await add.click();
  await page.getByText("You cancelled it in your wallet. No money moved.").waitFor();
  assert.equal(sent.length, 0);
  assert.deepEqual([state.approved[0].toLowerCase(), state.approved[1]], ["0x000000000022d473030f116ddee9f6b43ac78ba3", 20n * UNIT]);
  assert.notEqual(state.approved[1], maxUint256, "never asks for unlimited approval");
  await add.click();
  await page.getByRole("heading", { name: "Money added" }).waitFor({ timeout: 30_000 });
  const consumed = sent[0].resources[0].consumed;
  const signature = `0x${Buffer.from(consumed.witnessData.TokenTransferEphemeralWrap.permit2Data.signature, "base64").toString("hex")}`;
  assert.equal(await recoverTypedDataAddress({ ...state.permit, signature }), wallet.address);
  assert.equal(consumed.resource.quantity, (20n * UNIT).toString());
  await page.getByRole("button", { name: "Done" }).click();
  await balance(/^20 USDT$/);

  // More than the balance once the fee is included.
  await pay(friend, "20");
  await page.getByText(/You need 20\.014 USDT including the fee, and you have 20/).waitFor();
  assert.equal(sent.length, 1);

  // Paying out what was just added is easy to link, so the review says so.
  await pay(friend, "19.9");
  await page.getByText("People could guess they're both yours.").waitFor();
  await page.getByRole("button", { name: "Go back" }).click();

  // A failed withdrawal gives the money back to the balance.
  await pay(friend, "5");
  await page.getByRole("heading", { name: "Check this payment" }).waitFor();
  await page.getByText("5.014 USDT").waitFor();
  assert.equal(await page.locator(".notice").count(), 0);
  await shot("7-review");
  state.failNext = true;
  await page.getByRole("button", { name: "Send now" }).click();
  await page.getByText(/Proof failed/).waitFor({ timeout: 30_000 });
  await balance(/^20 USDT$/);

  // The same withdrawal, working.
  await pay(friend, "5");
  await page.getByRole("button", { name: "Send now" }).click();
  await page.getByRole("heading", { name: "Payment sent" }).waitFor({ timeout: 30_000 });
  await shot("8-sent");
  await balance(/^14\.986 USDT$/);
  const outputs = sent.at(-1).resources.flatMap(item => (item.created ? [item.created] : []));
  assert.deepEqual(outputs.map(item => BigInt(item.resource.quantity)), [5n * UNIT, FEE, 15n * UNIT - FEE]);
  assert.equal(outputs[0].witnessData.TokenTransferEphemeralUnwrap.receiverWalletAddress, friend);
  await page.getByRole("button", { name: "Done" }).click();

  // To another private account.
  const privateAddress = await page.evaluate(async () => (await (await import("/src/lib/account.ts")).accountFromSecret(new Uint8Array(32).fill(5))).payAddress);
  await pay(privateAddress, "3");
  await page.getByText(/sender, recipient and amount all stay hidden/).waitFor();
  await page.getByRole("button", { name: "Send now" }).click();
  await page.getByRole("heading", { name: "Payment sent" }).waitFor({ timeout: 30_000 });
  assert.ok(!JSON.stringify(sent.at(-1)).includes("receiverWalletAddress"), "a private send names no public wallet");
  await page.getByRole("button", { name: "Done" }).click();
  await balance(/^11\.972 USDT$/);

  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scrolling on a phone");
});
console.log("PASS: deposit, rejected signature, fee check, failed payment, withdrawal and private send");
