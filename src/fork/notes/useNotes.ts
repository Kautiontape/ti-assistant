"use client";
// Loads and saves a seat's notes. Saves on change after a short pause; the
// latest text is also kept in localStorage until the server has it, so a dead
// connection (or a closed sheet) loses nothing, and is retried.
import { useCallback, useEffect, useRef, useState } from "react";
import { emptyNotes, type Notes } from "./model";
import { seatHeaders } from "./seatClient";
import { oneName } from "./sides";

export type SaveState = "loading" | "saved" | "saving" | "unsaved" | "offline" | "refused";

const draftKey = (gameId: string) => `play-notes-draft-${gameId}`;
// One unsaved copy per seat, `{ <seat>: Draft }` (older apps kept one in all, `{ seat, notes }`). The Firmament's
// and the Obsidian's is one (sides.ts).
// base: when the server's copy that this one was made from was saved (null: there was none).
// sent: tags of the copies this phone sent since and got no answer to; the server may have any of them.
type Draft = { notes: Notes; base: number | null; sent?: string[] };
// Tells copies apart without keeping them whole (32-bit FNV-1a, and the length).
const tagOf = (n: Notes) => { const s = JSON.stringify(n); let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return `${s.length}-${h >>> 0}`; };
const readDrafts = (gameId: string): Record<string, Draft> => {
  try {
    const d = JSON.parse(localStorage.getItem(draftKey(gameId)) ?? "null");
    if (!d || typeof d !== "object") return {};
    return typeof d.seat === "string" ? { [oneName(d.seat)]: { notes: d.notes, base: d.base ?? null } } : d;
  } catch { return {}; }
};
const readDraft = (gameId: string, seat: string): Draft | undefined => { const d = readDrafts(gameId)[oneName(seat)]; return d?.notes ? d : undefined; };
const writeDraft = (gameId: string, seat: string, draft?: Draft) => {
  const all = readDrafts(gameId);
  if (draft) all[oneName(seat)] = draft; else delete all[oneName(seat)];
  try { Object.keys(all).length ? localStorage.setItem(draftKey(gameId), JSON.stringify(all)) : localStorage.removeItem(draftKey(gameId)); } catch { /* no storage: the server copy still works */ }
};

const same = (a: Notes, b: Notes) => JSON.stringify(a) === JSON.stringify(b);

export const SAVE_PAUSE_MS = 800;
export const RETRY_MS = 5000;

