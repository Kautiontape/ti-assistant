// Which agenda is on the table, from one turn's log entries: its newest reveal, or null. A veto, "Take it back"
// and (in the agenda phase) a resolve end that turn, so the next one starts with nothing on the table. The phone
// (useWrite.ts) says which agenda it showed and the server's guard (guard.ts) compares: a vote, a rider, a card,
// a veto or a second reveal that arrives after the agenda has gone belongs to no agenda, or to the next one.
export function onTable(turn: ActionLogEntry<GameUpdateData>[]): AgendaId | null {
  const reveal = turn.find((e) => e.data.action === "REVEAL_AGENDA")?.data as { event?: { agenda?: AgendaId } } | undefined;
  return reveal?.event?.agenda ?? null;
}

// The votes in a turn's entries as one string: who voted for what, with how many. Resolve sends the outcome the
// phone worked out from the votes it showed, so the phone says which those were and the guard compares them.
export function votesIn(turn: { data: { action: string; event?: unknown } }[]): string {
  const votes = turn.filter((e) => e.data.action === "CAST_VOTES").map((e) => e.data.event as { faction?: string; target?: string; votes?: number; extraVotes?: number });
  // A vote with no outcome is one taken back: the server keeps no entry for it, a phone may for a moment.
  return JSON.stringify(votes.filter((v) => v.target).map((v) => [v.faction ?? "", v.target, v.votes ?? 0, v.extraVotes ?? 0]).sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)));
}

// The objectives revealed in a turn's entries, newest first: a status phase has one.
export const revealedIn = (turn: { data: { action: string; event?: unknown } }[]) =>
  turn.filter((e) => e.data.action === "REVEAL_OBJECTIVE").map((e) => (e.data.event as { objective: string }).objective);
