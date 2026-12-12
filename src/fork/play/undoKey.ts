import { useEffect, useRef } from "react";

// Ctrl+Z (Cmd+Z on a Mac) undoes the newest action on /play, as upstream's
// UndoButton does. Typing fields keep the browser's own text undo.

type KeyLike = { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean; repeat: boolean };
type TargetLike = { tagName?: string; isContentEditable?: boolean } | null | undefined;

const TYPING = new Set(["INPUT", "TEXTAREA", "SELECT"]);

function typing(t: TargetLike) {
  return !!t && (!!t.isContentEditable || TYPING.has((t.tagName ?? "").toUpperCase()));
}

export function isUndoKey(e: KeyLike, target: TargetLike) {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.repeat) return false;
  // On a non-Latin layout (Cyrillic, Greek...) key is that layout's letter, so
  // fall back to the physical Z key; a Latin key always wins (German QWERTZ's z
  // sits on KeyY, and its KeyZ is y).
  const latin = /^[a-z]$/i.test(e.key);
  if (latin ? e.key.toLowerCase() !== "z" : e.code !== "KeyZ") return false;
  return !typing(target);
}

export function useUndoKey(onUndo: () => void, enabled: boolean) {
  const latest = useRef(onUndo);
  latest.current = onUndo;
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (!isUndoKey(e, e.target as HTMLElement | null)) return;
      if (typing(document.activeElement as HTMLElement | null)) return;
      e.preventDefault();
      latest.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}
