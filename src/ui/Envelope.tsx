const short = (value: string) => (value.length > 34 ? `${value.slice(0, 16)}…${value.slice(-12)}` : value);

/** The one picture in the app: a letter whose return address is always blank. */
export function Envelope({ to, amount, via }: { to: string; amount: string; via: string }) {
  return (
    <figure className="envelope" aria-label={`Payment of ${amount} to ${to || "nobody yet"} by ${via}. The sender is blank.`}>
      <div className="envelope-paper">
        <div className="envelope-from">
          <span>From</span>
          <i aria-hidden="true" />
          <i aria-hidden="true" />
        </div>
        <div className="stamp">
          <strong>{amount}</strong>
          <span>{via}</span>
        </div>
        <div className="envelope-to">
          <span>To</span>
          <p>{to ? short(to) : "Anyone you like"}</p>
        </div>
      </div>
    </figure>
  );
}
