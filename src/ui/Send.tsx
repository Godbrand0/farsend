import { useEffect, useState } from "react";
import {
  chainName,
  chainsFor,
  previewCrossChain,
  readAmount,
  readDestination,
  routeFor,
  type ChainId,
  type Quote,
} from "../lib/route";
import { messageOf } from "./App";
import { Envelope } from "./Envelope";

const DECIMALS = 18; // USDT and USDC both use 18 on BNB Chain.

const EXPLAIN = {
  private: "Both of you have AnomaPay, so the sender, recipient and amount all stay hidden.",
  withdraw: "The recipient and amount will be public on BNB Chain. Your account won't be.",
  crosschain: "The recipient and amount will be public. Your account won't be. NEAR Intents carries the money across.",
} as const;

type Price = { state: "idle" | "loading" } | { state: "ready"; quote: Quote } | { state: "failed"; message: string };

export function Send({ symbols }: { symbols: string[] }) {
  const [to, setTo] = useState("");
  const [text, setText] = useState("");
  const [symbol, setSymbol] = useState(symbols[0]!);
  const [choice, setChoice] = useState<ChainId>("base");
  const [price, setPrice] = useState<Price>({ state: "idle" });

  const destination = readDestination(to);
  const options = chainsFor(destination);
  const chain = options.includes(choice) ? choice : options[0];
  const amount = readAmount(text, DECIMALS);
  const route = chain && routeFor(destination, chain);

  useEffect(() => {
    if (route !== "crosschain" || !chain || !amount) return setPrice({ state: "idle" });
    let current = true;
    setPrice({ state: "loading" });
    const timer = setTimeout(() => {
      previewCrossChain({ amount, symbol, chain, recipient: to }).then(
        quote => current && setPrice({ state: "ready", quote }),
        (error: unknown) => current && setPrice({ state: "failed", message: messageOf(error) })
      );
    }, 500);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [route, chain, amount, symbol, to]);

  return (
    <section className="send">
      <form onSubmit={event => event.preventDefault()}>
        <label>
          Who are you paying?
          <input value={to} onChange={event => setTo(event.target.value)} placeholder="Paste their address" autoComplete="off" spellCheck={false} aria-describedby="to-hint" />
        </label>
        <p id="to-hint" className={to && destination === "unknown" ? "error" : "hint"}>
          {to && destination === "unknown" ? "That address isn't complete. Check it and paste it again." : "AnomaPay, 0x and Solana addresses all work."}
        </p>
        <div className="row">
          <label>
            Amount
            <input value={text} onChange={event => setText(event.target.value)} inputMode="decimal" placeholder="0" autoComplete="off" />
          </label>
          <label>
            Pay with
            <select value={symbol} onChange={event => setSymbol(event.target.value)}>
              {symbols.map(item => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
        </div>
        {text && !amount && <p className="error">Enter an amount above zero, using numbers only.</p>}
        {destination === "evm" && (
          <label>
            Which chain do they use?
            <select value={chain} onChange={event => setChoice(event.target.value as ChainId)}>
              {options.map(id => (
                <option key={id} value={id}>
                  {chainName(id)}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className="primary" disabled>
          Send
        </button>
        <p className="hint">Sending isn't switched on yet. You can check routes and prices.</p>
      </form>

      <div className="preview" aria-live="polite">
        <Envelope to={destination === "unknown" ? "" : to.trim()} amount={`${amount ? text.trim() : "0"} ${symbol}`} via={chain ? chainName(chain) : "Any chain"} />
        {route && <p>{EXPLAIN[route]}</p>}
        {price.state === "loading" && <p>Getting a price…</p>}
        {price.state === "failed" && <p className="error">Couldn't get a price. {price.message}</p>}
        {price.state === "ready" && (
          <p className="arrives">
            <strong>
              They get about {Number(price.quote.receives).toFixed(2)} {price.quote.symbol}
            </strong>{" "}
            in about {price.quote.seconds} seconds, plus AnomaPay's fee and proof time.
          </p>
        )}
      </div>
    </section>
  );
}
