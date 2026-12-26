// The parts of the per-save copies and of a restore that touch neither the
// database nor the bucket (saves.ts and restore.ts do that), so a node test can
// load them. docs/ktn/recovery.md has the whole design.

// A copy is named for the moment the game document was last written: Firestore's
// own time for it, in microseconds, as 17 digits. Names sort as the game moved on,
// whichever server wrote them and in whatever order the writes finished.
export const momentName = (micros: bigint) => micros.toString().padStart(17, "0");
export const validMoment = (name: unknown): name is string => typeof name === "string" && /^[0-9]{17}$/.test(name);
export const momentAt = (name: string) => (validMoment(name) ? Number(BigInt(name) / BigInt(1000)) : undefined);

type Stamp = { seconds: number; nanoseconds: number; toMillis: () => number };
const isStamp = (v: unknown): v is Stamp => !!v && typeof v === "object" && typeof (v as Stamp).toMillis === "function" && typeof (v as Stamp).seconds === "number";

// JSON has no timestamp, and the game and every log entry carry one (deleteAt).
export function enc(v: unknown): unknown {
  if (isStamp(v)) return { __ts: [v.seconds, v.nanoseconds] };
  if (Array.isArray(v)) return v.map(enc);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)]));
  return v;
}
export function dec(v: unknown, stamp: (seconds: number, nanoseconds: number) => unknown): unknown {
  if (Array.isArray(v)) return v.map((x) => dec(x, stamp));
  if (v && typeof v === "object") {
    const ts = (v as { __ts?: unknown }).__ts;
    if (Array.isArray(ts) && ts.length === 2 && Object.keys(v).length === 1) return stamp(Number(ts[0]), Number(ts[1]));
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, dec(x, stamp)]));
  }
  return v;
}

// The same value whatever order its keys were stored in.
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
}
export const sameValue = (a: unknown, b: unknown) => stable(a) === stable(b);

export type CopiedEntry = { id: string } & Record<string, unknown>;

// What a restore does to the log: delete the entries the copy doesn't have, write
// the ones that are missing or differ, and leave the rest. `now` and `then` are
// both in the copy's form (enc), so a timestamp compares as its numbers.
export function logPlan(now: Map<string, unknown>, then: CopiedEntry[]) {
  const kept = new Set(then.map((e) => e.id));
  const del = [...now.keys()].filter((id) => !kept.has(id));
  const set: { id: string; data: Record<string, unknown> }[] = [];
  for (const { id, ...data } of then) if (!now.has(id) || !sameValue(now.get(id), data)) set.push({ id, data });
  return { del, set };
}

export function batches<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// Two marks in the game document's `state`, both the fork's own. In `state` because
// that is the one part of the game the phone's store hands to the screens untouched
// (buildCompleteState), and upstream writes single fields of it, but for one case: undoing a phase change puts
// the whole state back as it was then, and with it the forkRestored of that time (or none).
// - state.forkRestore, while a restore runs (and after one that was cut short, until
//   it is run again): saves are refused, and the phones say so.
// - state.forkRestored, from the last restore that finished: its id is what a
//   phone's save says it has seen (`restored`, beside the action), so a screen from before it
//   can't save onto the restored game.
export type Restoring = { id: number; to: string; by: string; at: number; running: true; kind: "rewind" | "rebuild"; before?: string; writing?: true };
export type Restored = { id: number; to: string; by: string; at: number; kind: "rewind" | "rebuild"; before?: string };
type Marked = { forkRestore?: Partial<Restoring>; forkRestored?: Partial<Restored> };
type Game = Record<string, unknown> & { state?: Record<string, unknown> };

// The mark a restore starts with. `writing` is set just before the log is touched (restore.ts), together
// with `before`; a try after one that got that far has both from its first moment, since the log may be half old.
export function restoringMark(prev: Partial<Restoring> | undefined, { id, to, by }: { id: number; to: string; by: string }): Restoring {
  const cut = prev?.running ? prev : undefined;
  return { id, to, by, at: id, running: true, kind: "rewind", ...(cut?.before ? { before: cut.before } : {}), ...(cut?.writing || cut?.before ? { writing: true } : {}) };
}
// Until then nothing in the game has changed, so the restore can simply be dropped.
export const canCancel = (mark: Partial<Restoring> | undefined) => !!mark?.running && !mark.writing && !mark.before; // both are set in one write

