import { ACTION_TURN_BOUNDARIES } from "../../util/api/actionLog";
import type { ActionLog, Optional } from "../../util/types/types";

// Which turn a phone showed, so a sheet opened for one turn can't act on another (guard.ts,
// PlayApp.tsx). Whose turn it is isn't enough: once everyone else has passed, and after "Go
// again", the same player is up twice in a row. `start` is then the id of the save that ended
// the turn before (the same on the phone and the server, unlike its time); undefined when an
// upstream page ended it.
export type TurnShown = { phase: Phase; active?: string; start?: string };

const startOf = (log: ActionLog) => log.find((e) => ACTION_TURN_BOUNDARIES.includes(e.data.action))?.data as Optional<{ actor?: { id?: string }; event?: { prevFaction?: string } }>;

export function turnShown(state: GameState, log: ActionLog): TurnShown {
  return { phase: state.phase, active: state.activeplayer, start: startOf(log)?.actor?.id };
}

// Whether the game has moved past the turn a phone showed. A phone can get whose turn it is a
// moment before the log entry that ended the last one, so a different `start` counts only when
// that entry ended the same player's turn.
export function turnMoved(shown: TurnShown, state: GameState, log: ActionLog): boolean {
  if (state.phase !== shown.phase || (state.activeplayer ?? "None") !== (shown.active ?? "None")) return true;
  const start = startOf(log);
  return !!shown.start && start?.actor?.id !== shown.start && !!shown.active && start?.event?.prevFaction === shown.active;
}
