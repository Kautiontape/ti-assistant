"use client";
// A Twilight's Fall draft from Firestore, live; the one way to change it (the
// draft API); a player's own cards, which only the API hands out; and the seat
// keys that let this phone see them.
import { doc, onSnapshot } from "firebase/firestore";
import { useCallback, useEffect, useState } from "react";
import DBConnection from "../../data/DBConnection";
import { Optional } from "../../util/types/types";
import { makeSeatKey } from "../notes/seatClient";
import { fromStored, isTfDraft, type StoredTfDraft, type TfDraft } from "./draft";

export function useTfDraft(id: string) {
  const [state, setState] = useState<{ draft?: TfDraft; missing?: boolean; error?: boolean; milty?: boolean }>({});
  // A refused read (rules not deployed) is an error, not a missing draft.
  useEffect(() => onSnapshot(doc(DBConnection.get(), "forkDrafts", id),
    (snap) => {
      if (!snap.exists()) return setState({ missing: true });
      const data = snap.data() as StoredTfDraft;
      setState(isTfDraft(data) ? { draft: fromStored(data) } : { milty: true });
    },
    () => setState({ error: true })), [id]);
  return state;
}

// ---------- Seat keys ----------
// As on /play (src/fork/notes/seatClient.ts): claiming a seat gives this phone
// a key (sent as X-Seat-Key), and a PIN another phone joins the seat with. A
// key is needed to see a player's cards and make their secret and home picks;
// picks everyone can see stay open to anyone. A phone may hold several keys
// (its own seat, and seats it picks for), in localStorage
// `tfdraft-key-<id>-<player>`.
const keyName = (id: string, player: number) => `tfdraft-key-${id}-${player}`;
const keysInMemory = new Map<string, string>(); // private mode: kept until a reload
const keyListeners = new Set<() => void>();
export function getDraftKey(id: string, player: number): Optional<string> {
  try { return localStorage.getItem(keyName(id, player)) || keysInMemory.get(keyName(id, player)); } catch { return keysInMemory.get(keyName(id, player)); }
}
function setDraftKey(id: string, player: number, key: string) {
  keysInMemory.set(keyName(id, player), key);
  try { localStorage.setItem(keyName(id, player), key); } catch { /* private mode */ }
  keyListeners.forEach((f) => f());
}
// The key this phone made for a seat it is claiming, kept (`tfdraft-newkey-<id>-<player>`)
// until the server says the seat is this phone's: if the answer to a claim is lost, the
// next one is recognised by it. It opens nothing until then, so it isn't "this phone's key" yet.
const newKeyName = (id: string, player: number) => `tfdraft-newkey-${id}-${player}`;
function newKeyFor(id: string, player: number) {
  const name = newKeyName(id, player);
  let key = keysInMemory.get(name);
  try { key ??= localStorage.getItem(name) || undefined; } catch { /* private mode */ }
  key ??= makeSeatKey();
  keysInMemory.set(name, key);
  try { localStorage.setItem(name, key); } catch { /* private mode */ }
  return key;
}
function dropNewKey(id: string, player: number) {
  keysInMemory.delete(newKeyName(id, player));
  try { localStorage.removeItem(newKeyName(id, player)); } catch { /* private mode */ }
}
export const seatHeaders = (id: string, player: Optional<number>): Record<string, string> => {
  const k = player === undefined ? undefined : getDraftKey(id, player);
  return k ? { "X-Seat-Key": k } : {};
};

// others: with a new PIN from the seat's owner, how many other phones are on the seat.
export type SeatClaim = { ok: true; pin?: string; others?: number } | { ok: false; taken?: boolean; offline?: boolean; error: string };
type ClaimOpts = { pin?: string; newPin?: boolean; signOutOthers?: boolean; newKey?: string };