// What a restore's last write (the game document) finds. It is tried again when its answer didn't come, and
// by then it may have landed: the mark is gone and the game names this restore. That is done, not failed.
export function lastWrite(state: object | undefined, id: number, marked: boolean): "write" | "done" | "lost" {
  const { forkRestore, forkRestored } = (state ?? {}) as Marked;
  if (forkRestored?.id === id) return "done";
  return !marked || forkRestore?.id === id ? "write" : "lost";
}

// A copy never says "being restored": that is about the database, not the game.
export function stripMarks<T extends Game>(game: T): T {
  if (!game.state || typeof game.state !== "object") return game;
  const { forkRestore: _running, ...state } = game.state;
  return { ...game, state };
}

// The game document a restore writes last: the copy's, except that its sequence
// number is past the live game's. A phone that tapped since the copy holds the
// server's updates back until the server's number reaches its own
// (src/context/DataStore.tsx), so a lower one would never show on that phone.
export function restoredGame<T extends Game>(copy: T, liveSequenceNum: number, restored: Restored) {
  const seq = Math.max(Number(copy.sequenceNum) || 0, Number(liveSequenceNum) || 0) + 1;
  const { forkRestore: _running, ...state } = copy.state ?? {};
  return { ...copy, sequenceNum: seq, state: { ...state, forkRestored: restored } };
}

// The restore a screen shows, for its saves to name (0: none yet).
export const restoreSeen = (state: object | undefined) => Number((state as Marked | undefined)?.forkRestored?.id) || 0;

// Why a save is refused because of a restore, or undefined. Called inside the
// save's transaction (guard.ts), with the game document that transaction read.
// A save that says nothing about restores (upstream's own screens) is taken, as before.
export function restoreRefusal(game: { state?: object }, data: { restored?: unknown }): string | undefined {
  const state = game.state as Marked | undefined;
  if (state?.forkRestore?.running) return "the game is being put back to an earlier moment. If this stays, open Restore: it can be finished or cancelled there";
  const seen = data.restored;
  if (seen === undefined || seen === null) return;
  const last = state?.forkRestored;
  if (seen !== restoreSeen(state)) return `the game was put back to an earlier moment${last?.by ? ` by ${last.by}` : ""}, and this screen was from before that`;
}

// When the database deletes a document by itself (its `deleteAt`, set when the game was made). A copy
// keeps the game's own, which has passed when an expired game is rebuilt: written back as it is, the
// game would be gone again within a day. So what a restore writes expires no sooner than `until`.
// `data` and `until` are in the copy's form (enc). A document without a deleteAt never expires.
export const KEEP_MS = 30 * 24 * 60 * 60 * 1000; // as long as a new game (create-game)
export type EncStamp = { __ts: [number, number] };
export function expiresNoSooner<T extends Record<string, unknown>>(data: T, until: EncStamp | undefined): T {
  const own = (data.deleteAt as EncStamp | undefined)?.__ts;
  if (!own || !until) return data;
  const sooner = own[0] !== until.__ts[0] ? own[0] < until.__ts[0] : own[1] < until.__ts[1];
  return sooner ? { ...data, deleteAt: until } : data;
}

// Which moments look damaged: the log only grows, except that Undo takes entries off one by one, choosing another
// action takes a turn's off at once, and a restore puts a shorter log back. So a moment with far fewer entries (a quarter gone) than the last good one is marked,
// and so are the ones after it, until the entries are back or another moment is put back (`restored`: that
// restore's id, `restoredTo`: the moment, whose own mark the game then has). `list` is newest first.
type Counted = { name: string; entries?: number; restored?: string; restoredTo?: string };
export function markDamaged<T extends Counted>(list: T[]): (T & { damaged?: true })[] {
  const bad = new Set<string>();
  let good: number | undefined; // the entries of the last good moment
  let restored: string | undefined;
  for (const m of [...list].reverse()) {
    if (m.entries === undefined) continue;
    const putBack = m.restored !== restored;
    restored = m.restored;
    const lost = (good ?? 0) - m.entries;
    if (putBack ? bad.has(m.restoredTo ?? "") : lost >= 20 && lost >= (good ?? 0) / 4) bad.add(m.name);
    else good = m.entries;
  }
  return list.map((m) => (bad.has(m.name) ? { ...m, damaged: true } : m));
}

