import type { ReactNode } from "react";
import type { Hex } from "viem";
import type { Crossing } from "../lib/near";
import { chainName } from "../lib/route";
import { shorten } from "./format";

export const ScanLink = ({ hash, children }: { hash: Hex; children: ReactNode }) => (
  <a href={`https://bscscan.com/tx/${hash}`} target="_blank" rel="noreferrer">
    {children}
  </a>
);

export function Receipt({ title, detail, hash, onDone }: { title: string; detail: string; hash?: Hex; onDone: () => void }) {
  return (
    <section className="receipt">
      <h2>{title}</h2>
      <p>{detail}</p>
      {hash && (
        <p>
          <ScanLink hash={hash}>See what the public can see on BscScan</ScanLink>
        </p>
      )}
      <button className="primary" onClick={onDone}>
        Done
      </button>
    </section>
  );
}

/** Follows the money after it leaves AnomaPay. It updates by itself as the wallet keeps checking. */
export function CrossingReceipt({ crossing, hash, onDone }: { crossing: Crossing; hash?: Hex; onDone: () => void }) {
  const { state, receives, symbol, recipient } = crossing;
  const chain = chainName(crossing.chain);
  const [title, detail] = {
    moving: [`On its way to ${chain}`, `It has left your private balance, and NEAR Intents is delivering about ${receives} ${symbol}. You can leave this page. History shows when it arrives.`],
    delivered: ["Payment delivered", `${receives} ${symbol} reached ${shorten(recipient)} on ${chain}.`],
    refunded: ["Payment refunded", "NEAR Intents couldn't deliver it and returned the money to your refund address. Open History to get it back."],
    failed: ["Delivery failed", "NEAR Intents reported a problem. Open History for the details to give their support team."],
  }[state] as [string, string];
  return (
    <div aria-live="polite">
      <Receipt title={title} detail={detail} hash={hash} onDone={onDone} />
    </div>
  );
}

/** Asks before closing the page while money is moving. */
export const warnOnLeave = () => {
  const stop = (event: BeforeUnloadEvent) => event.preventDefault();
  window.addEventListener("beforeunload", stop);
  return () => window.removeEventListener("beforeunload", stop);
};
