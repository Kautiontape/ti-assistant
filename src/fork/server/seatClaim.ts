import "server-only";
// Claiming a seat with a key and a PIN: the part /play's seats
// (src/fork/server/seats.ts, forkPrivate/<gameId>.seats) and the Twilight's
// Fall draft's (src/fork/tfdraft/seats.ts, forkDrafts/<id>/private/hands.seats)
// share. Each caller keeps its own transaction, storage, checks and messages,
// and its own PIN salt; this holds the wrong-PIN limits, the daily cap, the
// owner's rights, and what one seat record answers to a claim. See
// docs/ktn/seats-and-notes.md.
import { hasKey, hashKey, MAX_KEYS_PER_SEAT, newPin, newSeatKey, PinLimiter, type SeatRecord } from "../notes/keys";

// Wrong PINs: 5 per 10 minutes per seat and client, so a guesser locks out
// only themselves, and 30 per 10 minutes per seat from anyone. The owner's new
// PIN clears both for that seat. One pair for every caller: their seat scopes
// never collide (`play:<gameId>:<faction>` and `tfdraft:<id>:<player>`).
const clientLimiter = new PinLimiter(5);
const seatLimiter = new PinLimiter(30);

export type ClaimResult =
  | { ok: true; key: string; pin?: string; joined?: boolean; others?: number }
  | { ok: false; status: number; error: string; taken?: boolean };
// newKey: the key the phone made and kept before asking, for a free seat (validNewKey).
export type ClaimOpts = { pin?: string; key?: string; newKey?: string; newPin?: boolean; signOutOthers?: boolean; client?: string };

// Who is guessing, for the per-client wrong-PIN limit. The site is behind
// Cloudflare, so nginx's X-Real-IP is a Cloudflare edge shared by everyone:
// CF-Connecting-IP (the visitor) comes first, then X-Real-IP, then the first
// X-Forwarded-For hop. Anyone reaching the origin directly can fake
// CF-Connecting-IP, but that only gets them to the seat's own limit (30).
export const clientOf = (req: Request) => {
  const first = (h: string) => req.headers.get(h)?.split(",")[0]?.trim();
  return (first("cf-connecting-ip") || first("x-real-ip") || first("x-forwarded-for") || "unknown").slice(0, 64);
};

// The phone that set the seat up (its first key, keyHash) owns it; phones that
// joined with the PIN (moreKeyHashes) can read it but not run it.
export const isOwner = (seat: SeatRecord, key: string) => seat.keyHash === hashKey(key);
export const OWNER_ONLY = "Only the phone that set up this seat can do that.";
export const solo = (seat: SeatRecord): SeatRecord => { const s = { ...seat }; delete s.moreKeyHashes; return s; };
// A daily cap of wrong PINs per seat on top of the in-memory limits: those
// allow hundreds a day and a restart forgets them. Kept in the seat record and
// counted in the claim transaction (a retried transaction recounts from what
// it read, so it can't count twice). The owner's new PIN resets it.
const DAILY_MISSES = 50;
const today = () => new Date().toISOString().slice(0, 10);
const missesToday = (seat: SeatRecord) => (seat.misses?.day === today() ? seat.misses.n : 0);
const unmissed = (seat: SeatRecord): SeatRecord => { const s = { ...seat }; delete s.misses; return s; };

// What a claim does to one seat record: the answer, and the record to write
// (none when nothing changes).
export type SeatDecision = { result: ClaimResult; next?: SeatRecord };

