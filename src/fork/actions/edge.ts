// Whether an expedition commit leaves Thunder's Edge where it is (seam S20). Upstream gives the planet to whoever has
// most slots on every commit that leaves all six taken, and to nobody when a slot is opened, so a slot corrected on
// the Table tab late in the game took it from the player who had conquered it since.
//
// Only a commit that finds the planet without an owner gives it, and only taking that same commit back (Undo, or
// "Take it back" in the window) takes it away: from the player it was given to, or from the one of the tied players the
// table has given it to since. A commit that fills the sixth slot and finds an owner says so in its entry (`edge: false`).
import { getCurrentTurnLogEntries } from "../../util/api/actionLog";

type Commit = Handler & { data: CommitToExpeditionData };

export function edgeStays(handler: Commit, expedition: Expedition): boolean {
  const { gameData, data } = handler, { expedition: slot, factionId, prevFaction } = data.event;
  const owner = gameData.planets["Thunder's Edge"]?.owner;
  const turn = getCurrentTurnLogEntries(gameData.actionLog ?? []), at = turn.findIndex((e) => handler.getActionLogAction(e) === "DELETE"), undone = turn[at]?.data;
  if (factionId) {
    if (owner && !undone) data.event.edge = false;
    return !!owner || !!undone;
  }
  if (!owner || undone?.action !== "COMMIT_TO_EXPEDITION" || undone.event.edge === false) return true;
  // The six slots as they were (`expedition` has this one open already).
  const count = new Map<string, number>();
  for (const f of Object.values({ ...expedition, [slot]: prevFaction })) if (f) count.set(f, (count.get(f) ?? 0) + 1);
  const most = Math.max(...count.values()), top = [...count.keys()].filter((f) => count.get(f) === most);
  // The one ahead, or the one of the tied. Anyone else has taken it from them since.
  return !top.includes(owner);
}
