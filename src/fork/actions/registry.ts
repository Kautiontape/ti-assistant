// Seam S4: upstream's action switches fall back to these for actions they don't
// know (dataUpdate route, getHandler, getOppositeHandler, LogEntry). A new fork
// action is added here and in types.d.ts, never in upstream's files.
import { UnresolveAgendaHandler, UnrevealSubAgendaHandler } from "./agendaUndo";
import { EndCombatHandler, StartCombatHandler, UnendCombatHandler, UnstartCombatHandler } from "./combat";
import { KeepCardHandler } from "./handover";
import { UndoSupportHandler, UndoSupportLostHandler } from "./support";
import { DropOrphanHandler } from "./target";

const FORK_ACTIONS = new Set<string>(["START_COMBAT", "UNSTART_COMBAT", "END_COMBAT", "UNEND_COMBAT", "UNREVEAL_SUB_AGENDA", "UNRESOLVE_AGENDA", "KEEP_CARD"]);

// Undo-style actions, the fork's and upstream's, that delete the entry they take back. With no such entry
// left (another phone took it back first, or an Executive Order's agenda was resolved since), they used to be
// logged themselves, and UNDO of one throws, so nothing before it could be undone for the rest of the game.
// The guard now refuses them (src/fork/server/guard.ts); getForkOpposite drops one a game already has.
export const ORPHANS = new Set<string>(["UNRESOLVE_AGENDA", "UNREVEAL_SUB_AGENDA", "UNSTART_COMBAT", "UNEND_COMBAT", "UNSELECT_ACTION", "UNPLAY_COMPONENT",
  "UNPLAY_ACTION_CARD", "UNPLAY_PROMISSORY_NOTE", "UNPLAY_RIDER", "UNPLAY_RELIC", "UNDO_ADJUDICATOR_BAAL", "UNSWAP_STRATEGY_CARDS", "HIDE_TF_CARD", "CONTINUE_GAME"]);

export function isForkAction(action: string) {
  return FORK_ACTIONS.has(action);
}

export function getForkHandler(gameData: StoredGameData, data: GameUpdateData): Handler | undefined {
  const d = data as unknown as ForkUpdateData;
  switch (d.action) {
    case "START_COMBAT": return new StartCombatHandler(gameData, d);
    case "UNSTART_COMBAT": return new UnstartCombatHandler(gameData, d);
    case "END_COMBAT": return new EndCombatHandler(gameData, d);
    case "UNEND_COMBAT": return new UnendCombatHandler(gameData, d);
    case "KEEP_CARD": return new KeepCardHandler(gameData, d);
    case "UNREVEAL_SUB_AGENDA": return new UnrevealSubAgendaHandler(gameData, d);
    case "UNRESOLVE_AGENDA": return new UnresolveAgendaHandler(gameData, d);
  }
  return undefined;
}

export function getForkOpposite(gameData: StoredGameData, data: GameUpdateData): Handler | undefined {
  const d = data as unknown as ForkUpdateData;
  switch (d.action) {
    case "START_COMBAT": return new UnstartCombatHandler(gameData, { action: "UNSTART_COMBAT", event: d.event });
    case "END_COMBAT": return new UnendCombatHandler(gameData, { action: "UNEND_COMBAT", event: d.event });
    case "KEEP_CARD": return new DropOrphanHandler(gameData, d); // it wrote only its line, so only the line goes
  }
  // Support for the Throne: both halves of a move are in the log, and each Undo takes one away (support.ts).
  const p = data as ScoreObjectiveData | UnscoreObjectiveData;
  if (p.action === "SCORE_OBJECTIVE" && p.event.key) return new UndoSupportHandler(gameData, { action: "UNSCORE_OBJECTIVE", event: p.event });
  if (p.action === "UNSCORE_OBJECTIVE" && p.event.key) return new UndoSupportLostHandler(gameData, { action: "SCORE_OBJECTIVE", event: p.event });
  // "Lose planet" saved twice (two pages loaded before the guard knew the same save from two phones): undoing the
  // second would give the player a planet they hold again, which upstream refuses every time, so Undo could
  // never get past it. There is nothing to give back: only the line goes.
  const u = data as UnclaimPlanetData;
  if (u.action === "UNCLAIM_PLANET" && gameData.planets?.[u.event.planet]?.owner === u.event.faction) return new DropOrphanHandler(gameData, d);
  return ORPHANS.has(d.action) ? new DropOrphanHandler(gameData, d) : undefined;
}
