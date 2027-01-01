import { useEffect, useState, type FormEvent } from "react";
import { prepareSdk, restore, signIn, signUp, type Account } from "../lib/account";
import { Demo } from "./Demo";
import { Envelope } from "./Envelope";
import { messageOf } from "./format";
import { Wallet } from "./Wallet";

export function App() {
  const [account, setAccount] = useState<Account>();
  const [unsaved, setUnsaved] = useState(false);
  const [demo, setDemo] = useState(false);

  if (demo) return <Demo onLeave={() => setDemo(false)} />;
  if (!account)
    return (
      <Welcome
        onDemo={() => setDemo(true)}
        onOpen={(opened, isNew) => {
          setUnsaved(isNew);
          setAccount(opened);
        }}
      />
    );
  if (unsaved) return <SaveCode account={account} onDone={() => setUnsaved(false)} />;
  return <Wallet account={account} onSignOut={() => setAccount(undefined)} />;
}

function Welcome({ onDemo, onOpen }: { onDemo: () => void; onOpen: (account: Account, isNew: boolean) => void }) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [restoring, setRestoring] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => void prepareSdk().catch(() => {}), []);

  const open = async (run: () => Promise<Account>, isNew = false) => {
    setBusy(true);
    setError("");
    try {
      onOpen(await run(), isNew);
    } catch (problem) {
      setError(messageOf(problem));
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void (restoring ? open(() => restore(code)) : open(() => signUp(name.trim() || "My account"), true));
  };

  return (
    <main className="welcome">
      <div className="welcome-copy">
        <p className="brand">Farsend</p>
        <h1>Pay anyone, on any chain, without showing them your wallet.</h1>
        <p className="lead">They get the money. They don't get your address, your balance or your history.</p>
        <form onSubmit={submit}>
          {restoring ? (
            <label>
              Recovery code
              <textarea value={code} onChange={event => setCode(event.target.value)} rows={3} autoComplete="off" spellCheck={false} />
            </label>
          ) : (
            <label>
              Name this account
              <input value={name} onChange={event => setName(event.target.value)} placeholder="My account" maxLength={40} autoComplete="off" />
            </label>
          )}
          <button className="primary" disabled={busy}>
            {busy ? "Waiting for you to confirm…" : restoring ? "Restore account" : "Create account"}
          </button>
        </form>
        <p className="alternatives">
          <button className="link" disabled={busy} onClick={() => void open(signIn)}>
            Sign in with a passkey
          </button>
          <button className="link" disabled={busy} onClick={() => (setRestoring(!restoring), setError(""))}>
            {restoring ? "Create a new account" : "Use a recovery code"}
          </button>
          <button className="link" disabled={busy} onClick={onDemo}>
            Try it with pretend money
          </button>
        </p>
        {error && <p className="error" role="alert">{error}</p>}
      </div>
      <Envelope to="0x71C7…976F on Base" amount="20 USDT" via="Private sender" />
    </main>
  );
}

function SaveCode({ account, onDone }: { account: Account; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  return (
    <main className="sheet">
      <h1>Save your recovery code</h1>
      <p className="lead">
        If you lose your passkey, this code is the only way back to your money. Anyone who has it can spend everything, so keep it
        offline and never share it.
      </p>
      <code className="recovery">{account.recoveryCode}</code>
      <label className="check">
        <input type="checkbox" checked={saved} onChange={event => setSaved(event.target.checked)} />I wrote it down somewhere safe
      </label>
      <button className="primary" disabled={!saved} onClick={onDone}>
        Open my account
      </button>
    </main>
  );
}