// What a restore on a game that is still there may not expire sooner than: the game's own date. But a game whose
// day has passed, or nearly, is being deleted piece by piece, and one whose date is damaged has none to go by:
// those get 30 days like a rebuilt one, and `extend` says its private things need them too.
export function expiryFor(live: unknown, now: number): { until: EncStamp; extend: boolean } {
  const ts = (live as { __ts?: unknown } | undefined)?.__ts;
  const own = Array.isArray(ts) && ts.length === 2 && ts.every(Number.isFinite) ? (live as EncStamp) : undefined;
  if (own && own.__ts[0] * 1000 > now + 2 * 24 * 60 * 60 * 1000) return { until: own, extend: false };
  return { until: { __ts: [Math.floor((now + KEEP_MS) / 1000), 0] }, extend: true };
}

// Which copies to delete: those older than `keepMs`, by the time in their name, except
// the newest copy in each folder (a game idle for longer must still be restorable, and
// rebuildable from its newest private copy). A file whose name isn't a moment is left alone.
export function pruneList(names: string[], now: number, keepMs: number): string[] {
  const newest = new Map<string, string>();
  const moments = names.filter((n) => momentAt(n.split("/").pop()!.replace(/\.json\.gz$/, "")) !== undefined);
  for (const n of moments) {
    const dir = n.slice(0, n.lastIndexOf("/"));
    if (!newest.has(dir) || n > newest.get(dir)!) newest.set(dir, n);
  }
  return moments.filter((n) => now - momentAt(n.split("/").pop()!.replace(/\.json\.gz$/, ""))! > keepMs && newest.get(n.slice(0, n.lastIndexOf("/"))) !== n);
}

// A rebuilt game's number has to be above any open phone's, and a phone can be a few
// taps past the newest copy. (A rewind reads the live game's number instead.)
export const REBUILD_AHEAD = 1000;

// The timers a restore writes: the copy's, stamped with the restore. A phone keeps
// whichever clock is further on (seam S15) and sends it every few seconds, so without
// the stamp every open phone would put the old time straight back.
export const restoredTimers = (timers: Record<string, unknown>, id: number) => ({ ...timers, restored: id });

// Whether `theirs` (a phone's clock) is from before the restore `ours` (the timers
// document) carries. Such a clock doesn't count, however far ahead it is.
export const timersFromBefore = (ours: object | undefined, theirs: object | undefined) =>
  ((ours as { restored?: unknown } | undefined)?.restored ?? 0) !== ((theirs as { restored?: unknown } | undefined)?.restored ?? 0);

// One answer per key for everybody who asks while it is being made and for `ms` after. `drop` when it is out
// of date: the next one to ask gets a new run, never one that started before. A failure isn't kept.
export function sharedFor<T>(ms: number, run: (key: string) => Promise<T>, now: () => number = Date.now) {
  const kept = new Map<string, { done?: number; answer: Promise<T> }>();
  return {
    get(key: string): Promise<T> {
      for (const [k, e] of kept) if (e.done !== undefined && now() - e.done > ms) kept.delete(k);
      const hit = kept.get(key);
      if (hit) return hit.answer;
      const e: { done?: number; answer: Promise<T> } = { answer: run(key) };
      kept.set(key, e);
      e.answer.then(() => { e.done = now(); }, () => { if (kept.get(key) === e) kept.delete(key); });
      return e.answer;
    },
    drop: (key: string) => void kept.delete(key),
    size: () => kept.size,
  };
}

// One run at a time per key. A request that arrives during a run asks for one more
// run after it and gets that run's result, so the last run always starts after the
// last request: runs can't finish out of order (as exportGame.ts does for exports).
export function oneAtATime<T>(run: (key: string) => Promise<T>, flights = new Map<string, { again: boolean; next?: Promise<T>; done: Promise<T> }>()) {
  const start = (key: string): Promise<T> => {
    const cur = flights.get(key);
    if (cur) {
      cur.again = true;
      return (cur.next ??= cur.done.then(() => undefined, () => undefined).then(() => start(key)));
    }
    const f: { again: boolean; next?: Promise<T>; done: Promise<T> } = { again: false, done: undefined as unknown as Promise<T> };
    flights.set(key, f);
    f.done = run(key).finally(() => { if (flights.get(key) === f) flights.delete(key); });
    return f.done;
  };
  return start;
}
