import { useState } from "react";
import type { Account } from "../lib/account";
import type { Token } from "../lib/anoma";
import type { Entry } from "../lib/history";
import { refundAddress, refundKey, type Crossing } from "../lib/near";
import { chainName } from "../lib/route";
import { shorten, showAmount } from "./format";
import { ScanLink } from "./Receipt";

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

const outcome = (entry: Entry) => {
  if (entry.state === "done" && entry.crossing)
    return { moving: "On its way", delivered: "Delivered", refunded: "Refunded", failed: "Delivery failed" }[entry.crossing.state];
  if (entry.state === "done") return entry.kind === "send" ? "Sent" : "Added";
  if (entry.state === "failed") return "Didn't go through";
  return "In progress";
};

export function HistoryList({ account, entries, tokens }: { account: Account; entries: Entry[]; tokens: Token[] }) {
  return (
    <section className="history">
      <h2>Payments from this browser</h2>
      <p>
        This list is locked with your passkey and saved only here. It leaves out payments you receive, and any you make on another
        device.
      </p>
      {entries.length === 0 && <p>Nothing yet. Payments you send and money you add will show here.</p>}
      <ul>
        {entries.map(entry => {
          const token = tokens.find(item => item.symbol === entry.symbol);
          return (
            <li key={entry.id}>
              <p>
                <strong>{token && showAmount(entry.amount, token)}</strong>{" "}
                {entry.kind === "deposit" ? "added from your wallet" : <span title={entry.to}>to {shorten(entry.to ?? "")}{entry.crossing && ` on ${chainName(entry.crossing.chain)}`}</span>}
              </p>
              <p>{outcome(entry)}</p>
              <p className="hint">{when.format(entry.at)}</p>
              <p className="hint">{entry.hash && <ScanLink hash={entry.hash}>BscScan</ScanLink>}</p>
              {entry.crossing?.state === "refunded" && <Refund account={account} crossing={entry.crossing} />}
              {entry.crossing?.state === "failed" && (
                <p className="aside">Give NEAR Intents' support team this deposit address: {entry.crossing.depositAddress}</p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Refund({ account, crossing }: { account: Account; crossing: Crossing }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="aside">
      <p>The money is at a one-time address that only you control: {refundAddress(account, crossing.refundId)}</p>
      <p>
        To get it back, import that address's key into a wallet, send it a little BNB for network fees, then use Add money. Sending the
        BNB from a wallet people know is yours would link that wallet to this payment.
      </p>
      {shown ? (
        <>
          <p>Anyone with this key can take the refund. It can't open your Farsend account.</p>
          <code className="pay-address">{refundKey(account, crossing.refundId)}</code>
        </>
      ) : (
        <button className="link" onClick={() => setShown(true)}>
          Show the key
        </button>
      )}
    </div>
  );
}
