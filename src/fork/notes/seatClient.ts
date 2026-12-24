"use client";
// The phone's side of seat keys (app/api/fork/seat). A phone keeps its key in
// localStorage `play-seat-key-<gameId>` and sends it as X-Seat-Key. Nothing
// here limits what the phone can do in the game; no key only means no notes.
// A key is the only way back into a seat, so it is dropped only when the
// server has answered that it opens nothing (never on an error or offline).
import { useCallback, useEffect, useRef, useState } from "react";
import { otherSide } from "./sides";
import type { Optional } from "../../util/types/types";

const storeKey = (gameId: string) => `play-seat-key-${gameId}`;
export function getSeatKey(gameId: string): Optional<string> {
  try { return localStorage.getItem(storeKey(gameId)) || undefined; } catch { return undefined; }
}
const setSeatKey = (gameId: string, key?: string) => {
  try { key ? localStorage.setItem(storeKey(gameId), key) : localStorage.removeItem(storeKey(gameId)); } catch { /* private mode: no key survives a reload */ }
};
export const seatHeaders = (gameId: string): Record<string, string> => { const k = getSeatKey(gameId); return k ? { "X-Seat-Key": k } : {}; };
const keyHeader = (key?: string): Record<string, string> => (key ? { "X-Seat-Key": key } : {});
const url = (gameId: string) => `/api/fork/seat/${encodeURIComponent(gameId)}`;

type Claim = { ok: true; key: string; pin?: string } | { ok: false; taken?: boolean; offline?: boolean; error: string };

