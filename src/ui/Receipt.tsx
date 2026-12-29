import type { ReactNode } from "react";
import type { Hex } from "viem";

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

/** Asks before closing the page while money is moving. */
export const warnOnLeave = () => {
  const stop = (event: BeforeUnloadEvent) => event.preventDefault();
  window.addEventListener("beforeunload", stop);
  return () => window.removeEventListener("beforeunload", stop);
};