// Claims a free seat (returns a key and a PIN), or joins a taken one with its
// PIN (returns another key for the new device; both keep working). A device that
// already holds the seat's key gets "ok" again. The phone makes the key of a free
// seat and keeps it before it asks (newKey), so when the claim is saved but its
// answer is lost, asking again is recognised instead of refused; a phone that
// sends none gets one made here. Only the owner's key can ask for
// a fresh PIN (newPin; phones that joined stay in) or sign every joined phone
// out (signOutOthers, which also sets a new PIN, so the old one can't bring
// them back). A seat holds at most 8 keys; the oldest joined one drops off.
//
// `scope` names the seat for the limits, `pinHashOf` hashes a PIN with the
// caller's salt, and `transact` runs the caller's transaction: it reads the
// seat, makes its own checks, calls `decide` with the record (undefined when
// free), writes `next` if there is one, and returns the result. A try with a
// PIN is checked against both limits and counted in one step before the
// transaction (so neither parallel tries nor a retried transaction get past or
// double count), and given back afterwards unless the PIN was wrong.
export async function claimWithPin(
  scope: string,
  opts: ClaimOpts,
  pinHashOf: (pin: string) => string,
  transact: (decide: (cur: SeatRecord | undefined) => SeatDecision) => Promise<ClaimResult>,
): Promise<ClaimResult> {
  const clientKey = `${scope}:${opts.client ?? "unknown"}`;
  let blocked: string | undefined, held: { seat: number; client: number } | undefined;
  if (opts.pin) {
    const wait = (n: number) => `Try again in ${n === 1 ? "1 minute" : `${n} minutes`}, or have the seat's phone show a new PIN.`;
    if (clientLimiter.blocked(clientKey)) blocked = `Too many wrong PINs from here. ${wait(clientLimiter.waitMinutes(clientKey))}`;
    else if (seatLimiter.blocked(scope)) blocked = `Too many wrong PINs for this seat. ${wait(seatLimiter.waitMinutes(scope))}`;
    else held = { seat: seatLimiter.take(scope), client: clientLimiter.take(clientKey) };
  }
  // Whether the latest decision was a wrong PIN (a retried transaction decides
  // again). The try keeps its count only if it was, and the answer is that
  // wrong-PIN 403, not a check of the caller's that came first on a retry.
  let lastWrong = false;
  const decide = (cur: SeatRecord | undefined): SeatDecision => {
    const d = decideSeat(cur, opts, blocked, pinHashOf);
    lastWrong = !!d.wrong;
    return d;
  };
  let result: ClaimResult | undefined;
  try {
    result = await transact(decide);
  } finally {
    const wrong = lastWrong && (!result || (!result.ok && result.status === 403 && !!result.taken));
    if (held && !wrong) { seatLimiter.giveBack(scope, held.seat); clientLimiter.giveBack(clientKey, held.client); }
  }
  if (result.ok && result.joined) { clientLimiter.clear(clientKey); seatLimiter.clear(scope); }
  // A new PIN from the seat's owner lifts every lockout on the seat, each
  // client's too: guesses at the old PIN say nothing about the new one, and
  // phones on one Wi-Fi share a client with whoever was guessing.
  if (result.ok && result.pin) { seatLimiter.clear(scope); clientLimiter.clearPrefix(`${scope}:`); }
  return result;
}

function decideSeat(cur: SeatRecord | undefined, opts: ClaimOpts, blocked: string | undefined, pinHashOf: (pin: string) => string): SeatDecision & { wrong?: boolean } {
  if (!cur) {
    const key = opts.newKey ?? newSeatKey(), pin = newPin();
    return { result: { ok: true, key, pin }, next: { keyHash: hashKey(key), pinHash: pinHashOf(pin), claimedAt: Date.now() } };
  }
  if (!opts.newPin && !opts.signOutOthers && opts.newKey && hasKey(cur, opts.newKey)) return { result: { ok: true, key: opts.newKey } };
  if (opts.key && hasKey(cur, opts.key)) {
    if (!opts.newPin && !opts.signOutOthers) return { result: { ok: true, key: opts.key } };
    if (!isOwner(cur, opts.key)) return { result: { ok: false, status: 403, error: OWNER_ONLY } };
    const pin = newPin();
    const next = { ...unmissed(opts.signOutOthers ? solo(cur) : cur), pinHash: pinHashOf(pin) };
    return { result: { ok: true, key: opts.key, pin, others: next.moreKeyHashes?.length ?? 0 }, next };
  }
  if (!opts.pin) return { result: { ok: false, status: 409, taken: true, error: "Someone has already taken this seat. Enter its PIN to use it here." } };
  if (blocked) return { result: { ok: false, status: 429, error: blocked } };
  if (missesToday(cur) >= DAILY_MISSES) return { result: { ok: false, status: 429, error: "This seat has had too many wrong PINs today. The phone that set it up can show a new PIN." } };
  if (pinHashOf(opts.pin) !== cur.pinHash) {
    return { wrong: true, result: { ok: false, status: 403, taken: true, error: "That PIN isn't right." }, next: { ...cur, misses: { day: today(), n: missesToday(cur) + 1 } } };
  }
  const key = newSeatKey();
  const more = [...(cur.moreKeyHashes ?? []), hashKey(key)].slice(-(MAX_KEYS_PER_SEAT - 1));
  return { result: { ok: true, key, joined: true }, next: { ...cur, moreKeyHashes: more } };
}