export function useNotes(gameId: string, seat: string, enabled: boolean) {
  const [notes, setNotesState] = useState<Notes>(emptyNotes());
  const [state, setState] = useState<SaveState>("loading");
  const [error, setError] = useState<string>();
  const [loaded, setLoaded] = useState(false); // the server's copy has been read; editing waits for it
  const [reload, setReload] = useState(0);
  // An unsaved copy on this phone, and notes saved since from another one: the player says which to keep (settle).
  // Found when the notes load, or when a save is refused; nothing can be edited or saved until it is settled.
  const [conflict, setConflict] = useState<{ mine: Notes; saved: Notes; savedAt: number | null }>();
  const base = useRef<number | null>(null); // when the server's copy this phone last read or wrote was saved
  const unanswered = useRef<string[]>([]); // Draft.sent
  const latest = useRef<Notes>(notes);
  const version = useRef(0); // bumps on each edit; a save only clears the draft if nothing changed meanwhile
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const dirty = useRef(false);
  const saving = useRef(false);
  const alive = useRef(true);
  const isLoaded = useRef(false); // `loaded`, for the callbacks
  // This seat's key, as it was when the notes loaded: a save that is still going when the phone
  // switches seats must not go out with the next seat's.
  const headers = useRef<Record<string, string>>({});

  const save = useCallback(async (): Promise<void> => {
    clearTimeout(timer.current);
    // Until the server's copy has been read there is nothing of the player's here to save, only blank notes that would replace it.
    if (!isLoaded.current) return;
    if (saving.current) { timer.current = setTimeout(save, 300); return; }
    saving.current = true;
    const sent = version.current;
    unanswered.current = [...new Set([...unanswered.current, tagOf(latest.current)])].slice(-100);
    writeDraft(gameId, seat, { notes: latest.current, base: base.current, sent: unanswered.current });
    if (alive.current) setState("saving");
    let again = false;
    try {
      const r = await fetch(`/api/fork/notes/${encodeURIComponent(gameId)}?seat=${encodeURIComponent(seat)}&base=${base.current ?? "none"}`, { method: "PUT", headers: { "Content-Type": "application/json", ...headers.current }, body: JSON.stringify(latest.current) });
      const j = await r.json().catch(() => ({}));
      const newer = j.saved as { notes: Notes; savedAt: number | null } | undefined; // refused: saved again since, and this is what is there
      const there = !!newer && same(latest.current, newer.notes); // but it is these very notes, so they are saved
      if (r.ok || there) {
        if (!newer && typeof j.savedAt !== "number") throw new Error("cut short"); // no answer: tried again, and known as this phone's own
        base.current = newer ? newer.savedAt : j.savedAt;
        unanswered.current = [];
        if (there || version.current === sent) { dirty.current = false; writeDraft(gameId, seat); if (alive.current) { setState("saved"); setError(undefined); } }
        else { writeDraft(gameId, seat, { notes: latest.current, base: base.current }); again = true; }
      } else {
        if (newer && unanswered.current.includes(tagOf(newer.notes))) { base.current = newer.savedAt; again = true; } // an earlier save of this phone's own, whose answer was lost
        // The copy on this phone keeps its old base, so a sheet that is closed now asks when it opens again.
        else if (newer) { if (alive.current) { isLoaded.current = false; setLoaded(false); setConflict({ mine: latest.current, saved: newer.notes, savedAt: newer.savedAt }); setState("unsaved"); setError(undefined); } }
        // A 4xx will not get better by retrying: say why and keep the draft.
        else if (r.status >= 400 && r.status < 500) { if (alive.current) { setState("refused"); setError(j.error ?? "These notes couldn't be saved."); } }
        else throw new Error("server");
      }
    } catch {
      // After the sheet closes the draft stays in localStorage and is sent when it opens again.
      if (alive.current) { setState("offline"); timer.current = setTimeout(save, RETRY_MS); }
    }
    saving.current = false;
    if (again) return save();
  }, [gameId, seat]);

  const edit = useCallback((fn: (n: Notes) => Notes) => {
    const next = fn(latest.current);
    latest.current = next;
    version.current++;
    dirty.current = true;
    setNotesState(next);
    setState("unsaved");
    setError(undefined);
    writeDraft(gameId, seat, { notes: next, base: base.current, sent: unanswered.current });
    clearTimeout(timer.current);
    timer.current = setTimeout(save, SAVE_PAUSE_MS);
  }, [gameId, seat, save]);

  // The notes are known: show them, and let the player edit.
  const open = useCallback((n: Notes, unsaved: boolean) => {
    latest.current = n; setNotesState(n); isLoaded.current = true; setLoaded(true); setConflict(undefined);
    if (unsaved) { dirty.current = true; void save(); } else setState("saved");
  }, [gameId, seat, save]);
  const settle = useCallback((keep: "mine" | "saved") => {
    if (!conflict) return;
    base.current = conflict.savedAt;
    if (keep === "saved") { dirty.current = false; writeDraft(gameId, seat); }
    open(conflict[keep], keep === "mine");
  }, [conflict, gameId, seat, open]);

  // Load: the server's copy, or this phone's unsaved draft if it was made from that copy. If the
  // server's has been saved again since, neither may replace the other unasked.
  useEffect(() => {
    if (!enabled) return;
    alive.current = true;
    let dead = false;
    let loadTimer: ReturnType<typeof setTimeout> | undefined;
    (async () => {
      const draft = readDraft(gameId, seat);
      headers.current = seatHeaders(gameId);
      try {
        const r = await fetch(`/api/fork/notes/${encodeURIComponent(gameId)}`, { headers: headers.current, cache: "no-store" });
        if (dead) return;
        if (!r.ok) throw new Error(String(r.status));
        const j = (await r.json()) as { notes: Notes; savedAt: number | null };
        if (dead) return;
        base.current = j.savedAt;
        unanswered.current = draft?.sent ?? [];
        const ours = !draft || draft.base === j.savedAt || same(draft.notes, j.notes) || !!draft.sent?.includes(tagOf(j.notes));
        if (!ours) { setConflict({ mine: draft.notes, saved: j.notes, savedAt: j.savedAt }); setState("unsaved"); }
        else open(draft?.notes ?? j.notes, !!draft);
      } catch {
        if (dead) return;
        // Without the server's copy a first save could overwrite it, so editing waits until it can be read.
        setState("offline");
        loadTimer = setTimeout(() => !dead && setReload((x) => x + 1), RETRY_MS);
      }
    })();
    return () => { dead = true; clearTimeout(loadTimer); };
  }, [gameId, seat, enabled, reload, open]);

  // Back online: try now. On leaving, send what is pending.
  useEffect(() => {
    alive.current = true;
    const online = () => { if (dirty.current) save(); };
    window.addEventListener("online", online);
    return () => {
      window.removeEventListener("online", online);
      alive.current = false;
      clearTimeout(timer.current);
      if (dirty.current && !saving.current) save();
    };
  }, [save]);

  // "Try again": loads what couldn't be loaded, or saves what couldn't be saved.
  const retry = useCallback(() => { if (isLoaded.current) void save(); else setReload((x) => x + 1); }, [save]);

  return { notes, edit, state, error, loaded, retry, conflict, settle };
}
