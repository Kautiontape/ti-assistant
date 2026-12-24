// How often a player has scored an objective, as a save's event names it: with a `key`, that giver's
// Support for the Throne only. The phone sends the count it showed, and the server (guard.ts) compares.
export function timesScored(o: { scorers?: FactionId[]; keyedScorers?: Partial<Record<FactionId, FactionId[]>> } | undefined, { faction, key }: { faction: FactionId; key?: FactionId }): number {
  return ((key ? o?.keyedScorers?.[key] : o?.scorers) ?? []).filter((f) => f === faction).length;
}
