// Miscount Disclosed elects a law in play, and that law is voted on again "as if it were just revealed from the top
// of the deck". Upstream has nothing for it, and the agenda phase counts two resolves: the law's second vote took
// the second agenda's place, or had none when Miscount Disclosed was the second agenda itself.
//
// /play's resolve of Miscount Disclosed therefore first repeals the elected law (NowAgenda.tsx): what came with it
// (a point, an attachment) goes until the new vote is resolved, and that vote's own resolve puts the new result in
// force. The repeal comes before Miscount Disclosed's resolve, which ends the turn: that is where sentBack() looks for it.
//
// From the log (newest first), for the agenda phase that is on: how many laws were sent back (each is one resolve
// more than the phase's two), and the law whose vote is still to come: the newest agenda settled was the Miscount
// Disclosed that sent it back. A veto of that vote settles it too; the agenda revealed in its place is voted on.
import { PHASE_BOUNDARIES, TURN_BOUNDARIES } from "../../util/api/actionLog";

type Entry = { data: { action: string; event?: unknown } };

const MISCOUNT = "Miscount Disclosed";

export function sentBack(log: Entry[]): { count: number; owed?: AgendaId } {
  let count = 0, owed: AgendaId | undefined, settled = false;
  for (const [i, { data }] of log.entries()) {
    if (PHASE_BOUNDARIES.includes(data.action)) break;
    const ev = data.event as { veto?: boolean; agenda?: string; target?: string } | undefined;
    if (data.action === "HIDE_AGENDA" && ev?.veto) settled = true;
    if (data.action !== "RESOLVE_AGENDA") continue;
    // The turn this resolve ended: a repeal of the law it elected, and Covert Legislation's hidden agenda.
    const law = ev?.target as AgendaId;
    let repealed = false, agenda = ev?.agenda;
    for (const { data: d } of log.slice(i + 1)) {
      if (TURN_BOUNDARIES.includes(d.action)) break;
      const e = d.event as { agenda?: string; subAgenda?: string } | undefined;
      if (d.action === "REPEAL_AGENDA" && e?.agenda === law) repealed = true;
      if (d.action === "SELECT_SUB_AGENDA" && agenda === "Covert Legislation") agenda = e?.subAgenda;
    }
    if (agenda === MISCOUNT && repealed) {
      count++;
      if (!settled) owed = law;
    }
    settled = true;
  }
  return { count, owed };
}

// Whether resolving this agenda sends the elected law back. Not for an Executive Order's agenda: the action phase
// has no second vote to give it.
export const sendsBack = (agenda: string | undefined, phase: string) => agenda === MISCOUNT && phase === "AGENDA";

// So there the table does it by hand, and these are the words for it: the taps that give the law its second vote.
export const voteByHand = (agenda: string | undefined, phase: string, law: string | undefined) => agenda === MISCOUNT && phase !== "AGENDA" && law
  ? `${law} is voted on again now, before the turn ends. The app has no second vote here, so do it by hand. Read this to the end first, as this note goes when the next action starts. On the Table tab, tap ${law}, then Repeal it. Then Take another action, Component, Executive Order, and reveal ${law}. Vote and resolve it as usual.` : undefined;
