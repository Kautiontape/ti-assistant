"use client";
// How long the current turn (or, in the status and agenda phases, the phase) has run,
// from the boundary upstream's TurnTimer (src/components/TurnTimer/TurnTimer.tsx) starts at,
// counted in play time (playClock) as every clock in /play is, so they agree.
import { useActionLog, useTimers } from "../../context/dataHooks";
import { getFinalActionOfPreviousTurn } from "../../util/api/actionLog";
import { Optional } from "../../util/types/types";
import { kit } from "../ui/kit";
import { fmtDuration, playClock } from "./logic";
import { useNow } from "./ui";

// Milliseconds of play time since the turn began: the game clock's steps, with pauses
// out, falling back to wall time where the log has no game clock (replayed games).
export function useTurnClock(): Optional<number> {
  const log = useActionLog();
  const { game: live, paused } = useTimers();
  const now = useNow();
  const final = getFinalActionOfPreviousTurn(log);
  if (!final || now === undefined) return undefined;
  const clock = playClock(log.slice(0, log.indexOf(final) + 1), live, now, paused);
  return Math.max(0, clock.now - clock.at(final));
}

// The clock as text ("Phase 1:05", " · 1:05"), in a leaf of its own so that only it
// re-renders every second, not the screen around it.
export function TurnClock({ prefix = "", sep = "" }: { prefix?: string; sep?: string }) {
  const clock = useTurnClock();
  return clock === undefined ? null : <span className={kit.num}>{sep}{prefix}{fmtDuration(clock)}</span>;
}
