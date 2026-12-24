import { ACTION_TURN_BOUNDARIES } from "../../util/api/actionLog";
import type { ActionLog, Optional } from "../../util/types/types";

// What a player has answered to this turn's strategy card, read from the log so the phone and the server
// (guard.ts) say the same. A tap or a sheet that answers for a player belongs to the answer it showed.
export type Answer = "PENDING" | "DONE" | "SKIPPED";

const inTurn = (log: ActionLog) => { const end = log.findIndex((e) => ACTION_TURN_BOUNDARIES.includes(e.data.action)); return end < 0 ? log : log.slice(0, end); };

// The entry with their answer, or undefined while they haven't answered (reopening takes the entry out).
export const answerEntry = (log: ActionLog, faction: string): Optional<ActionLogEntry<GameUpdateData>> =>
  inTurn(log).find((e) => e.data.action === "MARK_SECONDARY" && e.data.event.faction === faction);

export const answerOf = (log: ActionLog, faction: string): Answer =>
  (answerEntry(log, faction)?.data as Optional<{ event: { state: Answer } }>)?.event.state ?? "PENDING";

export const cardOf = (log: ActionLog): Optional<string> =>
  (inTurn(log).find((e) => e.data.action === "SELECT_ACTION")?.data as Optional<{ event: { action: string } }>)?.event.action;
