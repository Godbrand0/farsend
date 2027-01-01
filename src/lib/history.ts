import {
  decryptJson,
  encryptJson,
  getCreatedResources,
  getOwnedCreatedResources,
  NullifierKey,
  Resource,
  type Parameters,
  type UserKeyring,
} from "@anomaorg/anoma-app-sdk";
import { concatBytes, keccak256, stringToBytes, type Hex } from "viem";
import { BACKEND, paymentId, type ChainConfig, type Ledger } from "./anoma";
import { HttpError, requestJson } from "./http";
import { checkCrossing, type Crossing } from "./near";
import { PaymentError, submit, waitFor, type Status } from "./transaction";

/** Money this transaction pays back to us: change, a deposit, or a payment to ourselves. */
export type Incoming = { id: string; amount: bigint };

/**
 * sending: we haven't heard whether AnomaPay received it.
 * waiting: AnomaPay has it and gave us a request ID.
 */
export type Entry = {
  id: string;
  kind: "send" | "deposit";
  at: number;
  amount: bigint;
  symbol: string;
  to?: string;
  spends: string[];
  incoming: Incoming[];
  state: "sending" | "waiting" | "done" | "failed";
  requestId?: string;
  hash?: Hex;
  /** Set when the money continues to another chain. `state` covers only the part inside AnomaPay. */
  crossing?: Crossing;
};
export type NewEntry = Pick<Entry, "kind" | "amount" | "symbol" | "to" | "spends" | "crossing">;

const KEEP = 100;
/** By now a payment AnomaPay received would have shown up, and a deposit signature has long expired. */
const GIVE_UP_AFTER = 30 * 60_000;

export const isOpen = (entry: Entry) => entry.state === "sending" || entry.state === "waiting";

export const isCrossing = (entry: Entry) => entry.state === "done" && entry.crossing?.state === "moving";

/** Money these payments use, which must not be offered again. */
export const spentBy = (entries: Entry[]) => new Set(entries.flatMap(entry => (entry.state === "failed" ? [] : entry.spends)));

/** Money coming back to us that the indexer hasn't listed yet. */
export const arriving = (entries: Entry[], symbol: string, ledger: Ledger) =>
  entries
    .filter(entry => entry.state !== "failed" && entry.symbol === symbol)
    .flatMap(entry => entry.incoming)
    .reduce((sum, item) => (ledger.seen.has(item.id) ? sum : sum + item.amount), 0n);

const DAY = 24 * 60 * 60_000;

/** A recent deposit within 2% of this amount. Anyone watching could guess that the two belong to the same person. */
export const lookalikeDeposit = (entries: Entry[], amount: bigint, symbol: string, now = Date.now()) =>
  entries.find(entry => {
    const gap = entry.amount > amount ? entry.amount - amount : amount - entry.amount;
    return entry.kind === "deposit" && entry.state !== "failed" && entry.symbol === symbol && now - entry.at < DAY && gap * 50n <= entry.amount;
  });

export function incomingFrom(keyring: UserKeyring, transaction: Parameters): Incoming[] {
  const key = new NullifierKey(keyring.nullifierKeyPair.nk);
  return getOwnedCreatedResources(getCreatedResources(transaction), keyring.encryptionKeyPair.publicKey).map(({ resource }) => ({
    id: paymentId(Resource.decode(resource).nullifier(key).toHex()),
    amount: BigInt(resource.quantity),
  }));
}

const AMOUNT = /^\d+$/;
const revive = (key: string, value: unknown) => (key === "amount" && typeof value === "string" && AMOUNT.test(value) ? BigInt(value) : value);

export type History = ReturnType<typeof openHistory>;

