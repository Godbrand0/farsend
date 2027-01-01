import { useState } from "react";
import { Envelope } from "./Envelope";

const WALLET = "0x71C7…976F";

/** Made-up people and payments. This screen never touches an account or the network. */
const PEOPLE = [
  {
    name: "Ada, who has AnomaPay",
    to: "Ada's private address",
    via: "AnomaPay",
    recipient: undefined,
    amount: undefined,
    note: "Anyone can see that a private payment happened, and nothing about it.",
  },
  {
    name: "Ben, on BNB Chain",
    to: "0x90F7…b906",
    via: "BNB Chain",
    recipient: "0x90F7…b906",
    amount: "20 USDT",
    note: "The money comes out of AnomaPay, which many people share. Nothing in it points to you.",
  },
  {
    name: "Chidi, on Base",
    to: "0x15d3…6A65",
    via: "Base",
    recipient: "0x15d3…6A65 on Base",
    amount: "about 20 USDC",
    note: "The money comes out of AnomaPay and NEAR Intents delivers it on Base. Nothing in it points to you. In the real app, sending to Base isn't switched on yet.",
  },
];

export function Demo({ onLeave }: { onLeave: () => void }) {
  const [index, setIndex] = useState(2);
  const [sent, setSent] = useState(false);
  const person = PEOPLE[index]!;

  return (
    <main className="demo">
      <header>
        <p className="brand">Farsend</p>
        <button className="link" onClick={onLeave}>
          Leave the demo
        </button>
      </header>
      <p className="notice">This is a demo with pretend money. Nothing is sent.</p>

      {!sent && (
        <section className="send">
          <form
            onSubmit={event => {
              event.preventDefault();
              setSent(true);
            }}
          >
            <h1>Pay someone 20 USDT</h1>
            <fieldset>
              <legend>Who are you paying?</legend>
              {PEOPLE.map((item, i) => (
                <label key={item.name} className="check">
                  <input type="radio" name="person" checked={i === index} onChange={() => setIndex(i)} />
                  {item.name}
                </label>
              ))}
            </fieldset>
            <button className="primary">Send pretend payment</button>
          </form>
          <Envelope to={person.to} amount="20 USDT" via={person.via} />
        </section>
      )}

      {sent && (
        <>
          <h1>What the public sees</h1>
          <div className="records">
            <section className="farsend-record">
              <h3>When you pay with Farsend</h3>
              <Facts to={person.recipient} amount={person.amount} />
              <p>{person.note}</p>
            </section>
            <section>
              <h3>When you pay from a normal wallet</h3>
              <Facts from={WALLET} to={person.recipient ?? "0x3C44…93BC"} amount="20 USDT" />
              <p>Anyone can look up {WALLET} to see its balance, where its money came from, and everyone else it has paid.</p>
            </section>
          </div>
          <p>The services that carry a payment can see more: AnomaPay sees the ones it processes, and NEAR Intents sees the ones it delivers. This shows what people reading the blockchain can see.</p>
          <div className="choices">
            <button className="primary" onClick={() => setSent(false)}>
              Try another
            </button>
          </div>
        </>
      )}
    </main>
  );
}

const Facts = ({ from, to, amount }: { from?: string; to?: string; amount?: string }) => (
  <dl>
    {[
      ["From", from],
      ["To", to],
      ["Amount", amount],
    ].map(([name, value]) => (
      <div key={name} style={{ display: "contents" }}>
        <dt>{name}</dt>
        <dd>{value ?? <span className="blank">Hidden</span>}</dd>
      </div>
    ))}
  </dl>
);
