// Runs a deposit, a private send and a withdrawal through the real screens.
// The wallet and AnomaPay's servers are stand-ins, so this moves no money and proves nothing about the live service.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { decodeFunctionData, encodeFunctionResult, erc20Abi, maxUint256, recoverTypedDataAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createServer } from "vite";

const executablePath = process.env.BROWSER_PATH ?? "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser";
const shots = process.env.SHOTS;
const UNIT = 10n ** 18n;
const FEE = 14n * 10n ** 15n;
const wallet = privateKeyToAccount(generatePrivateKey());
const friend = "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc";
const hash = `0x${"cd".repeat(32)}`;
const server = await createServer({ server: { port: 5198, strictPort: true }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ executablePath });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const problems = [];
  page.on("pageerror", error => problems.push(error.message));
  page.on("console", message => message.type() === "error" && problems.push(message.text()));
  const shot = name => shots && page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });

  // A wallet that starts on the wrong network and hasn't approved anything.
  const state = { chainId: "0x1", allowance: 0n, permit: undefined, approved: undefined, rejectNext: false };
  await page.exposeFunction("walletRequest", async ({ method, params }) => {
    if (method === "eth_requestAccounts" || method === "eth_accounts") return { result: [wallet.address] };
    if (method === "eth_chainId") return { result: state.chainId };
    if (method === "wallet_switchEthereumChain") return (state.chainId = params[0].chainId), { result: null };
    if (method === "eth_call") {
      const { functionName } = decodeFunctionData({ abi: erc20Abi, data: params[0].data });
      const result = functionName === "allowance" ? state.allowance : 25n * UNIT;
      return { result: encodeFunctionResult({ abi: erc20Abi, functionName, result }) };
    }
    if (method === "eth_sendTransaction") {
      const { functionName, args } = decodeFunctionData({ abi: erc20Abi, data: params[0].data });
      assert.equal(functionName, "approve");
      state.approved = args;
      state.allowance = args[1];
      return { result: hash };
    }
    if (method === "eth_getTransactionReceipt")
      return { result: { transactionHash: hash, blockHash: hash, blockNumber: "0x1", transactionIndex: "0x0", from: wallet.address, to: friend, status: "0x1", type: "0x0", logs: [], logsBloom: `0x${"00".repeat(256)}`, gasUsed: "0x1", cumulativeGasUsed: "0x1", effectiveGasPrice: "0x1", contractAddress: null } };
    if (method === "eth_blockNumber") return { result: "0x2" };
    if (method === "eth_signTypedData_v4") {
      if (state.rejectNext) return (state.rejectNext = false), { error: { code: 4001, message: "User rejected" } };
      state.permit = JSON.parse(params[1]);
      return { result: await wallet.signTypedData(state.permit) };
    }
    return { error: { code: -32601, message: `${method} isn't supported` } };
  });
  await page.addInitScript(() => {
    const provider = {
      on() {}, removeListener() {},
      async request(request) {
        const { result, error } = await window.walletRequest(JSON.parse(JSON.stringify(request)));
        if (error) throw Object.assign(new Error(error.message), { code: error.code });
        return result;
      },
    };
    window.addEventListener("eip6963:requestProvider", () =>
      window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: { info: { uuid: "test", name: "Test wallet" }, provider } })));
  });

  // AnomaPay's servers. Its settings are the real ones.
  const held = [], spent = [], sent = [];
  let polls = 0, failNext = false, mode = "normal", landing = Promise.resolve();
  const reply = (route, json, status = 200) => route.fulfill({ status, json, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } });
  await page.route(/heliax\.app/, async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (request.method() === "OPTIONS") return reply(route, {});
    if (path === "/configuration/all") return route.continue();
    if (path === "/tags") return reply(route, { resources: [{ chain: 56, resources: held }] });
    if (path === "/nullifying-transactions") {
      const { nullifiers } = request.postDataJSON();
      const tags = nullifiers.filter(id => spent.includes(id.replace(/^0x/, "").toLowerCase()));
      return reply(route, tags.length ? [{ chain_id: 56, nullifiers: tags.map(tag => ({ tag })) }] : []);
    }
    if (path.endsWith("/estimate-fee")) {
      const deposit = JSON.stringify(request.postDataJSON()).includes("permit2Data");
      return reply(route, { baseFee: deposit ? "0" : FEE.toString(), percentageFee: "0" });
    }
    if (path === "/transactions/bsc") {
      sent.push(request.postDataJSON());
      polls = 0;
      // "silent" never answers, as if the page closed first.
      return mode === "silent" ? undefined : reply(route, { requestId: "r1" });
    }
    if (path === "/transactions/r1" && mode === "slow") return reply(route, { requestId: "r1", status: "proofGeneration" });
    if (path === "/transactions/r1") {
      const status = ["proofGeneration", failNext ? "failed" : "completed"][Math.min(polls++, 1)];
      if (status === "failed") failNext = false;
      if (status === "completed") await land();
      return reply(route, { requestId: "r1", status, transactionHash: hash, error: status === "failed" ? "Proof failed." : null });
    }
    throw new Error(`Unexpected request to ${path}`);
  });

  // Puts the last submitted payment on the stand-in chain: its change becomes visible and what it used becomes spent.
  const tools = await browser.newPage();
  await tools.goto("http://localhost:5198");
  let landed = 0;
  const land = () =>
    (landing = landing.then(async () => {
      if (landed === sent.length) return;
      landed = sent.length;
      const result = await tools.evaluate(async ([secret, wire]) => {
        const [{ restore }, { land }, { chain, usdt }] = await Promise.all([import("/src/lib/account.ts"), import("/test/helpers/payment.ts"), import("/test/helpers/chain.ts")]);
        return land(await restore(secret), chain, usdt, wire);
      }, [code, sent.at(-1)]);
      held.push(...result.held);
      spent.push(...result.spent);
    }));

  const code = Array.from({ length: 16 }, (_, i) => (i + 4096).toString(16)).join("-");
  const open = async () => {
    await page.goto("http://localhost:5198");
    await page.getByRole("button", { name: "Use a recovery code" }).click();
    await page.getByLabel("Recovery code").fill(code);
    await page.getByRole("button", { name: "Restore account" }).click();
  };
  page.on("dialog", dialog => dialog.accept());
  await open();
  const balance = text => page.locator(".balance .figure span").first().filter({ hasText: text }).waitFor({ timeout: 40_000 });
  await balance(/^0 USDT$/);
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

  const pay = async (to, amount) => {
    await page.getByLabel("Who are you paying?").fill(to);
    await page.getByLabel("Amount", { exact: true }).fill(amount);
    const chains = page.getByLabel("Which chain do they use?");
    if (to.startsWith("0x")) await chains.selectOption("bsc");
    await page.getByRole("button", { name: "Review payment" }).click();
  };

  // More than the balance once the fee is included.
  await pay(friend, "20");
  await page.getByText(/You need 20\.014 USDT including the fee, and you have 20/).waitFor();
  assert.equal(sent.length, 1);

  // A failed withdrawal gives the money back to the balance.
  await pay(friend, "5");
  await page.getByRole("heading", { name: "Check this payment" }).waitFor();
  await page.getByText("5.014 USDT").waitFor();
  await shot("7-review");
  failNext = true;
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

  const tab = name => page.locator("nav").getByRole("button", { name }).click();
  const rows = page.locator(".history li");
  const latest = text => rows.first().filter({ hasText: text }).waitFor({ timeout: 40_000 });

  // The page closes after AnomaPay accepted a payment. On return it's still in progress, and the money isn't offered twice.
  mode = "slow";
  await pay(friend, "2");
  await page.getByRole("button", { name: "Send now" }).click();
  await page.getByText("Creating the privacy proof…").waitFor();
  await open();
  await balance(/^0 USDT$/);
  await page.getByText("Plus 9.958 USDT on the way to you.").waitFor();
  await tab("History");
  await latest("In progress");
  await shot("9-history");
  mode = "normal";
  await latest("Sent");
  await balance(/^9\.958 USDT$/);

  // The page closes before AnomaPay answers. The payment got through, and only its change on chain proves it.
  mode = "silent";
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
  await balance(/^8\.944 USDT$/);
  assert.equal(sent.length, count + 1, "returning never sends a payment again");
  assert.equal(await rows.count(), 6);
  assert.equal(await rows.filter({ hasText: "Didn't go through" }).count(), 1);

  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  for (const secret of [friend, "USDT", "spends", "r1\"", code.slice(0, 9)]) assert.ok(!stored.includes(secret), "stored records are encrypted");
  await tab("Send");

  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scrolling on a phone");
  assert.deepEqual(problems, []);
  console.log("PASS: deposit, rejected signature, fee check, failed payment, withdrawal, private send, and closing the page mid-payment");
} finally {
  await browser.close();
  await server.close();
}