/** Payment records kept in this browser, encrypted with a key that only the passkey or recovery code can produce. */
export function openHistory(keyring: UserKeyring, storage: Pick<Storage, "getItem" | "setItem"> = localStorage) {
  // The name mustn't tell someone with this computer which account was used.
  const name = `farsend:${keccak256(concatBytes([keyring.storageKey, stringToBytes("history")])).slice(2, 18)}`;
  const listeners = new Set<() => void>();

  const list = async (): Promise<Entry[]> => {
    let stored: string | null = null;
    try {
      stored = storage.getItem(name);
    } catch {
      // Storage is blocked. The balance still works, and sending is refused when the record can't be saved.
    }
    if (!stored) return [];
    // Unreadable records can't be repaired. The balance itself always comes from AnomaPay.
    return decryptJson<Entry[]>(keyring.storageKey, stored, revive).catch(() => []);
  };
  // The lock stops two tabs from overwriting each other's records.
  const edit = (change: (entries: Entry[]) => Entry[]) =>
    navigator.locks.request(name, async () => {
      const entries = change(await list());
      const open = entries.filter((entry, i) => i < KEEP || isOpen(entry) || (entry.crossing && entry.crossing.state !== "delivered"));
      storage.setItem(name, await encryptJson(keyring.storageKey, open));
      listeners.forEach(tell => tell());
    });

  return {
    list,
    add: (entry: Entry) => edit(entries => [entry, ...entries]),
    /** A finished payment stays finished, whichever check notices it first. */
    update: (id: string, patch: Partial<Entry>) =>
      edit(entries =>
        entries.map(entry => (entry.id !== id ? entry : entry.state === "done" ? { ...entry, hash: entry.hash ?? patch.hash, crossing: patch.crossing ?? entry.crossing } : { ...entry, ...patch }))
      ),
    watch(tell: () => void) {
      const fromOtherTab = (event: StorageEvent) => event.key === name && tell();
      listeners.add(tell);
      globalThis.addEventListener?.("storage", fromOtherTab);
      return () => {
        listeners.delete(tell);
        globalThis.removeEventListener?.("storage", fromOtherTab);
      };
    },
  };
}

/** Records the payment, sends it and follows it. The record comes first, so closing the page can't lose it. */
export async function sendAndRecord(request: {
  history: History;
  keyring: UserKeyring;
  chain: ChainConfig;
  transaction: Parameters;
  entry: NewEntry;
  id?: string;
  onStatus?: (status: Status) => void;
}): Promise<Hex | undefined> {
  const { history, keyring, chain, transaction, onStatus } = request;
  const id = request.id ?? crypto.randomUUID();
  // Once it has been sent, a storage problem must not look like a payment problem.
  const note = (patch: Partial<Entry>) => history.update(id, patch).catch(() => {});
  try {
    await history.add({ ...request.entry, id, at: Date.now(), incoming: incomingFrom(keyring, transaction), state: "sending" });
  } catch {
    throw new PaymentError("refused", "This browser couldn't save a record of the payment, so it wasn't sent. Check that the browser allows this site to store data.");
  }
  try {
    const requestId = await submit(chain, transaction);
    await note({ state: "waiting", requestId });
    const hash = await waitFor(requestId, { onStatus });
    await note({ state: "done", hash });
    return hash;
  } catch (error) {
    if (error instanceof PaymentError && error.outcome !== "unknown") await note({ state: "failed" });
    throw error;
  }
}

/** Works out how unfinished payments ended. It only looks, and never sends anything again. */
export async function settle(history: History, ledger: Ledger, now = Date.now()): Promise<void> {
  const check = async (entry: Entry): Promise<Partial<Entry> | undefined> => {
    // Only this exact transaction could have created these payments, so finding one is proof.
    const arrived = entry.incoming.find(item => ledger.seen.has(item.id));
    if (arrived) return { state: "done", hash: ledger.seen.get(arrived.id) };
    if (!isOpen(entry)) return undefined;
    if (entry.incoming.length === 0 && entry.spends.length > 0 && entry.spends.every(id => ledger.spent.has(id))) return { state: "done" };
    const old = now - entry.at > GIVE_UP_AFTER;
    if (!entry.requestId) return old ? { state: "failed" } : undefined;
    try {
      const result = await requestJson<{ status: Status; transactionHash?: Hex | null }>(`${BACKEND}/transactions/${encodeURIComponent(entry.requestId)}`);
      if (result.status === "completed") return { state: "done", hash: result.transactionHash ?? undefined };
      if (result.status === "failed") return { state: "failed" };
    } catch (error) {
      // Only a server that no longer knows the payment settles anything. Being offline doesn't.
      if (old && error instanceof HttpError && error.status === 404) return { state: "failed" };
    }
    return undefined;
  };
  const unfinished = (await history.list()).filter(entry => entry.state !== "done" || isCrossing(entry));
  await Promise.all(
    unfinished.map(async entry => {
      const crossing = isCrossing(entry) && (await checkCrossing(entry.crossing!, entry.hash));
      const patch = crossing ? { crossing } : entry.state === "done" ? undefined : await check(entry);
      if (patch) await history.update(entry.id, patch);
    })
  );
}
