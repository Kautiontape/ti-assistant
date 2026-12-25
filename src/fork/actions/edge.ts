// Whether an expedition commit leaves Thunder's Edge where it is (seam S20). Upstream gives the planet to whoever has
// most slots on every commit that leaves all six taken, and to nobody when a slot is opened, so a slot corrected on
// the Table tab late in the game took it from the player who had conquered it since.
//
// Only a commit that finds the planet without an owner gives it, and only taking that same commit back (Undo, or
// "Take it back" in the window) takes it away: from the player with most slots, who is the one it was given to.
import { getCurrentTurnLogEntries } from "../../util/api/actionLog";

type Commit = Handler & { data: CommitToExpeditionData };

export function edgeStays(handler: Commit, expedition: Expedition): boolean {
  const { gameData, data } = handler, { expedition: slot, factionId, prevFaction } = data.event;
  const owner = gameData.planets["Thunder's Edge"]?.owner;
  const undoes = getCurrentTurnLogEntries(gameData.actionLog ?? []).some((e) => handler.getActionLogAction(e) === "DELETE");
  if (factionId) return !!owner || undoes;
  if (!owner || !undoes) return true;
  // The six slots as they were (`expedition` has this one open already).
  const count = new Map<string, number>();
  for (const f of Object.values({ ...expedition, [slot]: prevFaction })) if (f) count.set(f, (count.get(f) ?? 0) + 1);
  const most = Math.max(...count.values()), top = [...count.keys()].filter((f) => count.get(f) === most);
  return top.length !== 1 || top[0] !== owner;
}
