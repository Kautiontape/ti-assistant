import "server-only";
// Putting a game back from one of its copies in the bucket (saves.ts).
// - Rewind (the game is in the database): the game document, its action log and
//   its timers become the chosen moment's. Seats, notes and messages are not touched.
// - Rebuild (the game is missing from the database): the same, and the seats,
//   notes, messages, password and Discord settings come back from the newest
//   private copy, each only where the database has none. Everything about the
//   game then stays 30 days from now, whatever its expiry was.
// The log is hundreds of documents, more than one batch of writes, so a restore
// is not one transaction. It is made safe to cut short instead:
//   1. state.forkRestore is set on the game (a transaction): from here every
//      save is refused (savesModel.restoreRefusal, called by guard.ts).
//   2. The game as it is now is copied ("before the restore"), which is what
//      undoing the restore puts back. No copy, no restore.
//   3. The log is made the copy's: only entries that differ are written.
//   4. The timers are written.
//   5. The game document is written last, without the mark and with
//      state.forkRestored. Phones show the restored game from this write.
// Killed anywhere before 5, the mark stays, saves stay refused, and running the
// restore again (to the same moment or another) finishes it; step 2 is not
// repeated, so the "before" moment is always the game before the first try.
// The mark says when step 3 starts (`writing`). Until then nothing has changed, and
// the restore can be cancelled (cancelRestore), which doesn't need the bucket.
import { FieldValue, type DocumentData, type DocumentReference, type Firestore } from "firebase-admin/firestore";
import { getFirestoreAdmin } from "../../util/server";
import { copyBefore, copyGame, copyStatus, fromCopy, listMoments, nameOf, readMoment, readNewestPrivate, readPrivateThings, recentMoments, within, type CopyStatus, type Moment, type SaveCopy } from "./saves";
import { saveLine } from "./saveLine";
import { REBUILD_AHEAD, restoredTimers, batches, canCancel, enc, expiresNoSooner, expiryFor, lastWrite, logPlan, restoredGame, restoringMark, validMoment, type EncStamp, type Restored, type Restoring } from "./savesModel";
import { storageReady } from "./storage";

const BATCH = 400;
const DB_MS = 6_000; // a database that doesn't answer in this long counts as down (for the list, and before a restore starts)

export type RestoreResult =
  | { ok: true; kind: "rewind" | "rebuild"; to: string; before?: string; deleted: number; written: number; batches: number; tookMs: number; restored: Restored; privateThings?: boolean }
  | { ok: false; status: number; error: string };

// The restores this server is doing right now.
const running: Set<string> = ((globalThis as { __forkRestores?: Set<string> }).__forkRestores ??= new Set());

export const cleanBy = (by: unknown) => (typeof by === "string" ? by.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 60) : "") || "someone";

// A write that isn't in a transaction isn't tried again by the client when a save's
// transaction holds the document ("ABORTED: Transaction lock timeout"), and saves do
// arrive during a restore. Every write here can be repeated, so it is.
const BUSY = new Set([4, 10, 14]); // deadline exceeded, aborted, unavailable
async function hard<T>(write: () => Promise<T>): Promise<T> {
  for (let n = 1; ; n++) {
    try {
      return await write();
    } catch (e) {
      if (n >= 6 || !BUSY.has(Number((e as { code?: unknown }).code))) throw e;
      await new Promise((r) => setTimeout(r, 150 * n));
    }
  }
}

// A game with a password that is missing from the database, password and all: the
// password check (canEditGame) would let anyone rebuild it. Whether it had one is in
// its newest private copy. Throws when that can't be read: not knowing isn't "it had none".
export async function lostPasswordGame(gameId: string): Promise<boolean> {
  const db = await getFirestoreAdmin();
  const [game, password] = await Promise.all([db.collection("games").doc(gameId).get(), db.collection("passwords").doc(gameId).get()]);
  if (game.exists || password.exists) return false; // the usual check covers it
  return !!(await readNewestPrivate(gameId))?.password;
}

// A database that isn't answering: a restore says so at once. Without this its steps
// wait for the database, and the restore runs whenever it comes back, long after whoever
// asked gave up. The route asks before its own first read (the password check) too.
export const DB_DOWN = "The database isn't answering, so nothing was changed. The table sheet still works; try the restore again when the database is back.";
export const BUCKET_DOWN = "The copies can't be reached right now, so nothing was changed. Try again in a minute.";
export async function databaseAnswers(gameId: string): Promise<boolean> {
  try {
    const db = await getFirestoreAdmin();
    await within(DB_MS, "the database", db.collection("games").doc(gameId).get());
    return true;
  } catch (e) {
    console.log(`restore: ${gameId}: the database isn't answering`, e);
    return false;
  }
}

