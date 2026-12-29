import type { Token } from "../lib/anoma";
import type { Entry } from "../lib/history";
import { shorten, showAmount } from "./format";
import { ScanLink } from "./Receipt";

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

const outcome = (entry: Entry) => {
  if (entry.state === "done") return entry.kind === "send" ? "Sent" : "Added";
  if (entry.state === "failed") return "Didn't go through";
  return "In progress";
};

export function HistoryList({ entries, tokens }: { entries: Entry[]; tokens: Token[] }) {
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
                {entry.kind === "deposit" ? "added from your wallet" : <span title={entry.to}>to {shorten(entry.to ?? "")}</span>}
              </p>
              <p>{outcome(entry)}</p>
              <p className="hint">{when.format(entry.at)}</p>
              <p className="hint">{entry.hash && <ScanLink hash={entry.hash}>BscScan</ScanLink>}</p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
