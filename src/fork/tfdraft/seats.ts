import "server-only";
// Seat keys for the Twilight's Fall draft, as /play's (src/fork/server/seats.ts):
// a phone that claims a seat gets a key (and a PIN another phone can join
// with). A key never limits who may act; it only lets a phone read that
// seat's hand and make its hidden picks (secret and home picks act on cards
// only that seat may see), and be recorded as `by` when it picks for someone
// else. Stored in forkDrafts/{id}/private/hands.seats,
// which no browser can read.
import { getFirestoreAdmin } from "../../util/server";
import { hasKey, hashPin, type SeatRecord } from "../notes/keys";
import { claimWithPin, type ClaimOpts, type ClaimResult } from "../server/seatClaim";
import { isTfDraft, type TfSecret } from "./draft";

export type DraftClaimResult = ClaimResult;

// The PIN's salt differs from a game's, so a draft seat and a game seat never share a hash.
const pinHash = (id: string, player: number, pin: string) => hashPin(`tfdraft:${id}`, String(player), pin);

// Whether this key opens this player's seat.
export const seatOpens = (secret: TfSecret, key: string | undefined, player: number) => {
  const seat = Number.isInteger(player) ? secret.seats?.[String(player)] : undefined;
  return !!(key && key.length <= 64 && seat && hasKey(seat, key));
};

// Claims a free seat (a key and a PIN), or joins a taken one with its PIN
// (another key; both keep working), exactly as /play's seats do
// (src/fork/server/seatClaim.ts): the same wrong-PIN limits, keyed
// `tfdraft:<id>:<player>`, the same daily cap, kept in the seat record, and
// the same owner: only the phone that claimed the seat first may show a new
// PIN or sign the joined phones out. A phone already holding the seat's key
// gets "ok" again.
export async function claimDraftSeat(id: string, player: unknown, opts: ClaimOpts): Promise<DraftClaimResult> {
  if (typeof player !== "number" || !Number.isInteger(player)) return { ok: false, status: 400, error: "No such player." };
  const db = await getFirestoreAdmin();
  const ref = db.collection("forkDrafts").doc(id);
  const hands = ref.collection("private").doc("hands");
  const key = opts.key && opts.key.length <= 64 ? opts.key : undefined;
  return claimWithPin(`tfdraft:${id}:${player}`, { ...opts, key }, (pin) => pinHash(id, player, pin), (decide) => db.runTransaction<DraftClaimResult>(async (tx) => {
    const [snap, handsSnap] = await Promise.all([tx.get(ref), tx.get(hands)]);
    if (!snap.exists || !isTfDraft(snap.data() as { format?: string })) return { ok: false, status: 404, error: "No Twilight's Fall draft with that code." };
    const players = (snap.get("players") ?? []) as string[];
    if (player < 0 || player >= players.length) return { ok: false, status: 404, error: "There's no such seat in this draft." };
    // Once the game exists only the seats' key hashes are left (startTfGame); nothing more to claim.
    if (!handsSnap.exists || snap.get("gameId")) return { ok: false, status: 409, error: "The game has been created; there are no hidden cards left." };
    const seats = ((handsSnap.get("seats") ?? {}) as Record<string, SeatRecord>);
    const { result, next } = decide(seats[String(player)]);
    if (next) tx.set(hands, { seats: { ...seats, [String(player)]: next } }, { mergeFields: ["seats"] });
    return result;
  }));
}
