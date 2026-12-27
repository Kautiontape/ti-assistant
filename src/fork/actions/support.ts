// Support for the Throne given and then moved in one turn (seam S22). Upstream's scoring handlers drop the entry they
// cancel, so the move left only "received" in the log: its Undo took the card off the new holder and gave it to
// nobody. For a point with a `key` (only this card has one) both halves of a move now stay in the log, and these two,
// Undo's own, take away the newest entry, the one they reverse.
import { ScoreObjectiveHandler, UnscoreObjectiveHandler } from "../../util/model/scoreObjective";

const takesBack = (entry: ActionLogEntry<GameUpdateData>, action: "SCORE_OBJECTIVE" | "UNSCORE_OBJECTIVE", event: ScoreObjectiveEvent): ActionLogAction =>
  entry.data.action === action && entry.data.event.faction === event.faction && entry.data.event.objective === event.objective
    && entry.data.event.key === event.key ? "DELETE" : "IGNORE";

export class UndoSupportHandler extends UnscoreObjectiveHandler {
  getActionLogAction(entry: ActionLogEntry<GameUpdateData>): ActionLogAction {
    return takesBack(entry, "SCORE_OBJECTIVE", this.data.event);
  }
}

export class UndoSupportLostHandler extends ScoreObjectiveHandler {
  getActionLogAction(entry: ActionLogEntry<GameUpdateData>): ActionLogAction {
    return takesBack(entry, "UNSCORE_OBJECTIVE", this.data.event);
  }
}
