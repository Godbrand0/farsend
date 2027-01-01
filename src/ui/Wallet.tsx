import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Account } from "../lib/account";
import { loadBnbChain, loadLedger, sumPayments, type ChainConfig, type Ledger } from "../lib/anoma";
import { arriving, isCrossing, isOpen, openHistory, settle, spentBy, type Entry } from "../lib/history";
import { Deposit } from "./Deposit";
import { messageOf, showAmount } from "./format";
import { HistoryList } from "./HistoryList";
import { Send } from "./Send";

const SYMBOLS = ["USDT", "USDC"];
// While money is moving, check often at first and then less often.
const FIRST_CHECK = 4_000;
const SLOWEST_CHECK = 60_000;

type Tab = "send" | "add" | "receive" | "history";
type Data = { chain: ChainConfig; ledger: Ledger };

export function Wallet({ account, onSignOut }: { account: Account; onSignOut: () => void }) {
  const [tab, setTab] = useState<Tab>("send");
  const [data, setData] = useState<Data>();
  const [entries, setEntries] = useState<Entry[]>();
  const [checks, setChecks] = useState(0);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState("");
  const delay = useRef(FIRST_CHECK);
  const history = useMemo(() => openHistory(account.keyring), [account]);

  const refresh = useCallback(async () => {
    try {
      const chain = await loadBnbChain();
      const ledger = await loadLedger(account.keyring, chain);
      await settle(history, ledger);
      setEntries(await history.list());
      setData({ chain, ledger });
      setError("");
    } catch (problem) {
      setError(messageOf(problem));
    } finally {
      setChecking(false);
      setChecks(count => count + 1);
    }
  }, [account, history]);
  useEffect(() => {
    void refresh();
    return history.watch(() => {
      delay.current = FIRST_CHECK;
      void history.list().then(setEntries);
    });
  }, [refresh, history]);

  const tokens = useMemo(
    () => SYMBOLS.flatMap(symbol => data?.chain.tokens.find(token => token.symbol === symbol) ?? []),
    [data?.chain]
  );
  const payments = useMemo(() => {
    const spent = spentBy(entries ?? []);
    return data?.ledger.payments.filter(payment => !spent.has(payment.id)) ?? [];
  }, [data, entries]);
  const balances = sumPayments(payments, tokens);
  const onTheWay = data ? tokens.map(token => ({ token, amount: arriving(entries ?? [], token.symbol, data.ledger) })).filter(item => item.amount > 0n) : [];

  const moving = onTheWay.length > 0 || !!entries?.some(entry => isOpen(entry) || isCrossing(entry));
  useEffect(() => {
    if (!moving) return;
    const timer = setTimeout(() => void refresh(), delay.current);
    delay.current = Math.min(delay.current * 1.5, SLOWEST_CHECK);
    return () => clearTimeout(timer);
  }, [moving, checks, refresh]);

  return (
    <main className="wallet">
      <header>
        <p className="brand">Farsend</p>
        <button className="link" onClick={onSignOut}>
          Sign out
        </button>
      </header>

      <section className="balance" aria-live="polite">
        <h1>Your private balance</h1>
        {!data && checking && <p className="figure">Checking…</p>}
        {data && (
          <p className="figure">
            {tokens.map(token => (
              <span key={token.symbol}>{showAmount(balances.find(item => item.token === token)?.amount ?? 0n, token)}</span>
            ))}
          </p>
        )}
        {onTheWay.length > 0 && (
          <p className="arriving">
            Plus {onTheWay.map(({ token, amount }) => showAmount(amount, token)).join(" and ")} on the way to you. It can take a minute.
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            Couldn't check your balance. {error}
          </p>
        )}
        {(data || !checking) && (
          <button className="link" disabled={checking} onClick={() => (setChecking(true), void refresh())}>
            {checking ? "Checking…" : "Check again"}
          </button>
        )}
      </section>

      <nav aria-label="Account">
        {(
          [
            ["send", "Send"],
            ["add", "Add money"],
            ["receive", "Receive"],
            ["history", "History"],
          ] as const
        ).map(([id, name]) => (
          <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>
            {name}
          </button>
        ))}
      </nav>

      {/* Hidden rather than removed, so switching tabs can't interrupt a payment in progress. */}
      {data && tokens.length > 0 && (
        <>
          <div hidden={tab !== "send"}>
            <Send
              entries={entries ?? []}
              account={account}
              chain={data.chain}
              tokens={tokens}
              payments={payments}
              history={history}
            />
          </div>
          <div hidden={tab !== "add"}>
            <Deposit account={account} chain={data.chain} tokens={tokens} history={history} onDone={() => setTab("send")} />
          </div>
        </>
      )}
      {tab === "receive" && <Receive address={account.payAddress} />}
      {tab === "history" && <HistoryList account={account} entries={entries ?? []} tokens={tokens} />}
    </main>
  );
}

function Receive({ address }: { address: string }) {
  const [copied, setCopied] = useState("");
  const copy = () =>
    navigator.clipboard.writeText(address).then(
      () => setCopied("Address copied"),
      () => setCopied("Couldn't copy. Select the address and copy it yourself.")
    );
  return (
    <section className="receive">
      <h2>Your private address</h2>
      <p>Anyone with AnomaPay can pay this address on BNB Chain. It doesn't reveal your balance or past payments.</p>
      <code className="pay-address">{address}</code>
      <button className="primary" onClick={() => void copy()}>
        Copy address
      </button>
      <p role="status">{copied}</p>
    </section>
  );
}
