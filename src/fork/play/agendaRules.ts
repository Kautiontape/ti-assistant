// Agenda rules read from the action log. Plain functions so they can be tested
// without the browser.
import type { ActionLog } from "../../util/types/types";

// True when the newest resolve of `agenda` came out as `target` in the phase
// before the current one (in the strategy phase, the agenda phase just ended).
// The log is newest first, as stored. Upstream doesn't always set activeRound
// for these (New Constitution's path is misspelt, Representative Government has
// no case), so the log is the record. An undone resolve is gone from the log.
export function resolvedLastAgendaPhase(log: ActionLog, agenda: string, target: string): boolean {
  let advances = 0;
  for (const entry of log) {
    const data = entry.data;
    if (data.action === "ADVANCE_PHASE") {
      advances++;
      if (advances >= 2) return false;
      continue;
    }
    if (data.action === "RESOLVE_AGENDA" && data.event.agenda === agenda) {
      return advances === 1 && data.event.target === target;
    }
  }
  return false;
}
