import "server-only";
// Seat keys: which phone holds which seat, so private things (notes, later DMs)
// can be kept to that seat. Server-only, in forkPrivate/<gameId>.seats. A seat
// never limits what anyone can do in the game; it only gates reading private
// things. See docs/ktn/seats-and-notes.md.
import { Timestamp } from "firebase-admin/firestore";
import { getFirestoreAdmin } from "../../util/server";
import { hasKey, hashKey, hashPin, MAX_KEYS_PER_SEAT, newPin, newSeatKey, PinLimiter, type SeatRecord } from "../notes/keys";
import { noteRef } from "./notes";
import { privateRef, readPrivate } from "./private";

// Wrong PINs: 5 per 10 minutes per game+seat+client, so a guesser locks out
// only themselves, and 30 per 10 minutes per game+seat from anyone. The owner's
// new PIN clears both for that seat.
const clientLimiter = new PinLimiter(5);
const seatLimiter = new PinLimiter(30);

export type ClaimResult =
  | { ok: true; key: string; pin?: string; joined?: boolean }
  | { ok: false; status: number; error: string; taken?: boolean };

const seatsOf = (data: FirebaseFirestore.DocumentData | undefined) => ((data?.seats ?? {}) as Record<string, SeatRecord>);

// The phone that set the seat up (its first key, keyHash) owns it; phones that
// joined with the PIN (moreKeyHashes) can read it but not run it.
const isOwner = (seat: SeatRecord, key: string) => seat.keyHash === hashKey(key);
const OWNER_ONLY = "Only the phone that set up this seat can do that.";
const solo = (seat: SeatRecord): SeatRecord => { const s = { ...seat }; delete s.moreKeyHashes; return s; };
// A daily cap of wrong PINs per seat on top of the in-memory limits: those
// allow hundreds a day and a restart forgets them. Kept in the seat record and
// counted in the claim transaction (a retried transaction recounts from what
// it read, so it can't count twice). The owner's new PIN resets it.
const DAILY_MISSES = 50;
const today = () => new Date().toISOString().slice(0, 10);
const missesToday = (seat: SeatRecord) => (seat.misses?.day === today() ? seat.misses.n : 0);
const unmissed = (seat: SeatRecord): SeatRecord => { const s = { ...seat }; delete s.misses; return s; };

// Claims a free seat (returns a key and a PIN), or joins a taken one with its
// PIN (returns another key for the new device; both keep working). A device that
// already holds the seat's key gets "ok" again. Only the owner's key can ask for
// a fresh PIN (newPin) or sign every joined phone out (signOutOthers, which also
// sets a new PIN, so the old one can't bring them back).
export async function claimSeat(gameId: string, faction: string, opts: { pin?: string; key?: string; newPin?: boolean; signOutOthers?: boolean; client?: string }): Promise<ClaimResult> {
  const db = await getFirestoreAdmin();
  const gameRef = db.collection("games").doc(gameId);
  const ref = await privateRef(gameId);
  const limitKey = `${gameId}:${faction}`, clientKey = `${limitKey}:${opts.client ?? "unknown"}`;
  // A try with a PIN is checked against both limits and counted in one step,
  // before the transaction (so neither parallel tries nor a retried
  // transaction get past or double count). It is given back afterwards unless
  // the PIN was wrong.
  let blocked: string | undefined, held: { seat: number; client: number } | undefined;
  if (opts.pin) {
    const wait = (n: number) => `Try again in ${n === 1 ? "1 minute" : `${n} minutes`}, or have the seat's phone show a new PIN.`;
    if (clientLimiter.blocked(clientKey)) blocked = `Too many wrong PINs from here. ${wait(clientLimiter.waitMinutes(clientKey))}`;
    else if (seatLimiter.blocked(limitKey)) blocked = `Too many wrong PINs for this seat. ${wait(seatLimiter.waitMinutes(limitKey))}`;
    else held = { seat: seatLimiter.take(limitKey), client: clientLimiter.take(clientKey) };
  }
  let wrong = false;
  const result = await db.runTransaction<ClaimResult>(async (tx) => {
    wrong = false;
    const game = await tx.get(gameRef);
    if (!game.exists || !Object.keys(game.get("factions") ?? {}).includes(faction)) return { ok: false, status: 404, error: "There's no such seat in this game." };
    const snap = await tx.get(ref);
    const seats = seatsOf(snap.data());
    const cur = seats[faction];
    const deleteAt = game.get("deleteAt") as Timestamp | undefined;
    const save = (next: Record<string, SeatRecord>) => {
      const fields = { seats: next, ...(deleteAt ? { deleteAt } : {}) };
      tx.set(ref, fields, { mergeFields: Object.keys(fields) });
    };
    if (!cur) {
      const key = newSeatKey(), pin = newPin();
      save({ ...seats, [faction]: { keyHash: hashKey(key), pinHash: hashPin(gameId, faction, pin), claimedAt: Date.now() } });
      return { ok: true, key, pin };
    }
    if (opts.key && hasKey(cur, opts.key)) {
      if (!opts.newPin && !opts.signOutOthers) return { ok: true, key: opts.key };
      if (!isOwner(cur, opts.key)) return { ok: false, status: 403, error: OWNER_ONLY };
      const pin = newPin();
      save({ ...seats, [faction]: { ...unmissed(opts.signOutOthers ? solo(cur) : cur), pinHash: hashPin(gameId, faction, pin) } });
      return { ok: true, key: opts.key, pin };
    }
    if (!opts.pin) return { ok: false, status: 409, taken: true, error: "Someone has already taken this seat. Enter its PIN to use it here." };
    if (blocked) return { ok: false, status: 429, error: blocked };
    if (missesToday(cur) >= DAILY_MISSES) return { ok: false, status: 429, error: "This seat has had too many wrong PINs today. The phone that set it up can show a new PIN." };
    if (hashPin(gameId, faction, opts.pin) !== cur.pinHash) {
      wrong = true;
      save({ ...seats, [faction]: { ...cur, misses: { day: today(), n: missesToday(cur) + 1 } } });
      return { ok: false, status: 403, taken: true, error: "That PIN isn't right." };
    }
    const key = newSeatKey();
    const more = [...(cur.moreKeyHashes ?? []), hashKey(key)].slice(-(MAX_KEYS_PER_SEAT - 1));
    save({ ...seats, [faction]: { ...cur, moreKeyHashes: more } });
    return { ok: true, key, joined: true };
  }).finally(() => { if (held && !wrong) { seatLimiter.giveBack(limitKey, held.seat); clientLimiter.giveBack(clientKey, held.client); } });
  if (result.ok && result.joined) { clientLimiter.clear(clientKey); seatLimiter.clear(limitKey); }
  // A new PIN from the seat's owner lifts every lockout on the seat, each
  // client's too: guesses at the old PIN say nothing about the new one, and
  // phones on one Wi-Fi share a client with whoever was guessing.
  if (result.ok && result.pin) { seatLimiter.clear(limitKey); clientLimiter.clearPrefix(`${limitKey}:`); }
  return result;
}

