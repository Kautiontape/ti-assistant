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
    if (handler.getActionLogAction(entry) === "DELETE") {
      return true;
    }
    if (TURN_BOUNDARIES.includes(entry.data.action)) {
      return false;
    }
  }
  return false;
}

// UNDO of an orphan UNRESOLVE_AGENDA, UNREVEAL_SUB_AGENDA, UNSTART_COMBAT or
// UNEND_COMBAT entry, logged before hasTarget guarded them. It only removes the
// entry so UNDO can get past it: the game state it changed is left as it is.
// UNDO always targets the newest entry, and updateActionLog stops at the first
// DELETE, so matching the action deletes that one.
export class DropOrphanHandler implements Handler {
  constructor(public gameData: StoredGameData, public data: ForkUpdateData) {}
  validate() {
    return true;
  }
  getUpdates(): Record<string, any> {
    return { [`state.paused`]: false, [`sequenceNum`]: "INCREMENT" };
  }
  getLogEntry(): ActionLogEntry<GameUpdateData> {
    return { timestampMillis: Date.now(), data: this.data };
  }
  getActionLogAction(entry: ActionLogEntry<GameUpdateData>): ActionLogAction {
    return entry.data.action === this.data.action ? "DELETE" : "IGNORE";
  }
}
