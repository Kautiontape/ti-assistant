// Seat keys and PINs, and the wrong-PIN limiter: the server's half of
// model.ts. Kept apart because it needs node:crypto, which can't go in the
// phone's bundle. No server-only imports, so node tests can load it.
import { createHash, randomBytes, randomInt } from "node:crypto";

// ---- Seat keys ----
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const newSeatKey = () => randomBytes(24).toString("base64url");
export const newPin = () => String(randomInt(0, 1_000_000)).padStart(6, "0");
// The PIN is short, so it is salted with its seat: equal PINs in two seats hash differently.
export const hashPin = (gameId: string, faction: string, pin: string) => sha256(`pin:${gameId}:${faction}:${pin}`);
export const hashKey = (key: string) => sha256(`key:${key}`);

// misses: wrong PINs today (UTC day), kept with the seat so a restart doesn't reset them.
export type SeatRecord = { keyHash: string; pinHash: string; claimedAt: number; moreKeyHashes?: string[]; misses?: { day: string; n: number } };
export const MAX_KEYS_PER_SEAT = 8;

export const hasKey = (seat: SeatRecord, key: string) => {
  const h = hashKey(key);
  return seat.keyHash === h || !!seat.moreKeyHashes?.includes(h);
};

// Wrong PINs per key in a window (default 5 per 10 minutes), kept in memory (a
// restart forgets them). seats.ts keeps one per game+seat+client and one per
// game+seat.
export class PinLimiter {
  private misses = new Map<string, number[]>();
  private max: number;
  private windowMs: number;
  constructor(max = 5, windowMs = 10 * 60 * 1000) { this.max = max; this.windowMs = windowMs; }
  private recent(k: string, now: number) {
    const r = (this.misses.get(k) ?? []).filter((t) => now - t < this.windowMs);
    if (r.length) this.misses.set(k, r); else this.misses.delete(k);
    return r;
  }
  blocked(k: string, now = Date.now()) { return this.recent(k, now).length >= this.max; }
  // Minutes (rounded up) until another try.
  waitMinutes(k: string, now = Date.now()) {
    const r = this.recent(k, now);
    return r.length < this.max ? 0 : Math.ceil(((r[0] ?? 0) + this.windowMs - now) / 60000);
  }
  miss(k: string, now = Date.now()) { this.misses.set(k, [...this.recent(k, now), now]); }
  // Counts a try up front (check and count in one step, so tries running at
  // once can't all pass the check); giveBack undoes it if it wasn't a miss.
  take(k: string, now = Date.now()) { this.miss(k, now); return now; }
  giveBack(k: string, t: number) {
    const r = this.misses.get(k) ?? [], i = r.indexOf(t);
    if (i >= 0) r.splice(i, 1);
    if (!r.length) this.misses.delete(k);
  }
  clear(k: string) { this.misses.delete(k); }
  clearPrefix(prefix: string) { for (const k of [...this.misses.keys()]) if (k.startsWith(prefix)) this.misses.delete(k); }
}

