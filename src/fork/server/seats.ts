import "server-only";
// Seat keys: which phone holds which seat, so private things (notes, later DMs)
// can be kept to that seat. Server-only, in forkPrivate/<gameId>.seats. A seat
// never limits what anyone can do in the game; it only gates reading private
// things. See docs/ktn/seats-and-notes.md.
import { Timestamp } from "firebase-admin/firestore";
import { getFirestoreAdmin } from "../../util/server";
import { hasKey, hashKey, hashPin, type SeatRecord } from "../notes/keys";
import { keptAs, namesOf, oneName, otherSide, playedAs } from "../notes/sides";
import { noteRef } from "./notes";
import { privateRef, readPrivate } from "./private";
import { claimWithPin, isOwner, solo, type ClaimOpts, type ClaimResult } from "./seatClaim";

const seatsOf = (data: FirebaseFirestore.DocumentData | undefined) => ((data?.seats ?? {}) as Record<string, SeatRecord>);

// Claims a free seat, joins a taken one with its PIN, or (the owner's key only)
// shows a new PIN or signs the joined phones out: seatClaim.ts decides, with
// its wrong-PIN limits keyed `<gameId>:<faction>`. This adds the game's checks
// and keeps the seat in forkPrivate/<gameId>, with the game's deleteAt. The
// Firmament and the Obsidian are one seat (sides.ts), with one set of limits.
export async function claimSeat(gameId: string, faction: string, opts: ClaimOpts): Promise<ClaimResult> {
  const db = await getFirestoreAdmin();
  const gameRef = db.collection("games").doc(gameId);
  const ref = await privateRef(gameId);
  let id = faction; // the name it is stored under, which its PIN is hashed with
  return claimWithPin(`play:${gameId}:${oneName(faction)}`, opts, (pin) => hashPin(gameId, id, pin), (decide) => db.runTransaction<ClaimResult>(async (tx) => {
    const game = await tx.get(gameRef);
    if (!game.exists || !Object.keys(game.get("factions") ?? {}).includes(faction)) return { ok: false, status: 404, error: "There's no such seat in this game." };
    const snap = await tx.get(ref);
    const seats = seatsOf(snap.data());
    id = keptAs(seats, faction);
    const { result, next } = decide(seats[id]);
    if (next) {
      const deleteAt = game.get("deleteAt") as Timestamp | undefined;
      const fields = { seats: { ...seats, [id]: next }, ...(deleteAt ? { deleteAt } : {}) };
      tx.set(ref, fields, { mergeFields: Object.keys(fields) });
    }
    return result;
  }));
}

// The faction whose seat this request's X-Seat-Key opens, if any, and which
// seats have been set up at all (by any phone; nothing else about them). For
// the caller's own seat only: whether it is the owner, and the owner is told
// how many other phones joined. Factions are named as they are in the game now;
// `kept` is the name the seat, its notes and its messages are stored under, and
// `opens` says whether a faction's seat is this one (sides.ts).
export async function seatsForRequest(gameId: string, req: Request): Promise<{ faction?: string; kept?: string; opens: (f: string) => boolean; claimed: string[]; owner?: boolean; others?: number }> {
  const seats = (await readPrivate(gameId)).seats ?? {};
  const key = req.headers.get("x-seat-key");
  const kept = key && key.length <= 64 ? Object.keys(seats).find((f) => hasKey(seats[f]!, key)) : undefined;
  const factions = Object.keys(seats).some(otherSide) ? Object.keys((await (await getFirestoreAdmin()).collection("games").doc(gameId).get()).get("factions") ?? {}) : [];
  const claimed = Object.keys(seats).map((f) => playedAs(seats, factions, f));
  if (!key || !kept) return { opens: () => false, claimed };
  const seat = seats[kept]!, owner = isOwner(seat, key);
  return { faction: playedAs(seats, factions, kept), kept, opens: (f) => keptAs(seats, f) === kept, claimed, owner, ...(owner ? { others: seat.moreKeyHashes?.length ?? 0 } : {}) };
}

// The faction whose seat this request's X-Seat-Key opens, if any.
export async function seatFromRequest(gameId: string, req: Request): Promise<string | undefined> {
  const key = req.headers.get("x-seat-key");
  if (!key || key.length > 64) return;
  return (await seatsForRequest(gameId, req)).faction;
}

// The game's seats, if this request's key still opens the one stored under `kept`; read inside the
// caller's transaction. Whatever a phone writes to a seat (a note, a message) is checked with this next
// to the write: seatsForRequest answers before it, and the owner may give the seat up in between.
export async function stillHolds(tx: FirebaseFirestore.Transaction, gameId: string, kept: string, req: Request): Promise<Record<string, SeatRecord> | undefined> {
  const seats = seatsOf((await tx.get(await privateRef(gameId))).data()), key = req.headers.get("x-seat-key");
  return key && seats[kept] && hasKey(seats[kept], key) ? seats : undefined;
}

export type ReleaseResult = { ok: true } | { ok: false; status: number; error: string };

// A phone gives up its seat. A phone that joined with the PIN drops only its
// own key (it loses nothing, so notes and messages don't stop it). The owner
// frees the whole seat, every joined key too, and is refused while the seat
// has notes or messages. A save landing meanwhile can't be left on a freed seat
// either: this checks for one in its own transaction, and a note or a message is
// written only in a transaction that finds the writer's key on the seat (stillHolds)
// and, for a message, the receiver's seat set up. So whichever comes second sees the
// first. `faction` is the name it is stored under.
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
    const names = namesOf(seats, faction);
    if (msgs.docs.some((d) => { const m = d.data() as { a?: string; b?: string; msgs?: unknown[] }; return (names.includes(m.a!) || names.includes(m.b!)) && !!m.msgs?.length; })) {
      return { ok: false, status: 409, error: "This seat has messages, so it stays yours." };
    }
    delete seats[faction];
    tx.set(ref, { seats }, { mergeFields: ["seats"] });
    return { ok: true };
  });
}
