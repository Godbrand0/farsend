// Payments to Base through the real screens, delivered and refunded, with stand-in services.
import assert from "node:assert/strict";
import { privateKeyToAddress } from "viem/accounts";
import { FEE, friend, UNIT, withApp } from "./standin.mjs";

process.env.VITE_CROSS_CHAIN = "base";
const DEPOSIT = "0x0A27D708cE133E7E4B319e21890012f77d24d213";

await withApp({ port: 5196, holding: 10n * UNIT }, async ({ page, sent, open, balance, pay, tab, latest, shot, reply, assertEncrypted }) => {
  let status = "PENDING_DEPOSIT", refundTo;
  const submitted = [];
  await page.route(/1click\.chaindefuser\.com/, route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (request.method() === "OPTIONS") return reply(route, {});
    if (path === "/v0/tokens") return reply(route, [{ assetId: "from", blockchain: "bsc", symbol: "USDT", decimals: 18 }, { assetId: "to", blockchain: "base", symbol: "USDC", decimals: 6 }, { assetId: "arb", blockchain: "arb", symbol: "USDC", decimals: 6 }]);
    if (path === "/v0/status") return reply(route, { status, swapDetails: { amountOutFormatted: status === "SUCCESS" ? "1.993" : null } });
    if (path === "/v0/deposit/submit") return submitted.push(request.postDataJSON()), reply(route, {});
    const body = request.postDataJSON();
    if (!body.dry) refundTo = body.refundTo;
    return reply(route, { quoteRequest: body, quote: { amountIn: body.amount, minAmountIn: body.amount, amountOut: "1994000", minAmountOut: "1974060", timeEstimate: 39, deadline: new Date(Date.now() + 3 * 86_400_000).toISOString(), ...(body.dry ? {} : { depositAddress: DEPOSIT }) } });
  });
  const send = async () => {
    await pay(friend, "2", "base");
    await page.getByText("About 1.994 USDC on Base, and at least 1.97406").waitFor();
    await page.getByRole("button", { name: "Send now" }).click();
    await page.getByRole("heading", { name: "On its way to Base" }).waitFor({ timeout: 30_000 });
  };

  // A chain that hasn't been switched on only shows a price.
  await page.getByLabel("Who are you paying?").fill(friend);
  await page.getByLabel("Amount", { exact: true }).fill("2");
  await page.getByLabel("Which chain do they use?").selectOption("arb");
  await page.getByText("Sending to Arbitrum isn't switched on yet.").waitFor();
  assert.ok(await page.getByRole("button", { name: "Review payment" }).isDisabled());

  await pay(friend, "2", "base");
  await page.getByText("About 1.994 USDC on Base").waitFor();
  await shot("10-review-base");
  await page.getByRole("button", { name: "Go back" }).click();

  // Delivered while the page is open.
  await send();
  const [out, fee] = sent[0].resources.flatMap(item => (item.created ? [item.created] : []));
  assert.equal(out.witnessData.TokenTransferEphemeralUnwrap.receiverWalletAddress, DEPOSIT);
  assert.deepEqual([out.resource.quantity, fee.resource.quantity], [(2n * UNIT).toString(), FEE.toString()]);
  status = "SUCCESS";
  await page.getByRole("heading", { name: "Payment delivered" }).waitFor({ timeout: 40_000 });
  await page.getByText("1.993 USDC reached").waitFor();
  await page.getByRole("button", { name: "Done" }).click();
  await balance(/^7\.986 USDT$/);

  // Refunded after the page was closed.
  status = "PROCESSING";
  await send();
  await open();
  await tab("History");
  await latest("On its way");
  status = "REFUNDED";
  await latest("Refunded");
  await page.getByText(refundTo).waitFor();
  await page.getByRole("button", { name: "Show the key" }).click();
  assert.equal(privateKeyToAddress(await page.locator(".aside .pay-address").innerText()), refundTo, "the key shown opens the refund address");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot("11-refund-phone");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scrolling on a phone");
  assert.ok(submitted.every(item => item.depositAddress === DEPOSIT));
  await assertEncrypted();
});
console.log("PASS: payment to Base, delivered and refunded");
