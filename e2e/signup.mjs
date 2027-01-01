// Drives the real app in a separate browser window with a simulated passkey. Moves no money.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, preview } from "vite";

const executablePath = process.env.BROWSER_PATH ?? "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser";
const shots = process.env.SHOTS;
// The production build, so its security policy is tested too.
const outDir = await mkdtemp(join(tmpdir(), "farsend-"));
await build({ build: { outDir }, logLevel: "error" });
const server = await preview({ build: { outDir }, preview: { port: 5199, strictPort: true }, logLevel: "error" });
const browser = await chromium.launch({ executablePath });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  const problems = [];
  page.on("pageerror", error => problems.push(error.message));
  page.on("console", message => message.type() === "error" && problems.push(`${message.text()} ${message.location().url}`));
  const shot = name => shots && page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: true, automaticPresenceSimulation: true },
  });

  await page.goto("http://localhost:5199");
  await shot("1-welcome");
  await page.getByRole("button", { name: "Create account" }).click();
  const code = await page.locator(".recovery").innerText({ timeout: 30_000 });
  await shot("2-recovery");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Open my account" }).click();
  const balance = page.locator(".balance .figure", { hasText: "0 USDT" });
  await balance.waitFor({ timeout: 40_000 });

  const readAddress = async () => {
    await page.getByRole("button", { name: "Receive" }).click();
    return page.locator(".pay-address").innerText();
  };
  const address = await readAddress();
  await shot("3-receive");

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  assert.equal(await readAddress(), address, "signing in must open the same account");

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Use a recovery code" }).click();
  await page.getByLabel("Recovery code").fill(code);
  await page.getByRole("button", { name: "Restore account" }).click();
  assert.equal(await readAddress(), address, "the recovery code must open the same account");
  await balance.waitFor({ timeout: 40_000 });

  await page.getByRole("button", { name: "Send", exact: true }).first().click();
  await page.getByLabel("Who are you paying?").fill("0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc");
  await page.getByLabel("Amount").fill("20");
  await page.getByText(/They get about 19\.\d+ USDC/).waitFor({ timeout: 40_000 });
  await shot("4-send");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot("5-send-phone");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scrolling on a phone");

  const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
  assert.equal(stored, "[{},{}]", "nothing may be stored in the browser");
  // A new account's first balance check answers 401, which is how the app knows to register it.
  assert.deepEqual(problems.filter(text => !(text.includes("401") && text.endsWith("/tags"))), []);
  console.log("PASS: sign-up, sign-in, recovery, live balance and live price");
} finally {
  await browser.close();
  await server.close();
  await rm(outDir, { recursive: true });
}
