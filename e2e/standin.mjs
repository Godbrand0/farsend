// A fake wallet and stand-in AnomaPay servers for the browser tests. No money moves, and passing proves nothing about the live services.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { decodeFunctionData, encodeFunctionResult, erc20Abi } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createServer } from "vite";

const executablePath = process.env.BROWSER_PATH ?? "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser";
const shots = process.env.SHOTS;
export const UNIT = 10n ** 18n;
export const FEE = 14n * 10n ** 15n;
export const friend = "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc";
const wallet = privateKeyToAccount(generatePrivateKey());
const hash = `0x${"cd".repeat(32)}`;

/** Opens the app on its own port, runs the test, and always cleans up. `holding` is the starting USDT balance. */
export async function withApp({ port, holding = 0n }, test) {
  const url = `http://localhost:${port}`;
  const server = await createServer({ server: { port, strictPort: true }, logLevel: "error" });
  await server.listen();
  const browser = await chromium.launch({ executablePath });
  try {
    const app = await prepare(browser, url, holding);
    await test(app);
    assert.deepEqual(app.problems, []);
  } finally {
    await browser.close();
    await server.close();
  }
}

async function prepare(browser, url, holding) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const problems = [];
  page.on("pageerror", error => problems.push(error.message));
  page.on("console", message => message.type() === "error" && problems.push(message.text()));
  const shot = name => shots && page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });

  // A wallet that starts on the wrong network and hasn't approved anything.
  const state = { chainId: "0x1", allowance: 0n, permit: undefined, approved: undefined, rejectNext: false, failNext: false, mode: "normal" };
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
  let polls = 0, landing = Promise.resolve();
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
      return state.mode === "silent" ? undefined : reply(route, { requestId: "r1" });
    }
    if (path === "/transactions/r1" && state.mode === "slow") return reply(route, { requestId: "r1", status: "proofGeneration" });
    if (path === "/transactions/r1") {
      const status = ["proofGeneration", state.failNext ? "failed" : "completed"][Math.min(polls++, 1)];
      if (status === "failed") state.failNext = false;
      if (status === "completed") await land();
      return reply(route, { requestId: "r1", status, transactionHash: hash, error: status === "failed" ? "Proof failed." : null });
    }
    throw new Error(`Unexpected request to ${path}`);
  });

  // Puts the last submitted payment on the stand-in chain: its change becomes visible and what it used becomes spent.
  const tools = await browser.newPage();
  await tools.goto(url);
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
    await page.goto(url);
    await page.getByRole("button", { name: "Use a recovery code" }).click();
    await page.getByLabel("Recovery code").fill(code);
    await page.getByRole("button", { name: "Restore account" }).click();
  };
  page.on("dialog", dialog => dialog.accept());
  const balance = text => page.locator(".balance .figure span").first().filter({ hasText: text }).waitFor({ timeout: 40_000 });

  const pay = async (to, amount, chain = "bsc") => {
    await page.getByLabel("Who are you paying?").fill(to);
    await page.getByLabel("Amount", { exact: true }).fill(amount);
    const chains = page.getByLabel("Which chain do they use?");
    if (to.startsWith("0x")) await chains.selectOption(chain);
    await page.getByRole("button", { name: "Review payment" }).click();
  };

  const tab = name => page.locator("nav").getByRole("button", { name }).click();
  const rows = page.locator(".history li");
  const latest = text => rows.first().filter({ hasText: text }).waitFor({ timeout: 40_000 });

  if (holding)
    held.push(await tools.evaluate(async ([secret, quantity]) => {
      const [{ restore }, { sealPayment }, { chain, usdt }] = await Promise.all([import("/src/lib/account.ts"), import("/test/helpers/payment.ts"), import("/test/helpers/chain.ts")]);
      return sealPayment(await restore(secret), chain, usdt, BigInt(quantity));
    }, [code, holding.toString()]));
  await open();
  await balance(holding ? new RegExp(`^${holding / UNIT} USDT$`) : /^0 USDT$/);

  const assertEncrypted = async () => {
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
    assert.ok(stored.length > 10, "records are stored");
    for (const secret of [friend, "USDT", "spends", 'r1"', code.slice(0, 9)]) assert.ok(!stored.includes(secret), "stored records are encrypted");
  };
  return { page, problems, state, wallet, sent, land, open, balance, pay, tab, rows, latest, shot, reply, assertEncrypted };
}
