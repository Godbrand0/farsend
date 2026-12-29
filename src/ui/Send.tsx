import { useEffect, useState, type FormEvent } from "react";
import type { Hex } from "viem";
import type { Account } from "../lib/account";
import type { ChainConfig, Payment, Token } from "../lib/anoma";
import { sendAndRecord, type History } from "../lib/history";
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
import { prepareSend, type Prepared } from "../lib/send";
import { Envelope } from "./Envelope";
import { messageOf, shorten, showAmount, STATUS_TEXT } from "./format";
import { Receipt, warnOnLeave } from "./Receipt";

const EXPLAIN = {
  private: "Both of you have AnomaPay, so the sender, recipient and amount all stay hidden.",
  withdraw: "The recipient and amount will be public on BNB Chain. Your account won't be.",
  crosschain: "The recipient and amount will be public. Your account won't be. NEAR Intents carries the money across.",
} as const;

type Price = { state: "idle" | "loading" } | { state: "ready"; quote: Quote } | { state: "failed"; message: string };

type Props = {
  account: Account;
  chain: ChainConfig;
  tokens: Token[];
  payments: Payment[];
  history: History;
};

export function Send({ account, chain: bnbChain, tokens, payments, history }: Props) {
  const [to, setTo] = useState("");
  const [text, setText] = useState("");
  const [symbol, setSymbol] = useState(tokens[0]!.symbol);
  const [choice, setChoice] = useState<ChainId>("base");
  const [price, setPrice] = useState<Price>({ state: "idle" });
  const [review, setReview] = useState<Prepared>();
  const [step, setStep] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ detail: string; hash?: Hex }>();

  const token = tokens.find(item => item.symbol === symbol)!;
  const destination = readDestination(to);
  const options = chainsFor(destination);
  const chain = options.includes(choice) ? choice : options[0];
  const amount = readAmount(text, token.decimals);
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

  const prepare = async (event: FormEvent) => {
    event.preventDefault();
    if (!amount || step || !route || route === "crosschain") return;
    setError("");
    setStep("Getting the fee…");
    try {
      setReview(await prepareSend({ keyring: account.keyring, chain: bnbChain, payments, token, to, amount }));
    } catch (problem) {
      setError(messageOf(problem));
    } finally {
      setStep("");
    }
  };

  const pay = async (prepared: Prepared) => {
    if (step) return;
    const allowLeaving = warnOnLeave();
    setError("");
    setStep("Sending it to AnomaPay…");
    try {
      const hash = await sendAndRecord({
        history,
        keyring: account.keyring,
        chain: bnbChain,
        transaction: prepared.transaction,
        entry: { kind: "send", amount: prepared.amount, symbol: prepared.token.symbol, to: prepared.to, spends: prepared.spends },
        onStatus: status => setStep(STATUS_TEXT[status]),
      });
      setDone({ detail: `${showAmount(prepared.amount, prepared.token)} went to ${shorten(prepared.to)}.`, hash });
      setTo("");
      setText("");
    } catch (problem) {
      setError(messageOf(problem));
    } finally {
      // A signed payment is used once. Trying again always starts from a fresh balance and fee.
      setReview(undefined);
      setStep("");
      allowLeaving();
    }
  };

  if (done) return <Receipt title="Payment sent" {...done} onDone={() => setDone(undefined)} />;

  if (review)
    return (
      <section className="send">
        <div className="review">
          <h2>Check this payment</h2>
          <dl>
            <dt>They get</dt>
            <dd>{showAmount(review.amount, review.token)}</dd>
            <dt>AnomaPay's fee</dt>
            <dd>{showAmount(review.fee, review.token)}</dd>
            <dt>You pay in total</dt>
            <dd>{showAmount(review.amount + review.fee, review.token)}</dd>
            <dt>To</dt>
            <dd className="full-address">{review.to}</dd>
          </dl>
          <p>{route && EXPLAIN[route]} Payments can't be undone.</p>
          <div className="choices">
            <button className="primary" disabled={!!step} onClick={() => void pay(review)}>
              Send now
            </button>
            <button className="link" disabled={!!step} onClick={() => setReview(undefined)}>
              Go back
            </button>
          </div>
          <p role="status">{step}</p>
        </div>
        <Envelope to={review.to} amount={showAmount(review.amount, review.token)} via="BNB Chain" />
      </section>
    );

  return (
    <section className="send">
      <form onSubmit={event => void prepare(event)}>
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
              {tokens.map(item => (
                <option key={item.symbol}>{item.symbol}</option>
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
        <button className="primary" disabled={!amount || !route || route === "crosschain" || !!step}>
          Review payment
        </button>
        {route === "crosschain" && <p className="hint">Sending to other chains isn't switched on yet. You can check the price.</p>}
        <p role="status">{step}</p>
        {error && <p className="error" role="alert">{error}</p>}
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