export async function restoreGame(gameId: string, to: string, by: string): Promise<RestoreResult> {
  if (!storageReady()) return { ok: false, status: 503, error: "This server keeps no copies (no bucket is set)." };
  if (!validMoment(to)) return { ok: false, status: 400, error: "Which moment? Send its name from the list." };
  if (running.has(gameId)) return { ok: false, status: 409, error: "A restore of this game is already running. Wait for it." };
  running.add(gameId);
  const t0 = Date.now();
  let step = "reading the copy";
  try {
    const copy = await readMoment(gameId, to);
    if (!copy) return { ok: false, status: 404, error: "There is no copy of this game from that moment." };
    const db = await getFirestoreAdmin();
    const gameRef = db.collection("games").doc(gameId);
    const id = Date.now();

    step = "asking the database";
    if (!(await databaseAnswers(gameId))) return { ok: false, status: 503, error: DB_DOWN };

    step = "the mark";
    // 1. The mark. If the game isn't there, this is a rebuild and there is nothing to mark.
    // In the game's line of saves (saveLine.ts), so that it doesn't fight a save for the game document.
    const marked = await hard(() => saveLine(gameId)(() => db.runTransaction(async (tx) => {
      const g = await tx.get(gameRef);
      if (!g.exists) return undefined;
      const mark = restoringMark(g.get("state.forkRestore") as Restoring | undefined, { id, to, by });
      tx.update(gameRef, { "state.forkRestore": mark });
      return { ...mark, expires: enc(g.get("deleteAt")) };
    })));
    const kind = marked ? "rewind" : "rebuild";
    // What is written expires no sooner than this: a rebuilt game gets a new game's 30 days (so does one the
    // database has begun to delete), and going back to an older moment of it later keeps them.
    const { until, extend } = expiryFor(marked?.expires, id);

    step = "the copy of the game as it is";
    // 2. The game as it is now, unless a restore cut short already kept it.
    let before = marked?.before;
    if (marked && !before) {
      try {
        before = await copyBefore(gameId, by);
      } catch (e) {
        await dropMark(db, gameId, id);
        console.log(`restore: ${gameId}: no copy of the game as it is`, e);
        return { ok: false, status: 503, error: "The game as it is now couldn't be copied first, so nothing was changed. Try again." };
      }
      const kept = before;
      // From this write on the restore can't be cancelled. A cancel that came first took the mark off, and then this stops.
      const go = await hard(() => db.runTransaction(async (tx) => {
        const now = (await tx.get(gameRef)).get("state.forkRestore") as Restoring | undefined;
        if (!now?.running) return false;
        if (now.id !== id) throw new Error("another restore took over");
        tx.update(gameRef, { "state.forkRestore.before": kept, "state.forkRestore.writing": true });
        return true;
      }));
      if (!go) return { ok: false, status: 409, error: "This restore was cancelled before it changed anything. The game is as it was." };
    }

    step = "the log";
    // 3. The log.
    const log = await writeLog(db, gameRef, copy.actionLog.map((e) => expiresNoSooner(e, until)));

    step = "the timers";
    // 4. The timers.
    const timersRef = db.collection("timers").doc(gameId);
    const timers = copy.timers;
    if (timers) await hard(() => timersRef.set(fromCopy(expiresNoSooner(restoredTimers(timers, id), until))));
    else await hard(() => timersRef.delete());

    // A rebuild's private things, and longer life for those of a game the database has begun to delete.
    const privateThings = extend ? await writePrivateThings(db, gameId, until, !marked) : undefined;

    step = "the game document";
    // A rebuild has no live game to read the number from: above the newest copy's, with room for a phone's taps since.
    let rebuildFrom = 0;
    if (!marked) {
      const newest = (await listMoments(gameId))[0]?.name;
      const last = newest && newest !== to ? await readMoment(gameId, newest).catch(() => undefined) : copy;
      rebuildFrom = Math.max(Number(last?.game.sequenceNum) || 0, Number(copy.game.sequenceNum) || 0) + REBUILD_AHEAD;
    }

    // 5. The game document, last.
    const restored: Restored = { id, to, by, at: Date.now(), kind, ...(before ? { before } : {}) };
    await hard(() => saveLine(gameId)(() => db.runTransaction(async (tx) => {
      const g = await tx.get(gameRef);
      const found = lastWrite(g.get("state") as object | undefined, id, !!marked);
      if (found === "lost") throw new Error("another restore took over");
      if (found === "done") return;
      tx.set(gameRef, fromCopy(expiresNoSooner(restoredGame(copy.game, g.exists ? Number(g.get("sequenceNum")) || 0 : rebuildFrom, restored), until)) as DocumentData);
    })));
    console.log(`restore: ${gameId} ${kind} to ${to} by ${by}: ${log.deleted} deleted, ${log.written} written, ${Date.now() - t0} ms`);
    // The restored game is the newest moment, like any save's.
    void copyGame(gameId);
    return { ok: true, kind, to, before, ...log, tookMs: Date.now() - t0, restored, ...(privateThings === undefined ? {} : { privateThings }) };
  } catch (e) {
    console.log(`restore: ${gameId} to ${to} failed at ${step}`, e);
    if (step === "reading the copy") return { ok: false, status: 503, error: BUCKET_DOWN };
    return { ok: false, status: 500, error: "The restore didn't finish. Run it again: it picks up where it stopped." };
  } finally {
    running.delete(gameId);
  }
}

