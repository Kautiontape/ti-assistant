import "server-only";
// Two phones doing the same thing at once (seam S9). A /play write can carry
// `expect`: what the phone saw when it was tapped. Inside the save's
// transaction, a write whose game has moved on since is refused with 409
// instead of applied twice: a second "Start the status phase" would otherwise
// skip the status phase, and a second Undo would undo one action too many.
import type { DocumentData, DocumentReference, Transaction } from "firebase-admin/firestore";
import { getForkHandler } from "../actions/registry";
import { hasTarget } from "../actions/target";
import { eventKey } from "../actions/eventKey";
import { turnMoved, type TurnShown } from "../actions/turnStart";

export type Expect = {
  phase?: Phase; // the phase this write ends or acts in
  round?: number;
  active?: string; // whose turn the phone showed
  turn?: TurnShown; // the turn this write belongs to, from a sheet or button of that turn
  noAction?: boolean; // the phone showed no action chosen this turn
  noCombat?: boolean; // START_COMBAT: the phone showed no combat open (one left open from an earlier turn counts)
  openCombat?: boolean; // END_COMBAT: the phone showed a combat still open (maybe left open from an earlier turn)
  newest?: number; // UNDO (and /play's own undos of a resolve): the server time of the entry the phone means to undo
  agendaNum?: number; // RESOLVE_AGENDA: the agenda the phone showed (1 or 2); resolving it in the agenda phase moves on to the next
  unresolved?: AgendaId; // RESOLVE_AGENDA: the phone showed this agenda not resolved yet (Executive Order doesn't move agendaNum)
  prior?: string | null; // CAST_VOTES / PLAY_RIDER: the faction's vote (or the rider) the phone showed, as eventKey(), null for none
  card?: string; // MARK_SECONDARY: the strategy card whose secondary the phone answered (with `active`, whose turn it was)
};

export class ForkConflict extends Error {}

// The fork's undo-style actions delete the entry they take back. With that
// entry already gone (a second phone sent the same undo), the handler's
// validate() is false, which upstream's route retries and then answers with a
// bare 500, like a busy save. Refusing here gives the phone a 409 that says
// why. validate() stays as the backstop.
const UNDOES = new Set<string>(["UNRESOLVE_AGENDA", "UNREVEAL_SUB_AGENDA", "UNSTART_COMBAT", "UNEND_COMBAT"]);

// Open means the newest START_COMBAT/END_COMBAT is a start: the screen's rule (combats()/openCombat() in
// src/fork/play/logic.ts), so an extra END or a combat left open across End turn reads the same here.
// A combat left open across End turn isn't in this turn's log: ask for the newest combat entry in the whole log,
// however far back (one indexed query, data.action + timestampMillis desc, like upstream's turn-boundary query).
async function combatOpen(t: Transaction, gameRef: DocumentReference<DocumentData>, turn: ActionLogEntry<GameUpdateData>[]) {
  const combat = ["START_COMBAT", "END_COMBAT"];
  let last = turn.find((e) => combat.includes(e.data.action));
  if (!last) {
    const newest = await t.get(gameRef.collection("actionLog").orderBy("timestampMillis", "desc").where("data.action", "in", combat).limit(1));
    last = newest.docs[0]?.data() as ActionLogEntry<GameUpdateData> | undefined;
  }
  return last?.data.action === "START_COMBAT";
}

export async function forkGuard(t: Transaction, gameRef: DocumentReference<DocumentData>, gameData: StoredGameData, data: GameUpdateData) {
  if (UNDOES.has(data.action)) {
    const handler = getForkHandler(gameData, data);
    if (handler && !hasTarget(handler)) throw new ForkConflict("there's nothing left to undo");
  }
  // A save for a faction that isn't in the game (the Firmament once it is the Obsidian, from a phone that
  // hasn't followed) would create it: a player with points and no technologies breaks every phone.
  const who = (data as { event?: { faction?: unknown } }).event?.faction;
  if (typeof who === "string" && who !== "None" && data.action !== "SELECT_FACTION" && !gameData.factions[who as FactionId]) throw new ForkConflict(`${who} isn't in this game any more`);
  // Ending a game that is over would store "END" as the phase to go back to.
  const over = gameData.state.phase === "END";
  if (data.action === "END_GAME" && over) throw new ForkConflict("the game is already over");
  if (data.action === "CONTINUE_GAME" && !over) throw new ForkConflict("the game is already going on again");
  const ex = (data as { expect?: Expect }).expect;
  if (!ex) return;
  const s = gameData.state;
  const turn: ActionLogEntry<GameUpdateData>[] = gameData.actionLog ?? []; // this turn's entries, newest first
  if (ex.turn && turnMoved(ex.turn, s, turn)) throw new ForkConflict("that turn is over");
  // The phone shows these words after "The game changed first": the screen's words, no ids or phase codes.
  if (ex.phase && s.phase !== ex.phase) throw new ForkConflict(`the ${s.phase === "END" ? "game is over" : `${s.phase.toLowerCase()} phase is on now`}`);
  if (ex.round !== undefined && s.round !== ex.round) throw new ForkConflict(`round ${s.round} is on now`);
  if (ex.active && s.activeplayer !== ex.active) throw new ForkConflict(`${s.activeplayer && s.activeplayer !== "None" ? `${s.activeplayer} is up now` : "nobody is up now"}${ex.card ? `, so ${ex.card} is over` : ""}`);
  if (ex.card !== undefined) {
    // The same player can be up again (everyone else passed): the card must still be this turn's.
    const card = turn.find((e) => e.data.action === "SELECT_ACTION")?.data as { event?: { action?: string } } | undefined;
    if (card?.event?.action !== ex.card) throw new ForkConflict(`${ex.card} is over`);
  }
  if (ex.noAction && turn.some((e) => e.data.action === "SELECT_ACTION")) throw new ForkConflict("this turn's action is already chosen");
  if (ex.noCombat && (await combatOpen(t, gameRef, turn))) throw new ForkConflict("a combat is already open");
  if (ex.openCombat && !(await combatOpen(t, gameRef, turn))) throw new ForkConflict("no combat is open");
  if (ex.agendaNum !== undefined && s.agendaNum !== ex.agendaNum) throw new ForkConflict(`agenda ${s.agendaNum} is on now`);
  if (ex.unresolved && gameData.agendas?.[ex.unresolved]?.resolved) throw new ForkConflict(`${ex.unresolved} is already resolved`);
  if (ex.prior !== undefined && (data.action === "CAST_VOTES" || data.action === "PLAY_RIDER")) {
    // Two phones writing the same faction's vote (or the same rider): the one that didn't see the other's is refused.
    const vote = data.action === "CAST_VOTES";
    const ev = data.event as { faction?: string; rider?: string };
    const same = (e: ActionLogEntry<GameUpdateData>) => e.data.action === data.action
      && (vote ? (e.data.event as { faction?: string }).faction === ev.faction : (e.data.event as { rider?: string }).rider === ev.rider);
    const now = turn.find(same); // the turn is newest first
    const key = now ? eventKey((now.data as { event?: unknown }).event) : null;
    if (key !== ex.prior) throw new ForkConflict(vote ? `${ev.faction}'s vote was changed on another phone just before this` : `the ${ev.rider} was changed on another phone just before this`);
  }
  if (ex.newest !== undefined) {
    const newest = await t.get(gameRef.collection("actionLog").orderBy("timestampMillis", "desc").limit(1));
    const at = newest.docs[0]?.get("timestampMillis");
    if (at !== ex.newest) throw new ForkConflict("someone changed the game since");
  }
}
