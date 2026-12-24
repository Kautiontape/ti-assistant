import "server-only";
// A copy of the game after every accepted save, kept in the bucket, outside the
// database: the game document, its whole action log and its timers, as one
// gzipped JSON file named for the moment (savesModel.ts). A new name each time,
// never overwritten, so any earlier moment can be put back (restore.ts).
// afterUpdate.ts asks for a copy once the phone has its answer; a failure here is
// logged and never reaches a save. docs/ktn/recovery.md has the whole design.
//
// A second file holds what a rebuild needs and nobody may read: the seats' key
// and PIN hashes, the notes, the direct messages, the game's password and its
// Discord settings. It goes under its own prefix, which no route reads or lists;
// only restore.ts's rebuild loads it, and only to write it back to the database.
// The newest one of each game stays for good, so the notes and messages in it outlive
// the game, whose own documents the database deletes after 30 days.
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { FieldPath, Timestamp, type DocumentSnapshot } from "firebase-admin/firestore";
import { getFirestoreAdmin } from "../../util/server";
import { sentence, subjectOf } from "../play/logic";
import { pruneList, dec, enc, markDamaged, momentAt, momentName, oneAtATime, sharedFor, stripMarks, validMoment, type CopiedEntry, type Restored } from "./savesModel";
import { getBucket, storageReady } from "./storage";

export const savePath = (gameId: string, name: string) => `saves/${gameId}/${name}.json.gz`;
const privatePath = (gameId: string, name: string) => `saves-private/${gameId}/${name}.json.gz`;

const BUCKET_MS = 20_000; // a bucket that doesn't answer in this long counts as down
const KEEP_DAYS = 14; // copies older than this are deleted, except each game's newest copy and newest private copy (pruneOldCopies)
const DAY = 24 * 60 * 60 * 1000;

export const within = <T,>(ms: number, what: string, p: Promise<T>) =>
  new Promise<T>((yes, no) => {
    const late = setTimeout(() => no(new Error(`${what}: no answer in ${ms} ms`)), ms);
    p.then((v) => { clearTimeout(late); yes(v); }, (e) => { clearTimeout(late); no(e); });
  });

export type SaveCopy = {
  format: "ktn-ti-save"; version: 1; gameId: string; name: string; savedAt: number;
  kind: "save" | "before"; label: string; by?: string;
  game: Record<string, unknown>; timers: Record<string, unknown> | null; actionLog: CopiedEntry[];
};
export type PrivateCopy = {
  format: "ktn-ti-private"; version: 1; gameId: string; name: string; savedAt: number;
  priv: Record<string, unknown> | null; password: Record<string, unknown> | null;
  notes: Record<string, unknown>; messages: Record<string, unknown>;
};
export type Moment = { name: string; at: number; kind: "save" | "before"; round?: number; phase?: string; entries?: number; label: string; by?: string; size: number; restored?: string; restoredTo?: string; damaged?: true };

// What this server knows of its own copying, for the restore screen when the bucket can't be asked.
export type CopyStatus = { lastOkAt?: number; lastName?: string; failingSince?: number; error?: string };
type Mem = { status: Map<string, CopyStatus>; privateHash: Map<string, { hash: string; at: number }>; retry: Map<string, ReturnType<typeof setTimeout>>; prunedAt: number };
const mem: Mem = ((globalThis as { __forkSaves?: Mem }).__forkSaves ??= { status: new Map(), privateHash: new Map(), retry: new Map(), prunedAt: 0 });
export const copyStatus = (gameId: string): CopyStatus => mem.status.get(gameId) ?? {};

const microsOf = (t: Timestamp) => BigInt(t.seconds) * BigInt(1_000_000) + BigInt(Math.floor(t.nanoseconds / 1000));
export const nameOf = (game: DocumentSnapshot) => momentName(microsOf(game.updateTime ?? Timestamp.now()));

// The game, its log and its timers as they were at one instant: a read-only
// transaction reads them all at the same time, so a save landing meanwhile (or a
// restore half done) can't give a copy with a newer log than its game.
async function readGame(gameId: string) {
  const db = await getFirestoreAdmin();
  const gameRef = db.collection("games").doc(gameId);
  return db.runTransaction(async (tx) => {
    const [game, timers] = await tx.getAll(gameRef, db.collection("timers").doc(gameId));
    if (!game?.exists) return undefined;
    const log = await tx.get(gameRef.collection("actionLog"));
    return { game, timers: timers!, log: log.docs };
  }, { readOnly: true });
}

