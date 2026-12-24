import "server-only";
// One save at a time per game (seam S16). Every save is a transaction on the
// same game document, and two at once make the database throw one out, to try
// again a second or more later: six phones answering Technology together
// waited up to 18 s. So a game's saves wait for each other here, first come
// first served. This is only for speed: the transaction is still what keeps
// the data right, also with a second server process, which wouldn't share this.
const HOLD_MS = 4_000; // a save still running after this lets the next one go
// The longest a request waits here altogether; then it saves whatever is ahead of it. Well under the 20 s after
// which a phone says "Not saved" (SAVE_MS in src/fork/play/useWrite.ts), so it never says that of a save still in line.
const WAIT_MS = 10_000;

// On globalThis: each route's bundle has its own copy of this module. A game's entry is the end of its line, and goes when the line is empty.
const g = globalThis as typeof globalThis & { __forkSaveLines?: Map<string, Promise<void>> };
const lines = (g.__forkSaveLines ??= new Map());

// Done when `p` is, however it ends, or after `ms`. Never fails.
const atMost = (ms: number, p: Promise<unknown>) => new Promise<void>((done) => {
  const late = setTimeout(done, ms);
  const end = () => { clearTimeout(late); done(); };
  p.then(end, end);
});

// One per request: `const inLine = saveLine(gameId)`, then `await inLine(() => the save)`, as often as it tries.
export function saveLine(gameId: string) {
  const by = Date.now() + WAIT_MS;
  return <T>(save: () => Promise<T>): Promise<T> => {
    const ahead = lines.get(gameId);
    const turn = ahead ? atMost(Math.max(0, by - Date.now()), ahead) : Promise.resolve();
    const saved = turn.then(save);
    const over = turn.then(() => atMost(HOLD_MS, saved));
    lines.set(gameId, over);
    void over.then(() => { if (lines.get(gameId) === over) lines.delete(gameId); });
    return saved;
  };
}

// Promise.all for a transaction's reads, but one that fails waits for the others to end. A read that goes on after the
// transaction was rolled back would open a new one, which nobody ends: it keeps the game's log locked for a minute.
export async function allRead<T extends unknown[]>(reads: { [K in keyof T]: Promise<T[K]> }): Promise<T> {
  const rs = await Promise.allSettled(reads);
  const bad = rs.find((r) => r.status === "rejected");
  if (bad) throw bad.reason;
  return rs.map((r) => (r as PromiseFulfilledResult<unknown>).value) as T;
}
