import { useCallback, useEffect, useState } from "react";
import { formatUnits } from "viem";
import type { Account } from "../lib/account";
import { loadBalances, loadBnbChain, type Balance } from "../lib/anoma";
import { messageOf } from "./App";
import { Send } from "./Send";

const SENDABLE = ["USDT", "USDC"];

type Load = { state: "loading" } | { state: "ready"; balances: Balance[] } | { state: "failed"; message: string };

export function Wallet({ account, onSignOut }: { account: Account; onSignOut: () => void }) {
  const [tab, setTab] = useState<"send" | "receive">("send");
  const [load, setLoad] = useState<Load>({ state: "loading" });

  const refresh = useCallback(async () => {
    setLoad({ state: "loading" });
    try {
      setLoad({ state: "ready", balances: await loadBalances(account.keyring, await loadBnbChain()) });
    } catch (error) {
      setLoad({ state: "failed", message: messageOf(error) });
    }
  }, [account]);
  useEffect(() => void refresh(), [refresh]);

  const balanceOf = (symbol: string) =>
    load.state === "ready" ? load.balances.find(item => item.token.symbol === symbol) : undefined;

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
        {load.state === "loading" && <p className="figure">Checking…</p>}
        {load.state === "failed" && (
          <p className="error" role="alert">
            Couldn't check your balance. {load.message}
          </p>
        )}
        {load.state === "ready" && (
          <p className="figure">
            {SENDABLE.map(symbol => {
              const item = balanceOf(symbol);
              return <span key={symbol}>{`${item ? formatUnits(item.amount, item.token.decimals) : "0"} ${symbol}`}</span>;
            })}
          </p>
        )}
        {load.state !== "loading" && (
          <button className="link" onClick={() => void refresh()}>
            Check again
          </button>
        )}
      </section>

      <nav aria-label="Account">
        <button aria-pressed={tab === "send"} onClick={() => setTab("send")}>
          Send
        </button>
        <button aria-pressed={tab === "receive"} onClick={() => setTab("receive")}>
          Receive
        </button>
      </nav>

      {tab === "send" ? <Send symbols={SENDABLE} /> : <Receive address={account.payAddress} />}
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