// Claims a free seat (a key and a PIN to show once), joins a taken one with its
// PIN, or, from the phone that claimed the seat first (its owner), makes a new
// PIN (newPin; phones that joined stay in) or signs the other phones out with
// a new PIN (signOutOthers). Stores the key it gets. A plain claim already in flight is shared, so a double-run effect
// doesn't claim twice and lose the PIN to the second answer.
const claiming = new Map<string, Promise<SeatClaim>>();
export function claimDraftSeat(id: string, player: number, opts: ClaimOpts = {}): Promise<SeatClaim> {
  if (opts.pin || opts.newPin || opts.signOutOthers) return postClaim(id, player, opts);
  const k = `${id}\n${player}`;
  const p = claiming.get(k) ?? postClaim(id, player, { ...opts, newKey: newKeyFor(id, player) }).finally(() => claiming.delete(k));
  claiming.set(k, p);
  return p;
}
async function postClaim(id: string, player: number, opts: ClaimOpts): Promise<SeatClaim> {
  try {
    const r = await fetch(`/api/fork/tfdraft/${id}`, { method: "POST", headers: { "Content-Type": "application/json", ...seatHeaders(id, player) }, body: JSON.stringify({ action: "claim", player, ...opts }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || typeof j.key !== "string") return { ok: false, taken: !!j.taken, error: j.error ?? "That didn't work. Try again." };
    setDraftKey(id, player, j.key);
    dropNewKey(id, player);
    return { ok: true, pin: j.pin, ...(typeof j.others === "number" ? { others: j.others } : {}) };
  } catch {
    return { ok: false, offline: true, error: "Couldn't reach the server." };
  }
}

// Runs `f` whenever this phone gets a key.
function useKeyChanges(f: () => void) {
  useEffect(() => { keyListeners.add(f); return () => { keyListeners.delete(f); }; }, [f]);
}

// Whether this phone holds a player's key; re-renders when it gets one.
export function useDraftKeys(id: string) {
  const [, setTick] = useState(0);
  useKeyChanges(useCallback(() => setTick((t) => t + 1), []));
  return (player: Optional<number>) => player !== undefined && !!getDraftKey(id, player);
}

export type Toast = { id: number; text: string; error?: boolean };
// The two refusals a phone answers rather than shows: it needs the seat's key
// (ask for the PIN), or the player has already picked (ask to replace it).
export type Refused = { refused: true; error: string; needKey?: boolean; staged?: boolean };

export function useTfApi(id: string) {
  const [pending, setPending] = useState(false);
  const [toast, setToast] = useState<Optional<Toast>>();
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(undefined), 5000);
    return () => clearTimeout(t);
  }, [toast?.id]);
  const say = (text: string, error?: boolean) => setToast({ id: Date.now(), text, error });
  // `seat`: the player whose key goes with it (secret and home picks).
  async function act(body: Record<string, unknown>, done?: string, seat?: number): Promise<Optional<Record<string, unknown> | Refused>> {
    if (pending) return;
    setPending(true);
    try {
      const res = await fetch(`/api/fork/tfdraft/${id}`, { method: "POST", headers: { "Content-Type": "application/json", ...seatHeaders(id, seat) }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok && (json.needKey || json.staged)) return { refused: true, error: String(json.error ?? ""), needKey: !!json.needKey, staged: !!json.staged };
      if (!res.ok) { say(json.error ?? "Not saved. Check the connection and try again.", true); return; }
      if (done) say(done);
      return json;
    } catch {
      say("Not saved. Check the connection and try again.", true);
    } finally {
      setPending(false);
    }
  }
  return { act, pending, toast, say };
}

export type Hand = { choose: string[]; kept: string[]; staged: string | null; step: string | null; log: number };
// What the server says about a player's cards: the hand, that this phone needs
// their key, that the game has been created (410: the server keeps no cards
// then; they're all public), or that they couldn't be read (with a way to try again).
export type HandState = Hand | { needKey: true } | { gone: true } | { error: true; retry: () => void };

// One player's cards, fetched with their key again whenever the draft moves on
// or this phone gets a key. A hand is only ever shown for the player it's for.
// A refresh that fails keeps a hand already shown for that player; with none, it's an error.
export function useHand(id: string, player: Optional<number>, version: number): Optional<HandState> {
  const [got, setGot] = useState<{ player: number; h: Hand | { needKey: true } | { gone: true } | { error: true } }>();
  const [keys, setKeys] = useState(0);
  const [tries, setTries] = useState(0);
  const retry = useCallback(() => setTries((t) => t + 1), []);
  useKeyChanges(useCallback(() => setKeys((t) => t + 1), []));
  useEffect(() => {
    if (player === undefined) return;
    let live = true;
    fetch(`/api/fork/tfdraft/${id}?player=${player}`, { headers: seatHeaders(id, player) })
      .then(async (r) => (r.ok ? r.json() : r.status === 410 ? { gone: true } : r.status === 403 && (await r.json().catch(() => ({}))).needKey ? { needKey: true } : Promise.reject(new Error(String(r.status)))))
      .then((h) => { if (live) setGot({ player, h }); })
      .catch(() => { if (live) setGot((g) => (g?.player === player && "choose" in g.h ? g : { player, h: { error: true } })); });
    return () => { live = false; };
  }, [id, player, version, keys, tries]);
  if (player === undefined || got?.player !== player) return undefined;
  return "error" in got.h ? { error: true, retry } : got.h;
}

// Which player this phone belongs to, remembered per draft.
export function useMe(id: string) {
  const key = `tfdraft-me-${id}`;
  const [me, setMeState] = useState<Optional<number>>();
  const [loaded, setLoaded] = useState(false);
  useEffect(() => { try { const v = localStorage.getItem(key); setMeState(v === null ? undefined : Number(v)); } catch {} setLoaded(true); }, [key]);
  const setMe = (v: Optional<number>) => { setMeState(v); try { v === undefined ? localStorage.removeItem(key) : localStorage.setItem(key, String(v)); } catch {} };
  return [me, setMe, loaded] as const;
}
