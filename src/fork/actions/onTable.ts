// Which agenda is on the table, from one turn's log entries: its newest reveal, or null. A veto, "Take it back"
// and (in the agenda phase) a resolve end that turn, so the next one starts with nothing on the table. The phone
// (useWrite.ts) says which agenda it showed and the server's guard (guard.ts) compares: a vote, a rider, a card,
// a veto or a second reveal that arrives after the agenda has gone belongs to no agenda, or to the next one.
export function onTable(turn: ActionLogEntry<GameUpdateData>[]): AgendaId | null {
  const reveal = turn.find((e) => e.data.action === "REVEAL_AGENDA")?.data as { event?: { agenda?: AgendaId } } | undefined;
  return reveal?.event?.agenda ?? null;
}
