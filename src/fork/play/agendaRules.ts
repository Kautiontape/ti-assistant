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

// Who Public Execution elected in the current phase: they can't vote on any
// agenda during that agenda phase. Upstream sets activeRound, which its check
// reads, only when the elected player was the speaker, so the log is the record
// here too. It can also be the hidden agenda under Covert Legislation, whose
// SELECT_SUB_AGENDA comes just before the resolve.
export function executedThisPhase(log: ActionLog): string | undefined {
  for (const [i, { data }] of log.entries()) {
    if (data.action === "ADVANCE_PHASE") return undefined;
    if (data.action !== "RESOLVE_AGENDA") continue;
    if (data.event.agenda === "Public Execution") return data.event.target;
    if (data.event.agenda !== "Covert Legislation") continue;
    for (const { data: earlier } of log.slice(i + 1)) {
      if (earlier.action === "RESOLVE_AGENDA" || earlier.action === "ADVANCE_PHASE") break;
      if (earlier.action === "SELECT_SUB_AGENDA") {
        if (earlier.event.subAgenda === "Public Execution") return data.event.target;
        break;
      }
    }
  }
  return undefined;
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
