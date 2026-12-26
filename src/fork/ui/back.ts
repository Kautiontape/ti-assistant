"use client";
// Back closes the open window (kit.tsx's Sheet and pinned popout) and stays on the page; with none open it leaves, as
// on any page. Each open window is one step in the browser's history, at the same address, marked with how many are
// open there. Back takes a step off, and the newest window closes; a window closed any other way takes its own step off.
//
// The steps copy Next's own history state, as its docs' window.history.pushState does, so its router takes them for the
// page it is already on: nothing is fetched and nothing is built anew.
import { useEffect, useRef } from "react";

type Win = { close: () => void; href: string };
const MARK = "forkWindows";
const wins: Win[] = []; // the open ones, oldest first
let steps = 0; // how many of the steps behind the current page are windows' (after a reload too: the mark stays)
let href = ""; // the address `steps` is about
let going = false; // our own step back is under way: the browser does it later

const marked = () => Number((window.history.state as Record<string, unknown> | null)?.[MARK]) || 0;

// Makes the steps match the open windows.
function settle() {
  if (going) return; // looks again once it's done
  // Another address: a link in a window went on, and the page it opened has no steps of ours.
  if (window.location.href !== href) { href = window.location.href; steps = marked(); }
  const open = wins.filter((w) => w.href === href).length;
  if (open < steps) { going = true; window.history.go(open - steps); }
  while (open > steps) window.history.pushState({ ...window.history.state, [MARK]: ++steps }, "");
}

function onPop() {
  const ours = going;
  going = false;
  href = window.location.href;
  steps = marked();
  if (!ours) for (const w of wins.filter((x) => x.href === href).slice(steps).reverse()) w.close();
  // Forward, or Back from another page, can land on a step whose window is long gone, and a window may refuse to close.
  // Later, once React has taken the closed ones off the page (it does that for a popstate before the next task).
  setTimeout(settle);
}

if (typeof window !== "undefined") {
  window.addEventListener("popstate", onPop);
  // A reload with a window open: the window is gone, its step isn't.
  window.addEventListener("pageshow", settle);
}

export function useBackCloses(close: () => void, open = true) {
  const latest = useRef(close);
  useEffect(() => { latest.current = close; });
  useEffect(() => {
    if (!open) return;
    const w: Win = { close: () => latest.current(), href: window.location.href };
    wins.push(w);
    settle();
    return () => {
      wins.splice(wins.indexOf(w), 1);
      queueMicrotask(settle); // after a window opening in its place, which then keeps the step
    };
  }, [open]);
}

// Closes every open window, the newest first, as Back would one by one: also the ones a component keeps to itself.
export function closeWindows() {
  for (const w of [...wins].reverse()) w.close();
}