// Claims a free seat, joins a taken one with its PIN, or (with the owner's key)
// gets a new PIN or signs the other phones out. Returns the key; the hook
// decides where to keep it. A plain
// claim already in flight is shared, so a claim that runs twice (React's dev
// double-run, a double tap) doesn't claim twice and lose the PIN to the second 409.
const claiming = new Map<string, Promise<Claim>>();
type ClaimOpts = { pin?: string; newPin?: boolean; signOutOthers?: boolean; key?: string; newKey?: string };
// A key for a seat this phone is about to claim, as keys.ts makes them (24 random bytes, base64url).
export const makeSeatKey = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replace(/\+/g, "-").replace(/\//g, "_");
function claimSeat(gameId: string, faction: string, opts: ClaimOpts = {}): Promise<Claim> {
  if (opts.pin || opts.newPin || opts.signOutOthers) return postClaim(gameId, faction, opts);
  const id = `${gameId}\n${faction}`;
  // The key is on the phone before the server has it, so a lost answer can't lock the phone out:
  // the next check, or the next claim, finds the seat already opens to it.
  const newKey = getAside(gameId, faction) ?? makeSeatKey();
  if (!claiming.has(id)) setAsideKey(gameId, faction, newKey);
  const p = claiming.get(id) ?? postClaim(gameId, faction, { ...opts, newKey }).finally(() => claiming.delete(id));
  claiming.set(id, p);
  return p;
}
async function postClaim(gameId: string, faction: string, { key, ...opts }: ClaimOpts): Promise<Claim> {
  try {
    const r = await fetch(url(gameId), { method: "POST", headers: { "Content-Type": "application/json", ...keyHeader(key) }, body: JSON.stringify({ faction, ...opts }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || typeof j.key !== "string") return { ok: false, taken: !!j.taken, error: j.error ?? "That didn't work." };
    return { ok: true, key: j.key, pin: j.pin };
  } catch {
    return { ok: false, offline: true, error: "Couldn't reach the server." };
  }
}

// Which seat a key opens (a faction or null) and which seats any phone has set
// up; for the key's own seat, whether it is the owner's key (the phone that set
// it up) and, for the owner, how many other phones joined. undefined when the
// server can't be reached or answers with an error: that is never taken as
// "this key opens nothing".
type Info = { faction: string | null; claimed: string[]; owner?: boolean; others?: number };
async function seatInfo(gameId: string, key?: string): Promise<Info | undefined> {
  try {
    const r = await fetch(url(gameId), { headers: keyHeader(key), cache: "no-store" });
    if (!r.ok) return undefined;
    const j = await r.json();
    return { faction: typeof j.faction === "string" ? j.faction : null, claimed: Array.isArray(j.claimed) ? j.claimed : [], owner: typeof j.owner === "boolean" ? j.owner : undefined, others: typeof j.others === "number" ? j.others : undefined };
  } catch { return undefined; }
}
const ownerOf = (info: Info): Pick<SeatKeyState, "owner" | "others"> => ({ owner: info.owner, others: info.others });

// Gives up a key's seat. A joined phone's key drops only itself; the owner's
// frees the seat, refused (409) while it has notes or messages. Also refused
// when the key is for another seat than `faction`.
async function deleteSeat(gameId: string, faction: string, key: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const r = await fetch(`${url(gameId)}?faction=${encodeURIComponent(faction)}`, { method: "DELETE", headers: keyHeader(key) });
    // 403: the key opens no seat any more, so there's nothing left to give up.
    if (r.ok || r.status === 403) return { ok: true };
    return { ok: false, error: (await r.json().catch(() => ({}))).error ?? "That didn't work." };
  } catch { return { ok: false, error: "Couldn't reach the server." }; }
}

// Switching seats keeps the old seat: its key is set aside on this phone
// (`play-seat-key-<gameId>-<faction>`) and comes back if the phone switches back,
// so a mis-tap never costs the seat, its PIN or another phone's access. The same
// slot holds the key made for a claim whose answer hasn't come (claimSeat).
const asideKey = (gameId: string, faction: string) => `play-seat-key-${gameId}-${faction}`;
const getSlot = (gameId: string, faction: string) => { try { return localStorage.getItem(asideKey(gameId, faction)) || undefined; } catch { return undefined; } };
// The Firmament and the Obsidian are one seat (sides.ts), so a key set aside as one comes back as the other.
const getAside = (gameId: string, faction: string) => { const o = otherSide(faction); return getSlot(gameId, faction) ?? (o && getSlot(gameId, o)); };
const setAsideKey = (gameId: string, faction: string, key?: string) => {
  try { key ? localStorage.setItem(asideKey(gameId, faction), key) : localStorage.removeItem(asideKey(gameId, faction)); } catch { /* private mode */ }
};
// Moves key `k` (checked to open `who`, or nothing) out of the primary slot.
// Does nothing if the slot changed meanwhile, so an overlapping run can't file
// one seat's key under another.
function setAside(gameId: string, who: string | null, k: string) {
  if (getSeatKey(gameId) !== k) return;
  if (who) setAsideKey(gameId, who, k);
  setSeatKey(gameId);
}

export type SeatKeyState = {
  // free: nobody has set this seat up; the phone asks before claiming it (claim).
  status: "none" | "checking" | "free" | "ready" | "taken" | "offline";
  pin?: string; // shown once, right after a seat is claimed
  owner?: boolean; // ready: this phone set the seat up (it alone shows PINs and signs others out)
  others?: number; // ready, owner: how many other phones joined with the PIN
  error?: string;
  busy: boolean;
};

const OFFLINE: SeatKeyState = { status: "offline", busy: false, error: "Couldn't reach the server." };

// Keeps this phone's key in step with its seat. It never claims on its own:
// picking a seat only sets the phone's focus, and a mis-tap must not take
// someone's seat. A key this phone has (or set aside) for the seat is "ready";
// otherwise the seat is "taken" (PIN box) or "free" (claim() asks first).
// Runs while the component that uses it is open.
export function useSeatKey(gameId: string, seat: Optional<string>) {
  const [st, setSt] = useState<SeatKeyState>({ status: "none", busy: false });
  const [tick, setTick] = useState(0);
  // The seat the phone has now: an action that ends after the seat changed
  // must not report on, or store a key as, the new seat.
  const seatNow = useRef(seat);
  useEffect(() => { seatNow.current = seat; }, [seat]);
  useEffect(() => {
    let dead = false;
    const done = (s: SeatKeyState) => { if (!dead) setSt(s); };
    (async () => {
      const k = getSeatKey(gameId);
      if (!seat) {
        if (k) { const info = await seatInfo(gameId, k); if (dead) return; if (info) setAside(gameId, info.faction, k); }
        return done({ status: "none", busy: false });
      }
      done({ status: "checking", busy: true });
      if (k) {
        const info = await seatInfo(gameId, k);
        if (dead) return;
        if (!info) return done(OFFLINE);
        if (info.faction === seat) return done({ status: "ready", busy: false, ...ownerOf(info) });
        setAside(gameId, info.faction, k); // the key is for another seat, or none
      }
      const back = getAside(gameId, seat);
      if (back) { // restoring a set-aside key is not a new claim
        const info = await seatInfo(gameId, back);
        if (dead) return;
        if (!info) return done(OFFLINE); // the set-aside copy stays until a check confirms it
        if (info.faction === seat) {
          const cur = getSeatKey(gameId);
          if (cur && cur !== back) return setTick((t) => t + 1); // another run filled the slot; check again
          setSeatKey(gameId, back);
          setAsideKey(gameId, seat);
          return done({ status: "ready", busy: false, ...ownerOf(info) });
        }
        // It opens nothing: the seat was reset since, or this phone's claim hasn't reached the server
        // (yet). Kept for the next claim, which it may already belong to.
        if (info.faction) setAsideKey(gameId, seat);
        return done({ status: info.claimed.includes(seat) ? "taken" : "free", busy: false });
      }
      const info = await seatInfo(gameId);
      if (dead) return;
      if (!info) return done(OFFLINE);
      done({ status: info.claimed.includes(seat) ? "taken" : "free", busy: false });
    })();
    return () => { dead = true; };
  }, [gameId, seat, tick]);
  const retry = useCallback(() => setTick((t) => t + 1), []);
  // Keeps a key just got for `faction`: in the primary slot if the phone still
  // has that seat and the slot is empty (or already holds it), else set aside
  // for that seat. Never overwrites another seat's key. False if set aside.
  const store = useCallback((faction: string, key: string) => {
    const cur = getSeatKey(gameId);
    if (seatNow.current === faction && (!cur || cur === key)) { setSeatKey(gameId, key); setAsideKey(gameId, faction); return true; }
    setAsideKey(gameId, faction, key);
    return false;
  }, [gameId]);
  // Runs a claim-like action for the seat the panel showed, and reports only
  // while the phone still has that seat. A "ready" answer that doesn't say
  // whose phone this is, or (for the owner) how many others joined, keeps what
  // was known, so a failed re-check doesn't hide "Sign out other phones".
  const act = useCallback(async (run: (faction: string) => Promise<SeatKeyState | undefined>) => {
    const faction = seat;
    if (!faction) return;
    setSt((s) => ({ ...s, busy: true, error: undefined }));
    const next = await run(faction);
    if (next && seatNow.current === faction) setSt((prev) => {
      if (next.status !== "ready") return next;
      const owner = next.owner ?? prev.owner;
      return { ...next, owner, others: owner === false ? undefined : next.others ?? prev.others };
    });
  }, [seat]);
  // Keeps the key, then asks the server whose phone this is now (`known` if it
  // can't be reached: what the action itself implies).
  const kept = useCallback(async (faction: string, key: string, pin: string | undefined, known: Pick<SeatKeyState, "owner" | "others">): Promise<SeatKeyState> => {
    if (!store(faction, key)) setTick((t) => t + 1); // set aside; the check picks it up
    const info = await seatInfo(gameId, key);
    return { status: "ready", pin, busy: false, ...(info?.faction === faction ? ownerOf(info) : known) };
  }, [store, gameId]);
  // Sets the seat up on the server for this phone; the PIN shows once.
  const claim = useCallback(() => act(async (f) => {
    const r = await claimSeat(gameId, f);
    if (r.ok) return kept(f, r.key, r.pin, { owner: true, others: 0 });
    return { status: r.offline ? "offline" : r.taken ? "taken" : "free", busy: false, error: r.taken ? undefined : r.error };
  }), [act, kept, gameId]);
  const join = useCallback((pin: string) => act(async (f) => {
    const r = await claimSeat(gameId, f, { pin });
    if (r.ok) return kept(f, r.key, undefined, { owner: false });
    return { status: r.offline ? "offline" : "taken", busy: false, error: r.error };
  }), [act, kept, gameId]);
  const newPin = useCallback(() => act(async (f) => {
    const k = getSeatKey(gameId);
    if (!k) return { status: "ready", busy: false, error: "This phone has no key for this seat." };
    const r = await claimSeat(gameId, f, { newPin: true, key: k });
    if (r.ok) return kept(f, r.key, r.pin, { owner: true });
    return { status: "ready", busy: false, error: r.error };
  }), [act, kept, gameId]);
  // The owner signs every other phone out of the seat; the new PIN shows once.
  const signOutOthers = useCallback(() => act(async (f) => {
    const k = getSeatKey(gameId);
    if (!k) return { status: "ready", busy: false, error: "This phone has no key for this seat." };
    const r = await claimSeat(gameId, f, { signOutOthers: true, key: k });
    if (r.ok) return kept(f, r.key, r.pin, { owner: true, others: 0 });
    return { status: "ready", busy: false, error: r.error };
  }), [act, kept, gameId]);
  // "Not my seat": gives this phone's key up. For the owner, refused (stays
  // ready, with the server's reason) while the seat has notes or messages.
  // Resolves true when given up.
  const release = useCallback(async () => {
    let given = false; // given up, and the phone still has that seat (so the caller may move on)
    await act(async (f) => {
      const k = getSeatKey(gameId);
      if (!k) return { status: "ready", busy: false, error: "This phone has no key for this seat." };
      const r = await deleteSeat(gameId, f, k);
      if (!r.ok) return { status: "ready", busy: false, error: r.error };
      given = seatNow.current === f;
      if (getSeatKey(gameId) === k) setSeatKey(gameId);
      setAsideKey(gameId, f); // "not my seat": don't bring it back on a switch either
      const o = otherSide(f);
      if (o && getSlot(gameId, o) === k) setAsideKey(gameId, o);
      // Free now, unless this phone had joined and the owner still holds it.
      const info = await seatInfo(gameId);
      return { status: info?.claimed.includes(f) ? "taken" : "free", busy: false };
    });
    return given;
  }, [act, gameId]);
  return { ...st, retry, claim, join, newPin, signOutOthers, release };
}

// Which seats are set up, for the seat picker: "this" for a seat a key on this
// phone opens (its key, or one set aside on it), "other" for a seat set up on
// another phone, nothing for a free seat. Only the server's answer counts:
// undefined while it is unknown or can't be had, so the picker never guesses.
// Asks again whenever `refresh` changes. Reads only; it never moves a key.
export type SeatMap = Record<string, "this" | "other">;
export function useSeatMap(gameId: string, refresh: string, enabled = true): Optional<SeatMap> {
  const [map, setMap] = useState<SeatMap>();
  useEffect(() => {
    if (!enabled) return; // mid-check or mid-action: keep the last answer, ask once it settles
    let dead = false;
    (async () => {
      const info = await seatInfo(gameId, getSeatKey(gameId));
      if (dead) return;
      if (!info) return setMap(undefined);
      const aside = info.claimed.flatMap((f) => { const k = f === info.faction ? undefined : getAside(gameId, f); return k ? [[f, k] as const] : []; });
      const probes = await Promise.all(aside.map(async ([f, k]) => ({ f, info: await seatInfo(gameId, k) })));
      if (dead) return;
      if (probes.some((p) => !p.info)) return setMap(undefined); // a failed probe is unknown, not "another phone"
      const mine = new Set([info.faction, ...probes.filter((p) => p.info?.faction === p.f).map((p) => p.f)]);
      const next: SeatMap = {};
      for (const f of info.claimed) next[f] = mine.has(f) ? "this" : "other";
      setMap(next);
    })();
    return () => { dead = true; };
  }, [gameId, refresh, enabled]);
  return map;
}
