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

export const pinLimiter = new PinLimiter();

export type ClaimResult =
  | { ok: true; key: string; pin?: string; joined?: boolean }
  | { ok: false; status: number; error: string; taken?: boolean };

const seatsOf = (data: FirebaseFirestore.DocumentData | undefined) => ((data?.seats ?? {}) as Record<string, SeatRecord>);

// Claims a free seat (returns a key and a PIN), or joins a taken one with its
// PIN (returns another key for the new device; both keep working). A device that
// already holds the seat's key gets "ok" again, with a fresh PIN only if it asks.
export async function claimSeat(gameId: string, faction: string, opts: { pin?: string; key?: string; newPin?: boolean }): Promise<ClaimResult> {
  const db = await getFirestoreAdmin();
  const gameRef = db.collection("games").doc(gameId);
  const ref = await privateRef(gameId);
  const limitKey = `${gameId}:${faction}`;
  // Only a wrong PIN counts against the limit; it is recorded after the
  // transaction so a retried transaction can't count it twice.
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
      if (!opts.newPin) return { ok: true, key: opts.key };
      const pin = newPin();
      save({ ...seats, [faction]: { ...cur, pinHash: hashPin(gameId, faction, pin) } });
      return { ok: true, key: opts.key, pin };
    }
    if (!opts.pin) return { ok: false, status: 409, taken: true, error: "Someone has already taken this seat. Enter its PIN to use it here." };
    if (pinLimiter.blocked(limitKey)) return { ok: false, status: 429, error: `Too many wrong PINs. Try again in ${pinLimiter.waitMinutes(limitKey)} minutes, or have the seat's phone show a new PIN.` };
    if (hashPin(gameId, faction, opts.pin) !== cur.pinHash) {
      wrong = true;
      return { ok: false, status: 403, taken: true, error: "That PIN isn't right." };
    }
    const key = newSeatKey();
    const more = [...(cur.moreKeyHashes ?? []), hashKey(key)].slice(-(MAX_KEYS_PER_SEAT - 1));
    save({ ...seats, [faction]: { ...cur, moreKeyHashes: more } });
    return { ok: true, key, joined: true };
  });
  if (wrong) pinLimiter.miss(limitKey);
  // A new PIN from the seat's owner also lifts a lockout someone else's guesses caused.
  else if (result.ok && (result.joined || opts.newPin)) pinLimiter.clear(limitKey);
  return result;
}

// The faction whose seat this request's X-Seat-Key opens, if any, and which
// seats have been set up at all (by any phone; nothing else about them).
export async function seatsForRequest(gameId: string, req: Request): Promise<{ faction?: string; claimed: string[] }> {
  const seats = (await readPrivate(gameId)).seats ?? {};
  const key = req.headers.get("x-seat-key");
  const faction = key && key.length <= 64 ? Object.keys(seats).find((f) => hasKey(seats[f]!, key)) : undefined;
  return { faction, claimed: Object.keys(seats) };
}

// The faction whose seat this request's X-Seat-Key opens, if any.
export async function seatFromRequest(gameId: string, req: Request): Promise<string | undefined> {
  const key = req.headers.get("x-seat-key");
  if (!key || key.length > 64) return;
  return (await seatsForRequest(gameId, req)).faction;
}

export type ReleaseResult = { ok: true } | { ok: false; status: number; error: string };

// A phone gives up its seat. Only its own key goes: when other phones joined
// with the PIN, the seat stays theirs (one of them becomes the first key);
// otherwise the seat is freed. Refused while the seat has notes or messages,
// checked in the same transaction so a save landing meanwhile can't be left
// on a freed seat.
export async function releaseSeat(gameId: string, faction: string, key: string): Promise<ReleaseResult> {
  const ref = await privateRef(gameId);
  const notes = await noteRef(gameId, faction);
  const db = await getFirestoreAdmin();
  const convos = db.collection("forkMessages").where("gameId", "==", gameId);
  return db.runTransaction<ReleaseResult>(async (tx) => {
    const [snap, note, msgs] = await Promise.all([tx.get(ref), tx.get(notes), tx.get(convos)]);
    const seats = seatsOf(snap.data());
    const cur = seats[faction];
    if (!cur || !hasKey(cur, key)) return { ok: false, status: 403, error: "This phone doesn't hold a seat." };
    const n = note.data() as { text?: string; sketches?: string } | undefined;
    if ((n?.text ?? "").trim() || (n?.sketches && n.sketches !== "[]")) return { ok: false, status: 409, error: "This seat has notes, so it stays yours." };
    if (msgs.docs.some((d) => { const m = d.data() as { a?: string; b?: string; msgs?: unknown[] }; return (m.a === faction || m.b === faction) && !!m.msgs?.length; })) {
      return { ok: false, status: 409, error: "This seat has messages, so it stays yours." };
    }
    const h = hashKey(key);
    const [first, ...more] = [cur.keyHash, ...(cur.moreKeyHashes ?? [])].filter((k) => k !== h);
    if (!first) delete seats[faction];
    else seats[faction] = { keyHash: first, pinHash: cur.pinHash, claimedAt: cur.claimedAt, ...(more.length ? { moreKeyHashes: more } : {}) };
    tx.set(ref, { seats }, { mergeFields: ["seats"] });
    return { ok: true };
  });
}