// The last change, in words, for the list of moments ("Sol ended their turn").
function lastChange(game: Record<string, unknown>, log: CopiedEntry[]): string {
  try {
    const newest = log[log.length - 1] as unknown as ActionLogEntry<GameUpdateData> | undefined;
    if (!newest?.data?.action) return "The start of the game";
    const factions = (game.factions ?? {}) as Record<string, { name?: string; shortname?: string }>;
    const name = (id?: string) => (id && factions[id]?.shortname) || id || "";
    const text = sentence(newest, name, (id) => !!factions[id]);
    if (!text) return newest.data.action.toLowerCase().replace(/_/g, " ");
    const who = subjectOf(newest);
    return (who && factions[who] ? `${name(who)} ${text}` : text.charAt(0).toUpperCase() + text.slice(1)).slice(0, 200);
  } catch {
    return "A change";
  }
}

type CopyOpts = { kind?: "save" | "before"; label?: string; by?: string; duringRestore?: boolean };

// Reads the game and writes its copy. Returns the copy's name; undefined when
// there is nothing to copy (no bucket, no game, or a restore is writing it).
async function writeCopy(gameId: string, opts: CopyOpts = {}): Promise<string | undefined> {
  if (!storageReady()) return;
  const snap = await readGame(gameId);
  if (!snap) return;
  const raw = snap.game.data() as Record<string, unknown> & { state?: { forkRestore?: { running?: boolean }; forkRestored?: Partial<Restored>; round?: number; phase?: string } };
  // While a restore writes, the database is part old and part new: no copy of that.
  if (raw.state?.forkRestore?.running && !opts.duringRestore) return;
  const name = nameOf(snap.game);
  const game = enc(stripMarks(raw)) as Record<string, unknown>;
  const actionLog = snap.log
    .map((d) => ({ id: d.id, ...(enc(d.data()) as Record<string, unknown>) }) as CopiedEntry)
    .sort((a, b) => (Number(a.timestampMillis) || 0) - (Number(b.timestampMillis) || 0) || (a.id < b.id ? -1 : 1));
  const kind = opts.kind ?? "save";
  const label = opts.label ?? lastChange(raw, actionLog);
  const body: SaveCopy = { format: "ktn-ti-save", version: 1, gameId, name, savedAt: Date.now(), kind, label, ...(opts.by ? { by: opts.by } : {}), game, timers: (enc(snap.timers.data() ?? null) as Record<string, unknown> | null), actionLog };
  const file = getBucket().file(savePath(gameId, name));
  const last = raw.state?.forkRestored; // the restore this game comes from, for markDamaged
  const meta = { kind, label: label.slice(0, 200), entries: String(actionLog.length), ...(raw.state?.round !== undefined ? { round: String(raw.state.round) } : {}), ...(raw.state?.phase ? { phase: String(raw.state.phase) } : {}), ...(opts.by ? { by: opts.by } : {}), ...(last?.id ? { restored: String(last.id), restoredTo: String(last.to) } : {}) };
  try {
    // ifGenerationMatch 0: only if there is no file of that name yet. The name is the
    // moment, so a second copy of the same moment (a retry) is the same game.
    await within(BUCKET_MS, "the bucket", file.save(gzipSync(JSON.stringify(body)), {
      resumable: false, preconditionOpts: { ifGenerationMatch: 0 },
      metadata: { contentType: "application/gzip", cacheControl: "no-store", metadata: meta },
    }));
  } catch (e) {
    if ((e as { code?: number }).code !== 412) throw e;
  }
  sharedMoments.drop(gameId);
  mem.status.set(gameId, { lastOkAt: Date.now(), lastName: name });
  // If this fails the whole copy counts as failed and is tried again (copyGame); the game's part is then already there.
  await writePrivateCopy(gameId, name);
  return name;
}

// One copy at a time per game; a save that lands during one gets one more after it
// (oneAtATime), so the newest copy is never more than the save in flight behind.
type Flights = Map<string, { again: boolean; next?: Promise<string | undefined>; done: Promise<string | undefined> }>;
const flights: Flights = ((globalThis as { __forkSaveFlights?: Flights }).__forkSaveFlights ??= new Map());
const inTurn = oneAtATime((gameId: string) => writeCopy(gameId), flights);

