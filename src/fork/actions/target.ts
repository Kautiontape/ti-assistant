import { TURN_BOUNDARIES } from "../../util/api/actionLog";

// Whether saving this undo-style action would delete a log entry. Walks the log
// newest first and stops after the first turn boundary, the same window
// updateActionLog (dataUpdate route, src/util/api/update.ts) searches. The
// server's gameData.actionLog can be wider (in the ACTION phase it reaches back
// to ACTION_TURN_BOUNDARIES), hence the explicit stop. When the entry is already
// gone (a second phone sent the same undo), updateActionLog would log the undo
// itself instead: an orphan that applies the undo twice and that UNDO can't
// reverse. So the fork's Un* handlers validate only when this is true.
export function hasTarget(handler: Handler): boolean {
  for (const entry of handler.gameData.actionLog ?? []) {
    const action = handler.getActionLogAction(entry);
    if (action === "DELETE" || action === "REWIND_AND_DELETE") {
      return true;
    }
    if (TURN_BOUNDARIES.includes(entry.data.action)) {
      return false;
    }
  }
  return false;
}

// Whether "Change the action" or a component's "Take it back" still can: its entry
// is newer than the last boundary. An Executive Order's agenda, once resolved, is one,
// and then only Undo goes back past it. The same goes for a card played before an agenda that was
// vetoed. `log` is newest first; `is` tells one card's entry from another's.
export function reaches(log: ActionLogEntry<GameUpdateData>[], action: GameUpdateData["action"], is: (event: any) => boolean = () => true): boolean {
  const at = log.findIndex((e) => (e.data.action === action && is((e.data as { event?: unknown }).event)) || TURN_BOUNDARIES.includes(e.data.action));
  return log[at]?.data.action === action;
}

// UNDO of an orphan undo-style entry (UNRESOLVE_AGENDA, UNSELECT_ACTION and the rest of
// ORPHANS in registry.ts), logged before the guard refused them. It only removes the
// entry so UNDO can get past it: the game state it changed is left as it is.
// UNDO always targets the newest entry, and updateActionLog stops at the first
// DELETE, so matching the action deletes that one.
export class DropOrphanHandler implements Handler {
  constructor(public gameData: StoredGameData, public data: ForkUpdateData | GameUpdateData) {}
  validate() {
    return true;
  }
  getUpdates(): Record<string, any> {
    return { [`state.paused`]: false, [`sequenceNum`]: "INCREMENT" };
  }
  getLogEntry(): ActionLogEntry<GameUpdateData> {
    return { timestampMillis: Date.now(), data: this.data as GameUpdateData };
  }
  getActionLogAction(entry: ActionLogEntry<GameUpdateData>): ActionLogAction {
    return entry.data.action === this.data.action ? "DELETE" : "IGNORE";
  }
}