// The faction whose seat this request's X-Seat-Key opens, if any, and which
// seats have been set up at all (by any phone; nothing else about them). For
// the caller's own seat only: whether it is the owner, and the owner is told
// how many other phones joined.
export async function seatsForRequest(gameId: string, req: Request): Promise<{ faction?: string; claimed: string[]; owner?: boolean; others?: number }> {
  const seats = (await readPrivate(gameId)).seats ?? {};
  const key = req.headers.get("x-seat-key");
  const faction = key && key.length <= 64 ? Object.keys(seats).find((f) => hasKey(seats[f]!, key)) : undefined;
  if (!key || !faction) return { faction, claimed: Object.keys(seats) };
  const seat = seats[faction]!, owner = isOwner(seat, key);
  return { faction, claimed: Object.keys(seats), owner, ...(owner ? { others: seat.moreKeyHashes?.length ?? 0 } : {}) };
}

// The faction whose seat this request's X-Seat-Key opens, if any.
export async function seatFromRequest(gameId: string, req: Request): Promise<string | undefined> {
  const key = req.headers.get("x-seat-key");
  if (!key || key.length > 64) return;
  return (await seatsForRequest(gameId, req)).faction;
}

export type ReleaseResult = { ok: true } | { ok: false; status: number; error: string };

// A phone gives up its seat. A phone that joined with the PIN drops only its
// own key (it loses nothing, so notes and messages don't stop it). The owner
// frees the whole seat, every joined key too, and is refused while the seat
// has notes or messages, checked in the same transaction so a save landing
// meanwhile can't be left on a freed seat.
export async function releaseSeat(gameId: string, faction: string, key: string): Promise<ReleaseResult> {
  const ref = await privateRef(gameId);
  const notes = await noteRef(gameId, faction);
  const db = await getFirestoreAdmin();
  const convos = db.collection("forkMessages").where("gameId", "==", gameId);
  return db.runTransaction<ReleaseResult>(async (tx) => {
    const snap = await tx.get(ref);
    const seats = seatsOf(snap.data());
    const cur = seats[faction];
    if (!cur || !hasKey(cur, key)) return { ok: false, status: 403, error: "This phone doesn't hold a seat." };
    if (!isOwner(cur, key)) {
      const h = hashKey(key), more = (cur.moreKeyHashes ?? []).filter((k) => k !== h);
      seats[faction] = more.length ? { ...cur, moreKeyHashes: more } : solo(cur);
      tx.set(ref, { seats }, { mergeFields: ["seats"] });
      return { ok: true };
    }
    const [note, msgs] = await Promise.all([tx.get(notes), tx.get(convos)]);
    const n = note.data() as { text?: string; sketches?: string } | undefined;
    if ((n?.text ?? "").trim() || (n?.sketches && n.sketches !== "[]")) return { ok: false, status: 409, error: "This seat has notes, so it stays yours." };
    if (msgs.docs.some((d) => { const m = d.data() as { a?: string; b?: string; msgs?: unknown[] }; return (m.a === faction || m.b === faction) && !!m.msgs?.length; })) {
      return { ok: false, status: 409, error: "This seat has messages, so it stays yours." };
    }
    delete seats[faction];
    tx.set(ref, { seats }, { mergeFields: ["seats"] });
    return { ok: true };
  });
}