// After every accepted save. Never throws: a copy that fails is tried again by the
// next save, and once on its own a little later, in case there is no next save.
export async function copyGame(gameId: string): Promise<string | undefined> {
  try {
    const name = await inTurn(gameId);
    clearRetry(gameId);
    void pruneOldCopies();
    return name;
  } catch (e) {
    const s = copyStatus(gameId);
    mem.status.set(gameId, { ...s, failingSince: s.failingSince ?? Date.now(), error: String((e as Error)?.message ?? e).slice(0, 200) });
    console.log(`saves: copy of ${gameId} failed`, e);
    retryLater(gameId);
    return undefined;
  }
}

function clearRetry(gameId: string) {
  const t = mem.retry.get(gameId);
  if (t) clearTimeout(t);
  mem.retry.delete(gameId);
}
function retryLater(gameId: string) {
  if (mem.retry.has(gameId)) return;
  const since = copyStatus(gameId).failingSince ?? Date.now();
  if (Date.now() - since > 15 * 60_000) return; // the next save tries again anyway
  const t = setTimeout(() => { mem.retry.delete(gameId); void copyGame(gameId); }, 20_000);
  t.unref?.();
  mem.retry.set(gameId, t);
}

// A copy made by a restore itself: of the game as it is just before (while the
// restore mark is on, so no save can land), which is what undoing the restore
// puts back. Throws if it can't be written: no restore without it.
export async function copyBefore(gameId: string, by: string): Promise<string> {
  const name = await writeCopy(gameId, { kind: "before", label: `Before the restore by ${by}`, by, duringRestore: true });
  if (!name) throw new Error("the game couldn't be copied");
  return name;
}

// ---- reading copies back ----

export async function listMoments(gameId: string): Promise<Moment[]> {
  const [files] = await within(BUCKET_MS / 2, "the bucket", getBucket().getFiles({ prefix: `saves/${gameId}/` }));
  const out: Moment[] = [];
  for (const f of files) {
    const name = f.name.slice(`saves/${gameId}/`.length).replace(/\.json\.gz$/, "");
    const at = momentAt(name);
    if (at === undefined) continue;
    const m = (f.metadata?.metadata ?? {}) as Record<string, string>;
    const num = (v?: string) => (v !== undefined && Number.isFinite(Number(v)) ? Number(v) : undefined);
    out.push({ name, at, kind: m.kind === "before" ? "before" : "save", round: num(m.round), phase: m.phase, entries: num(m.entries), label: m.label ?? "", ...(m.by ? { by: m.by } : {}), ...(m.restored ? { restored: m.restored, restoredTo: m.restoredTo } : {}), size: Number(f.metadata?.size) || 0 });
  }
  return markDamaged(out.sort((a, b) => (a.name < b.name ? 1 : -1))); // newest first
}

// The same list for everybody who looks within a few seconds: a listing is the game's whole two weeks of names,
// and every open restore screen asks every 10 s. A copy made since drops it (writeCopy). On globalThis: each
// route's bundle has its own copy of this module, and the copies are made in another one's.
const sharedMoments = ((globalThis as { __forkMoments?: ReturnType<typeof sharedFor<Moment[]>> }).__forkMoments ??= sharedFor(5_000, listMoments));
export const recentMoments = (gameId: string) => sharedMoments.get(gameId);

export async function readMoment(gameId: string, name: string): Promise<SaveCopy | undefined> {
  if (!validMoment(name)) return;
  let data: Buffer;
  try {
    [data] = await within(BUCKET_MS, "the bucket", getBucket().file(savePath(gameId, name)).download());
  } catch (e) {
    if ((e as { code?: number }).code === 404) return;
    throw e;
  }
  const body = JSON.parse(gunzipSync(data).toString("utf8")) as SaveCopy;
  if (body.format !== "ktn-ti-save" || body.gameId !== gameId || !body.game || !Array.isArray(body.actionLog)) return;
  return body;
}

export const stamp = (seconds: number, nanoseconds: number) => new Timestamp(seconds, nanoseconds);
export const fromCopy = <T,>(v: T): T => dec(v, stamp) as T;

// ---- the private copy ----

