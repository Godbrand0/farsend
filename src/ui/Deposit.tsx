import { useEffect, useState, type FormEvent } from "react";
import type { Hex } from "viem";
import type { Account } from "../lib/account";
import type { ChainConfig, Token } from "../lib/anoma";
import { connect, depositMessage, findWallets, prepareDeposit, type ConnectedWallet, type WalletOption } from "../lib/deposit";
import { sendAndRecord, type History } from "../lib/history";
import { readAmount } from "../lib/route";
import { showAmount, STATUS_TEXT } from "./format";
import { Receipt, warnOnLeave } from "./Receipt";

export function Deposit({ account, chain, tokens, history, onDone }: { account: Account; chain: ChainConfig; tokens: Token[]; history: History; onDone: () => void }) {
  const [options, setOptions] = useState<WalletOption[]>();
  const [wallet, setWallet] = useState<ConnectedWallet>();
  const [symbol, setSymbol] = useState(tokens[0]!.symbol);
  const [held, setHeld] = useState<bigint>();
  const [text, setText] = useState("");
  const [step, setStep] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ detail: string; hash?: Hex }>();

  const token = tokens.find(item => item.symbol === symbol)!;
  const amount = readAmount(text, token.decimals);
  const tooMuch = held !== undefined && amount !== undefined && amount > held;

  useEffect(() => void findWallets().then(setOptions), []);
  useEffect(() => {
    if (!wallet) return;
    let current = true;
    setHeld(undefined);
    wallet.balanceOf(token).then(
      value => current && setHeld(value),
      (problem: unknown) => current && setError(`Couldn't read your wallet's balance. ${depositMessage(problem)}`)
    );
    return () => {
      current = false;
    };
  }, [wallet, token, done]);

  const run = async (work: () => Promise<void>) => {
    setError("");
    try {
      await work();
    } catch (problem) {
      setError(depositMessage(problem));
    } finally {
      setStep("");
    }
  };

  const open = (option: WalletOption) =>
    run(async () => {
      setStep("Waiting for your wallet…");
      setWallet(await connect(option));
    });

  const deposit = (event: FormEvent) => {
    event.preventDefault();
    if (!wallet || !amount || tooMuch || step) return;
    const allowLeaving = warnOnLeave();
    void run(async () => {
      setStep("Checking your wallet…");
      await wallet.useBnbChain();
      if ((await wallet.allowance(token)) < amount) {
        setStep(`Step 1 of 2: allow ${showAmount(amount, token)} in your wallet…`);
        await wallet.approve(token, amount);
      }
      const transaction = await prepareDeposit({
        keyring: account.keyring,
        chain,
        token,
        amount,
        from: wallet.address,
        sign: permit => {
          setStep("Sign the deposit in your wallet…");
          return wallet.sign(permit);
        },
      });
      setStep("Sending it to AnomaPay…");
      const hash = await sendAndRecord({
        history,
        keyring: account.keyring,
        chain,
        transaction,
        entry: { kind: "deposit", amount, symbol: token.symbol, spends: [] },
        onStatus: status => setStep(STATUS_TEXT[status]),
      });
      setDone({ detail: `${showAmount(amount, token)} is on its way into your private balance.`, hash });
      setText("");
    }).finally(allowLeaving);
  };

  if (done)
    return (
      <Receipt
        title="Money added"
        {...done}
        onDone={() => {
          setDone(undefined);
          onDone();
        }}
      />
    );

  return (
    <section className="deposit">
      <h2>Add money from a wallet</h2>
      <p>
        This step is public. People can see that your wallet put money into AnomaPay, and how much. Use a round amount and wait a while
        before paying someone, so the two are harder to link.
      </p>
      {!wallet && options?.length === 0 && <p>No wallet found in this browser. Install one such as MetaMask or Rabby, then reload the page.</p>}
      {!wallet && (
        <div className="choices">
          {options?.map(option => (
            <button key={option.id} className="primary" disabled={!!step} onClick={() => void open(option)}>
              Connect {option.name}
            </button>
          ))}
        </div>
      )}
      {wallet && (
        <form onSubmit={deposit}>
          <p className="hint">
            {wallet.name}, {wallet.address.slice(0, 6)}…{wallet.address.slice(-4)}
            {held !== undefined && `, has ${showAmount(held, token)}`}
          </p>
          <div className="row">
            <label>
              Amount to add
              <input value={text} onChange={event => setText(event.target.value)} inputMode="decimal" placeholder="0" autoComplete="off" disabled={!!step} />
            </label>
            <label>
              Token
              <select value={symbol} onChange={event => setSymbol(event.target.value)} disabled={!!step}>
                {tokens.map(item => (
                  <option key={item.symbol}>{item.symbol}</option>
                ))}
              </select>
            </label>
          </div>
          {text && !amount && <p className="error">Enter an amount above zero, using numbers only.</p>}
          {tooMuch && <p className="error">Your wallet doesn't have that much {symbol}.</p>}
          <button className="primary" disabled={!amount || tooMuch || held === undefined || !!step}>
            Add money
          </button>
          <p className="hint">The first time, your wallet asks twice and needs a little BNB for the network fee.</p>
        </form>
      )}
      <p role="status">{step}</p>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
