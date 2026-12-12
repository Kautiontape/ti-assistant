"use client";
// How long the current turn (or, in the status and agenda phases, the phase) has run,
// counted as upstream's TurnTimer (src/components/TurnTimer/TurnTimer.tsx) counts it.
import { useActionLog, useTimers } from "../../context/dataHooks";
import { getFinalActionOfPreviousTurn } from "../../util/api/actionLog";
import { Optional } from "../../util/types/types";
import { kit } from "../ui/kit";
import { fmtDuration } from "./logic";
import { useNow } from "./ui";

// Milliseconds since the turn began: game time when the log carries it, else wall time
// (games built by replay log gameSeconds 0).
export function useTurnClock(): Optional<number> {
  const log = useActionLog();
  const game = useTimers().game ?? 0;
  const now = useNow();
  const final = getFinalActionOfPreviousTurn(log);
  if (!final) return undefined;
  const at = final.gameSeconds ?? 0;
  if (at > 0 && game >= at) return (game - at) * 1000;
  return now === undefined ? undefined : Math.max(0, now - final.timestampMillis);
}

// The clock as text ("Phase 1:05", " · 1:05"), in a leaf of its own so that only it
// re-renders every second, not the screen around it.
export function TurnClock({ prefix = "", sep = "" }: { prefix?: string; sep?: string }) {
  const clock = useTurnClock();
  return clock === undefined ? null : <span className={kit.num}>{sep}{prefix}{fmtDuration(clock)}</span>;
}