// Takes the mark off a restore that hasn't touched the log: `id` for only that one.
async function dropMark(db: Firestore, gameId: string, id?: number): Promise<"dropped" | "none" | "writing"> {
  const gameRef = db.collection("games").doc(gameId);
  let asked = false; // a try that landed without its answer leaves nothing for the next one to find
  return hard(() => saveLine(gameId)(() => db.runTransaction(async (tx) => {
    const mark = (await tx.get(gameRef)).get("state.forkRestore") as Restoring | undefined;
    if (!mark?.running || (id !== undefined && mark.id !== id)) return asked ? "dropped" : "none";
    if (!canCancel(mark)) return "writing";
    asked = true;
    tx.update(gameRef, { "state.forkRestore": FieldValue.delete() });
    return "dropped";
  })));
}

// The way out of a restore that stopped before it changed anything, for when it can't be run again
// (the bucket is down). Safe at any time, also while one runs: this and the write that starts the log
// step are both transactions on the mark, so either the restore stops or the cancel is refused.
export async function cancelRestore(gameId: string, by: string): Promise<{ ok: true; cancelled: true } | { ok: false; status: number; error: string }> {
  try {
    const was = await dropMark(await getFirestoreAdmin(), gameId);
    if (was === "none") return { ok: false, status: 409, error: "There is no restore to cancel." };
    if (was === "writing") return { ok: false, status: 409, error: "This restore has already changed part of the log, so it can't be cancelled. Finish it: run it again, to the same moment or another." };
    console.log(`restore: ${gameId} cancelled by ${by}`);
    void copyGame(gameId);
    return { ok: true, cancelled: true };
  } catch (e) {
    console.log(`restore: ${gameId}: cancelling failed`, e);
    return { ok: false, status: 500, error: "The restore wasn't cancelled. Try again." };
  }
}

async function writeLog(db: Firestore, gameRef: DocumentReference, then: SaveCopy["actionLog"]) {
  const col = gameRef.collection("actionLog");
  const live = await col.get();
  const plan = logPlan(new Map(live.docs.map((d) => [d.id, enc(d.data())])), then);
  const ops: ({ del: string } | { id: string; data: Record<string, unknown> })[] = [...plan.del.map((del) => ({ del })), ...plan.set];
  const parts = batches(ops, BATCH);
  for (const part of parts) {
    await hard(() => {
      const b = db.batch();
      for (const op of part) {
        if ("del" in op) b.delete(col.doc(op.del));
        else b.set(col.doc(op.id), fromCopy(op.data) as DocumentData);
      }
      return b.commit();
    });
  }
  return { deleted: plan.del.length, written: plan.set.length, batches: parts.length };
}

