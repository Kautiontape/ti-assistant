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

// Whether the votes still to come (`remaining`) could change the result shown by
// `tally` (outcome -> votes). With no votes yet, or a tie at the top, any vote
// changes it. Otherwise the others need to catch the leader: reaching a tie is
// enough, because the speaker then chooses among the tied outcomes. An outcome
// nobody has voted for yet counts as 0, so a lone leader needs `top` votes.
export function voteOutlook(tally: Record<string, number>, remaining: number): { canChange: boolean } {
  const [top = 0, second = 0] = Object.values(tally).sort((a, b) => b - a);
  if (top === 0 || top === second) return { canChange: remaining > 0 };
  return { canChange: remaining >= top - second };
}
