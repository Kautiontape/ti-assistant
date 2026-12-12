import "server-only";
// Seat keys for the Twilight's Fall draft, as /play's (src/fork/server/seats.ts):
// a phone that claims a seat gets a key (and a PIN another phone can join
// with). A key never limits who may act; it only lets a phone read that
// seat's hand and make its hidden picks (secret and home picks act on cards
// only that seat may see), and be recorded as `by` when it picks for someone
// else. Stored in forkDrafts/{id}/private/hands.seats,
// which no browser can read.
import { getFirestoreAdmin } from "../../util/server";
import { hasKey, hashKey, hashPin, MAX_KEYS_PER_SEAT, newPin, newSeatKey, PinLimiter, type SeatRecord } from "../notes/keys";
import { isTfDraft, type TfSecret } from "./draft";

const draftPinLimiter = new PinLimiter();

export type DraftClaimResult =
  | { ok: true; key: string; pin?: string; joined?: boolean }
  | { ok: false; status: number; error: string; taken?: boolean };

// The PIN's salt differs from a game's, so a draft seat and a game seat never share a hash.
const pinHash = (id: string, player: number, pin: string) => hashPin(`tfdraft:${id}`, String(player), pin);

// Whether this key opens this player's seat.
export const seatOpens = (secret: TfSecret, key: string | undefined, player: number) => {
  const seat = Number.isInteger(player) ? secret.seats?.[String(player)] : undefined;
  return !!(key && key.length <= 64 && seat && hasKey(seat, key));
};

// Claims a free seat (a key and a PIN), or joins a taken one with its PIN
// (another key; both keep working). A phone already holding the seat's key gets
// "ok" again, with a fresh PIN only if it asks.
export async function claimDraftSeat(id: string, player: unknown, opts: { key?: string; pin?: string; newPin?: boolean }): Promise<DraftClaimResult> {
  if (typeof player !== "number" || !Number.isInteger(player)) return { ok: false, status: 400, error: "No such player." };
  const db = await getFirestoreAdmin();
  const ref = db.collection("forkDrafts").doc(id);
  const hands = ref.collection("private").doc("hands");
  const limitKey = `tfdraft:${id}:${player}`;
  const key = opts.key && opts.key.length <= 64 ? opts.key : undefined;
  // Only a wrong PIN counts, recorded after the transaction so a retry can't count it twice.
  let wrong = false;
  const result = await db.runTransaction<DraftClaimResult>(async (tx) => {
    wrong = false;
    const [snap, handsSnap] = await Promise.all([tx.get(ref), tx.get(hands)]);
    if (!snap.exists || !isTfDraft(snap.data() as { format?: string })) return { ok: false, status: 404, error: "No Twilight's Fall draft with that code." };
    const players = (snap.get("players") ?? []) as string[];
    if (player < 0 || player >= players.length) return { ok: false, status: 404, error: "There's no such seat in this draft." };
    // Once the game exists only the seats' key hashes are left (startTfGame); nothing more to claim.
    if (!handsSnap.exists || snap.get("gameId")) return { ok: false, status: 409, error: "The game has been created; there are no hidden cards left." };
    const seats = ((handsSnap.get("seats") ?? {}) as Record<string, SeatRecord>);
    const cur = seats[String(player)];
    const save = (next: Record<string, SeatRecord>) => tx.set(hands, { seats: next }, { mergeFields: ["seats"] });
    if (!cur) {
      const k = newSeatKey(), pin = newPin();
      save({ ...seats, [String(player)]: { keyHash: hashKey(k), pinHash: pinHash(id, player, pin), claimedAt: Date.now() } });
      return { ok: true, key: k, pin };
    }
    if (key && hasKey(cur, key)) {
      if (!opts.newPin) return { ok: true, key };
      const pin = newPin();
      save({ ...seats, [String(player)]: { ...cur, pinHash: pinHash(id, player, pin) } });
      return { ok: true, key, pin };
    }
    if (!opts.pin) return { ok: false, status: 409, taken: true, error: "Someone has already taken this seat. Enter its PIN to use it here." };
    if (draftPinLimiter.blocked(limitKey)) return { ok: false, status: 429, error: `Too many wrong PINs. Try again in ${draftPinLimiter.waitMinutes(limitKey)} minutes, or have the seat's phone show a new PIN.` };
    if (pinHash(id, player, opts.pin) !== cur.pinHash) {
      wrong = true;
      return { ok: false, status: 403, taken: true, error: "That PIN isn't right." };
    }
    const k = newSeatKey();
    const more = [...(cur.moreKeyHashes ?? []), hashKey(k)].slice(-(MAX_KEYS_PER_SEAT - 1));
    save({ ...seats, [String(player)]: { ...cur, moreKeyHashes: more } });
    return { ok: true, key: k, joined: true };
  });
  if (wrong) draftPinLimiter.miss(limitKey);
  // A new PIN from the seat's own phone also lifts a lockout someone else's guesses caused.
  else if (result.ok && (result.joined || opts.newPin)) draftPinLimiter.clear(limitKey);
  return result;
}