export async function readPrivateThings(gameId: string) {
  const db = await getFirestoreAdmin();
  const mine = (c: string) => db.collection(c).where(FieldPath.documentId(), ">=", `${gameId}__`).where(FieldPath.documentId(), "<", `${gameId}__\uf8ff`).get();
  const [priv, password, notes, messages] = await Promise.all([
    db.collection("forkPrivate").doc(gameId).get(), db.collection("passwords").doc(gameId).get(), mine("forkNotes"), mine("forkMessages"),
  ]);
  const map = (docs: DocumentSnapshot[]) => Object.fromEntries(docs.map((d) => [d.id, enc(d.data())]));
  return { priv: (enc(priv.data() ?? null) as Record<string, unknown> | null), password: (enc(password.data() ?? null) as Record<string, unknown> | null), notes: map(notes.docs), messages: map(messages.docs) };
}

// Written when something a player would miss has changed: a seat, a note, a
// message, the password, where Discord posts go. The Discord bookkeeping changes
// with every save, so by itself it only brings a new copy every five minutes.
async function writePrivateCopy(gameId: string, name: string) {
  const things = await readPrivateThings(gameId);
  if (!things.priv && !things.password && !Object.keys(things.notes).length && !Object.keys(things.messages).length) return;
  const d = (things.priv?.discord ?? {}) as Record<string, unknown>;
  const steady = { ...things, priv: { seats: things.priv?.seats, discord: { on: d.on, events: d.events, webhook: d.webhook, threadId: d.threadId } } };
  const hash = createHash("sha256").update(JSON.stringify(steady)).digest("hex");
  const last = mem.privateHash.get(gameId);
  if (last && last.hash === hash && Date.now() - last.at < 5 * 60_000) return;
  const body: PrivateCopy = { format: "ktn-ti-private", version: 1, gameId, name, savedAt: Date.now(), ...things };
  await within(BUCKET_MS, "the bucket", getBucket().file(privatePath(gameId, name)).save(gzipSync(JSON.stringify(body)), {
    resumable: false, metadata: { contentType: "application/gzip", cacheControl: "no-store" },
  }));
  mem.privateHash.set(gameId, { hash, at: Date.now() });
}

// The newest private copy. For restore.ts's rebuild only: what it returns is
// written to the database and never sent to anyone. `before`: only one from before that moment.
export async function readNewestPrivate(gameId: string, before?: string): Promise<PrivateCopy | undefined> {
  const [files] = await within(BUCKET_MS / 2, "the bucket", getBucket().getFiles({ prefix: `saves-private/${gameId}/` }));
  const newest = files.map((f) => f.name).filter((n) => validMoment(n.slice(`saves-private/${gameId}/`.length).replace(/\.json\.gz$/, "")) && (!before || n < privatePath(gameId, before))).sort().pop();
  if (!newest) return;
  const [data] = await within(BUCKET_MS, "the bucket", getBucket().file(newest).download());
  const body = JSON.parse(gunzipSync(data).toString("utf8")) as PrivateCopy;
  return body.format === "ktn-ti-private" && body.gameId === gameId ? body : undefined;
}

// ---- how old copies go ----

// Twice a day at most, after a copy: copies older than KEEP_DAYS are deleted, of
// every game. Only files whose name is a moment are touched, and only by the
// time in that name. A game's newest copy and newest private copy always stay.
export async function pruneOldCopies(now = Date.now()) {
  if (!storageReady() || now - mem.prunedAt < DAY / 2) return 0;
  mem.prunedAt = now;
  let gone = 0;
  const names: string[] = [];
  try {
    for (const prefix of ["saves/", "saves-private/"]) {
      let query: Record<string, unknown> | null = { prefix, autoPaginate: false, maxResults: 500 };
      while (query) {
        const [files, next] = (await getBucket().getFiles(query)) as unknown as [{ name: string }[], Record<string, unknown> | null];
        for (const f of files) names.push(f.name);
        query = next;
      }
    }
    // Never a game's newest copy, however old (pruneList).
    for (const name of pruneList(names, now, KEEP_DAYS * DAY)) { await getBucket().file(name).delete({ ignoreNotFound: true }); gone++; }
    if (gone) console.log(`saves: deleted ${gone} copies older than ${KEEP_DAYS} days`);
  } catch (e) {
    console.log("saves: pruning failed", e);
  }
  return gone;
}