// A document that is there (a note written since, one the expiry hasn't reached yet) is left as it is, except
// that it stays as long as the restored game. What is missing comes back only in a rebuild, and only to whom it
// belonged: seats go back where nobody has sat down since, and a seat somebody else has taken doesn't get the
// notes and messages of the player who had it; those of a free seat aren't kept longer either. A game that is still there gets nothing back, for the same reason.
async function writePrivateThings(db: Firestore, gameId: string, until: EncStamp, rebuild: boolean): Promise<boolean> {
  type Doc = Record<string, unknown>;
  const p = rebuild ? await readNewestPrivate(gameId) : undefined;
  const live = await readPrivateThings(gameId);
  const put = (ref: DocumentReference, copied: Doc | null | undefined, more: (now: Doc) => Doc = () => ({})) => db.runTransaction(async (tx) => {
    const d = await tx.get(ref);
    const now = enc(d.data()) as Doc | undefined;
    if (!now && !copied) return undefined;
    const then = { ...expiresNoSooner((now ?? copied)!, until), ...(now ? more(now) : {}) };
    if (!now) tx.set(ref, fromCopy(then) as DocumentData);
    else {
      const change = { ...(then.deleteAt !== now.deleteAt ? { deleteAt: then.deleteAt } : {}), ...more(now) };
      if (Object.keys(change).length) tx.update(ref, fromCopy(change) as DocumentData);
    }
    return then;
  });
  type Seats = Record<string, { keyHash?: string }>;
  const had = (p?.priv?.seats ?? {}) as Seats;
  const priv = await put(db.collection("forkPrivate").doc(gameId), p?.priv, (now) => (p?.priv?.seats ? { seats: { ...had, ...(now.seats as Seats | undefined) } } : {}));
  const has = (priv?.seats ?? {}) as Seats;
  await put(db.collection("passwords").doc(gameId), p?.password);
  for (const [collection, now, then] of [["forkNotes", live.notes, p?.notes], ["forkMessages", live.messages, p?.messages]] as const) {
    for (const docId of new Set([...Object.keys(now), ...Object.keys(then ?? {})])) {
      if (!docId.startsWith(`${gameId}__`)) continue;
      const seats = docId.slice(gameId.length + 2).split("__"); // a note's seat, or the two of a conversation
      if (!seats.every((s) => has[s]?.keyHash)) continue; // a free seat goes to whoever sits down first
      await put(db.collection(collection).doc(docId), seats.every((s) => has[s]!.keyHash === had[s]?.keyHash) ? (then?.[docId] as Doc | undefined) : undefined);
    }
  }
  return !!p;
}

// ---- what the restore screen (and the command) is shown ----

export type RestoreInfo = {
  gameId: string;
  storage: boolean; // this server has a bucket at all
  bucket: boolean; // and it answered just now
  db: boolean; // the database answered just now
  game: { exists: boolean; round?: number; phase?: string; entries?: number; updatedAt?: number; restoring?: Restoring; underway?: boolean; restored?: Restored } | null; // null: the database didn't answer; underway: this server is doing that restore right now
  copies: CopyStatus; // this server's own record of its copying
  behind: boolean; // the game has changed since the newest copy
  moments: Moment[]; // newest first
};

export async function restoreInfo(gameId: string): Promise<RestoreInfo> {
  const game = (async () => {
    const db = await getFirestoreAdmin();
    const ref = db.collection("games").doc(gameId);
    const [g, log] = await within(DB_MS, "the database", Promise.all([ref.get(), ref.collection("actionLog").count().get()]));
    return { g, entries: log.data().count };
  })().catch((e) => { console.log(`restore: ${gameId}: the database didn't answer`, String(e?.message ?? e)); return undefined; });
  const list = storageReady() ? recentMoments(gameId).catch((e) => { console.log(`restore: ${gameId}: the bucket didn't answer`, String(e?.message ?? e)); return undefined; }) : Promise.resolve(undefined);
  const [live, moments] = await Promise.all([game, list]);
  const g = live?.g;
  const state = (g?.get("state") ?? {}) as { round?: number; phase?: string; forkRestore?: Restoring; forkRestored?: Restored };
  return {
    gameId, storage: storageReady(), bucket: !!moments, db: !!g,
    game: g ? { exists: g.exists, ...(g.exists ? { round: state.round, phase: state.phase, entries: live!.entries, updatedAt: g.updateTime?.toMillis(), ...(state.forkRestore?.running ? { restoring: state.forkRestore, underway: running.has(gameId) } : {}), ...(state.forkRestored ? { restored: state.forkRestored } : {}) } : {}) } : null,
    copies: (({ error: _text, ...rest }) => rest)(copyStatus(gameId)), // the storage client's own words stay in the server's log
    behind: !!g?.exists && !!moments && !state.forkRestore?.running && (moments[0]?.name ?? "") < nameOf(g),
    moments: moments ?? [],
  };
}
