// Closes the page mid-payment and checks what the app says on return, with stand-in services.
import assert from "node:assert/strict";
import { friend, UNIT, withApp } from "./standin.mjs";

await withApp({ port: 5197, holding: 10n * UNIT }, async ({ page, state, sent, land, open, balance, pay, tab, rows, latest, shot, assertEncrypted }) => {
  // The page closes after AnomaPay accepted a payment. On return it's still in progress, and the money isn't offered twice.
  state.mode = "slow";
  await pay(friend, "2");
  await page.getByRole("button", { name: "Send now" }).click();
  await page.getByText("Creating the privacy proof…").waitFor();
  await open();
  await balance(/^0 USDT$/);
  await page.getByText("Plus 7.986 USDT on the way to you.").waitFor();
  await tab("History");
  await latest("In progress");
  await shot("9-history");
  state.mode = "normal";
  await latest("Sent");
  await balance(/^7\.986 USDT$/);

  // The page closes before AnomaPay answers. The payment got through, and only its change on chain proves it.
  state.mode = "silent";
  await tab("Send");
  await pay(friend, "1");
  const count = sent.length;
  await page.getByRole("button", { name: "Send now" }).click();
  while (sent.length === count) await page.waitForTimeout(50);
  await open();
  await balance(/^0 USDT$/);
  await tab("History");
  await latest("In progress");
  await land();
  await latest("Sent");
  await balance(/^6\.972 USDT$/);
  assert.equal(sent.length, count + 1, "returning never sends a payment again");
  assert.equal(await rows.count(), 2);
  await assertEncrypted();
});
console.log("PASS: closing the page before and after AnomaPay replies");
