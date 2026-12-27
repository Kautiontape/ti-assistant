import "server-only";
// Two phones doing the same thing at once (seam S9). A /play write can carry
// `expect`: what the phone saw when it was tapped. Inside the save's
// transaction, a write whose game has moved on since is refused with 409
// instead of applied twice: a second "Start the status phase" would otherwise
// skip the status phase, and a second Undo would undo one action too many.
import type { DocumentData, DocumentReference, Transaction } from "firebase-admin/firestore";
import { createIntl } from "react-intl";
import { buildObjectives } from "../../data/GameData";
import { TURN_BOUNDARIES } from "../../util/api/actionLog";
import { getHandler } from "../../util/api/gameLog";
import { ORPHANS } from "../actions/registry";
import { answeredLate, asksFor, ASKING } from "../actions/handover";
import { hasTarget } from "../actions/target";
import { eventKey } from "../actions/eventKey";
import { onTable, revealedIn, votesIn } from "../actions/onTable";
import { isRepeat, SAVED_ALREADY, tapOf } from "../actions/repeat";
import { entryKey, unseenSame } from "../actions/sameSave";
import { timesScored } from "../actions/scored";
import { answerOf, cardOf, type Answer } from "../actions/secondary";
import { splicePicks, tfCard } from "../actions/splicePicks";
import { chosenAlready, unseenChoice, type StepShown } from "../actions/steps";
import { restoreRefusal } from "./savesModel";
import { turnMoved, type TurnShown } from "../actions/turnStart";

export type Expect = {
  phase?: Phase; // the phase this write ends or acts in
  round?: number;
  active?: string; // whose turn the phone showed
  turn?: TurnShown; // the turn this write belongs to, from a sheet or button of that turn
  noAction?: boolean; // the phone showed no action chosen this turn
  noComponent?: boolean; // PLAY_COMPONENT: the phone showed no component used this turn
  noCombat?: boolean; // START_COMBAT: the phone showed no combat open (one left open from an earlier turn counts)
  openCombat?: boolean; // END_COMBAT: the phone showed a combat still open (maybe left open from an earlier turn)
  newest?: number; // UNDO (and /play's own undos of a resolve): the server time of the entry the phone means to undo
  agendaNum?: number; // RESOLVE_AGENDA: the agenda the phone showed (1 or 2); resolving it in the agenda phase moves on to the next
  unresolved?: AgendaId; // RESOLVE_AGENDA: the phone showed this agenda not resolved yet (Executive Order doesn't move agendaNum)
  agenda?: AgendaId | null; // a vote, a rider, a card, a veto, "Start voting", a reveal: the agenda the phone showed on the table (onTable), null for none
  revealed?: number; // REVEAL_OBJECTIVE in the status phase and in setup: how many the phone showed revealed in it
  noVoting?: boolean; // START_VOTING: the phone showed the vote not started yet
  votes?: string; // RESOLVE_AGENDA: the votes the phone showed (votesIn), which the outcome it sends was worked out from
  same?: string[]; // a save with no guard of its own: the saves in the phone's log that say exactly the same (sameSave.ts)
  seq?: number; // with `same`: the game's sequenceNum when it was tapped, so a phone that has seen everything is never refused
  top?: string | null; // with `same`: the newest log entry the phone showed (a save that writes only the log doesn't move sequenceNum)
  takesBack?: boolean; // UNDO_GENOME / LEAVE_SPLICE / HIDE_EDICT: the phone showed the line this save takes back (sameSave.ts)
  prior?: string | null; // CAST_VOTES / PLAY_RIDER / UNPLAY_RIDER / SWAP_MAP_TILES: the faction's vote (the rider, this turn's swap) the phone showed, as eventKey(), null for none
  noEdict?: boolean; // CHOOSE_EDICT: the phone showed no edict chosen yet for this slot (the tyrant's or Radiant Aur's)
  scored?: number; // SCORE_OBJECTIVE / UNSCORE_OBJECTIVE: how often the phone showed it scored (timesScored)
  picks?: number; // a splice pick: how many had been taken when the phone showed whose pick it is
  owner?: string | null; // GAIN_TF_CARD / GAIN_RELIC: who the phone showed holding the card or relic, null for nobody
  faceUp?: boolean; // GAIN_TF_CARD: the phone showed the card face up in this turn's splice
  holders?: Record<string, string>; // SWAP_STRATEGY_CARDS: who the phone showed holding each of the two cards
  card?: string; // MARK_SECONDARY: the strategy card whose secondary the phone answered (with `active`, whose turn it was)
  answer?: { faction: string; state: Answer; card: string }; // a write that answers a secondary, or a technology that comes with a follow: the player's answer the phone showed
  step?: StepShown; // a save for a one-choice step (its actor's `choice`): the saves for that same choice the phone showed (steps.ts)
};

export class ForkConflict extends Error {}

// An undo-style action deletes the entry it takes back (ORPHANS in registry.ts). With that entry gone, the save
// would log the undo itself, and Undo couldn't get past that. Not "Back to the game": a game must always reopen.
const nothingLeft = (gameData: StoredGameData, data: GameUpdateData) => {
  if (!ORPHANS.has(data.action) || data.action === "CONTINUE_GAME") return false;
  const handler = getHandler(gameData, data);
  return !!handler && !hasTarget(handler);
};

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

// Whether a save would change nothing in the game and only add a log line saying it was done. Two phones take the
// same thing back (an attachment off, a technology unpurged): the first also removes the line of what it takes
// back, so the second finds no line that says the same; but the game is already as it wants it. Its line would
// be wrong, and undoing it would do the thing again. Asked only of a phone that is behind (`seq`): one that has
// seen everything and saves something that changes nothing is saved as before.
// Not a no-op: a save that takes a log line away or rewrites one, one that only ever writes the log (a card
// played), and anything this can't work out.
const blank = (v: unknown) => v === undefined || v === null || v === "DELETE" || (typeof v === "object" && !Object.keys(v as object).length);
function changesNothing(gameData: StoredGameData, data: GameUpdateData): boolean {
  try {
    // On a copy: some of upstream's handlers write into the game they are given while they work out their updates
    // (an expedition slot, the Imperial point's scorers). On the game itself that would look like nothing changed,
    // and the save's own handler, built next by the route, would find it already done and write nothing.
    const handler = getHandler(structuredClone(gameData), structuredClone(data));
    if (!handler) return false;
    for (const entry of (gameData.actionLog ?? []) as ActionLogEntry<GameUpdateData>[]) { // as the route walks this turn's log
      const does = handler.getActionLogAction(entry);
      if (does && does !== "IGNORE") return false;
      if (TURN_BOUNDARIES.includes(entry.data.action)) break;
    }
    const writes = Object.entries(handler.getUpdates()).filter(([path]) => path !== "state.paused" && path !== "sequenceNum");
    return writes.length > 0 && writes.every(([path, value]) => {
      if (value === "INCREMENT") return false;
      const now = path.split(".").reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], gameData); // as the update itself reads the path
      return blank(value) ? blank(now) : eventKey(now) === eventKey(value);
    });
  } catch {
    return false;
  }
}

// The newest entries of the whole log, for a save that may have been made already: a slow save can land after the
// turn it was tapped in has ended. Ordered by time only, like the newest-entry read for Undo below: no new index.
const LATE = 25, ASKED = 50;
async function newestEntries(t: Transaction, gameRef: DocumentReference<DocumentData>) {
  const newest = await t.get(gameRef.collection("actionLog").orderBy("timestampMillis", "desc").limit(LATE));
  return newest.docs.map((d) => d.data() as ActionLogEntry<GameUpdateData>);
}

// The same point scored, or taken back, from two phones. Upstream logs both, so one Undo removes the point and
// leaves it logged; a second "take back" removes the last scorer's point, whoever that is; and a giver's one
// Support for the Throne (`key`) counts twice. A phone says how often it showed the point scored; upstream's
// pages don't, and theirs move a Support by scoring it before they take it back.
function scoredAlready(gameData: StoredGameData, data: ScoreObjectiveData | UnscoreObjectiveData, shown?: number): string | undefined {
  const { faction, objective: id, key } = data.event;
  const o = buildObjectives(gameData, createIntl({ locale: "en" }))[id];
  const times = timesScored(o, data.event);
  if (data.action === "UNSCORE_OBJECTIVE" ? !times : times && (key || !o?.repeatable)) return times ? `${faction} has already scored ${id}` : `${faction} doesn't have ${id} any more`;
  if (shown === undefined) return undefined;
  if (times !== shown) return `${faction}'s ${id} was just changed on another phone`;
  const holder = key && data.action === "SCORE_OBJECTIVE" ? o?.keyedScorers?.[key]?.[0] : undefined;
  return holder ? `${key}'s ${id} is already with ${holder}` : undefined;
}

export async function forkGuard(t: Transaction, gameRef: DocumentReference<DocumentData>, gameData: StoredGameData, data: GameUpdateData) {
  // While the game is being put back to an earlier moment, and from a screen that was opened before it was (restore.ts).
  const restoring = restoreRefusal(gameData, data as { restored?: unknown });
  if (restoring) throw new ForkConflict(restoring);
  if (nothingLeft(gameData, data)) throw new ForkConflict("there's nothing left to take back");
  // The same save again (same tap, same step), in this turn or among the newest entries: it is saved, once.
  if (typeof tapOf(data)?.step === "number" && (isRepeat(data, gameData.actionLog ?? []) || isRepeat(data, await newestEntries(t, gameRef)))) throw new ForkConflict(SAVED_ALREADY);
  // A save for a faction that isn't in the game (the Firmament once it is the Obsidian, from a phone that
  // hasn't followed) would create it: a player with points and no technologies breaks every phone.
  // Ending a combat only logs it, and one the Firmament started must still end.
  const who = (data as { event?: { faction?: unknown } }).event?.faction;
  if (typeof who === "string" && who !== "None" && data.action !== "SELECT_FACTION" && data.action as string !== "END_COMBAT" && !gameData.factions[who as FactionId]) throw new ForkConflict(`${who} isn't in this game any more`);
  // Ending a game that is over would store "END" as the phase to go back to.
  const over = gameData.state.phase === "END";
  if (data.action === "END_GAME" && over) throw new ForkConflict("the game is already over");
  if (data.action === "CONTINUE_GAME" && !over) throw new ForkConflict("the game is already going on again");
  const ex = (data as { expect?: Expect }).expect;
  const already = data.action === "SCORE_OBJECTIVE" || data.action === "UNSCORE_OBJECTIVE" ? scoredAlready(gameData, data, ex?.scored) : undefined;
  if (already) throw new ForkConflict(already);
  const late = answeredLate(gameData, data);
  if (late) throw new ForkConflict(late);
  // The same Twilight's Fall card from two phones: a second take skips the next player's pick, a second
  // turn-up fills another card's place.
  if (data.action === "GAIN_TF_CARD" && tfCard(data.event, gameData).owner === data.event.faction) throw new ForkConflict(`${data.event.faction} already has ${tfCard(data.event).id}`);
  if (data.action === "REVEAL_TF_CARD" && ((gameData.actionLog ?? []) as ActionLogEntry<GameUpdateData>[]).some((e) => e.data.action === "REVEAL_TF_CARD" && tfCard(e.data.event).id === tfCard(data.event).id)) throw new ForkConflict(`${tfCard(data.event).id} is already face up`);
  // A card someone has taken isn't face up any more: putting it back would leave it theirs, but not from this splice.
  const holder = data.action === "HIDE_TF_CARD" ? tfCard(data.event, gameData).owner : undefined;
  if (holder) throw new ForkConflict(`${holder} has already taken ${tfCard((data as HideTFCardData).event).id}`);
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
  if (ex.answer && cardOf(turn) === ex.answer.card) {
    // Someone else answered for this player meanwhile. (Once the card is over there's no answer to compare.)
    const { faction, state, card } = ex.answer, now = answerOf(turn, faction);
    if (now !== state) throw new ForkConflict(now === "PENDING" ? `${faction}'s answer to ${card} was taken back` : `${faction} has already ${now === "DONE" ? "followed" : "skipped"} ${card}`);
  }
  const moved = Object.entries(ex.holders ?? {}).find(([id, who]) => (gameData.strategycards?.[id as StrategyCardId]?.faction ?? "None") !== who)?.[0];
  if (moved) throw new ForkConflict(`${moved} has already changed hands`);
  if (ex.noAction && turn.some((e) => e.data.action === "SELECT_ACTION")) throw new ForkConflict("this turn's action is already chosen");
  const used = ex.noComponent && (turn.find((e) => e.data.action === "PLAY_COMPONENT")?.data as { event?: { name?: string } } | undefined)?.event?.name;
  if (used) throw new ForkConflict(`${used} was already used this turn`);
  if (ex.noCombat && (await combatOpen(t, gameRef, turn))) throw new ForkConflict("a combat is already open");
  if (ex.openCombat && !(await combatOpen(t, gameRef, turn))) throw new ForkConflict("no combat is open");
  if (ex.agendaNum !== undefined && s.agendaNum !== ex.agendaNum) throw new ForkConflict(s.agendaNum && s.agendaNum > 2 ? "both agendas are already resolved" : `agenda ${s.agendaNum} is on now`);
  if (ex.unresolved && gameData.agendas?.[ex.unresolved]?.resolved) throw new ForkConflict(`${ex.unresolved} is already resolved`);
  if (ex.agenda !== undefined) {
    // Saved after its agenda was resolved, vetoed or taken back, it would count for the next agenda, or for none.
    const now = onTable(turn);
    if (now !== ex.agenda) throw new ForkConflict(!now ? `${ex.agenda} is no longer on the table` : ex.agenda ? `${now} is on the table now` : `${now} is already revealed`);
  }
  const up = revealedIn(turn);
  // Setup has two to reveal, and the two cards may be entered from two phones at once: there only a third is refused,
  // so a phone that showed none while one was up reveals the second with its tap.
  if (ex.revealed !== undefined && up.length > ex.revealed && (s.phase !== "SETUP" || up.length >= 2)) throw new ForkConflict(s.phase === "SETUP" ? `${up.slice(0, 2).reverse().join(" and ")} are already revealed` : `${up[0]} is already revealed`);
  if (ex.noVoting && s.votingStarted) throw new ForkConflict("the vote has already started");
  // A vote cast or changed that the resolving phone hadn't shown: its outcome was worked out without it.
  if (ex.votes !== undefined && ex.votes !== votesIn(turn)) throw new ForkConflict("a vote came in from another phone just before this");
  if (ex.noEdict && data.action === "CHOOSE_EDICT") {
    // Choosing an edict ends a "turn", so the tyrant's isn't in this one: look back to the start of the phase.
    const entries = await t.get(gameRef.collection("actionLog").orderBy("timestampMillis", "desc").where("data.action", "in", ["ADVANCE_PHASE", "CHOOSE_EDICT"]).limit(5));
    for (const { data: d } of entries.docs.map((x) => x.data() as ActionLogEntry<GameUpdateData>)) {
      if (d.action !== "CHOOSE_EDICT") break;
      if (!!d.event.tyrant === !!data.event.tyrant) throw new ForkConflict(`${d.event.edictId} is already chosen`);
    }
  }
  if (ex.picks !== undefined) {
    const picks = splicePicks(turn, data);
    if (picks !== undefined && picks !== ex.picks) throw new ForkConflict("someone just took a card in the splice, so the next player is up");
  }
  if (ex.owner !== undefined && data.action === "GAIN_TF_CARD") {
    // A card two players' phones both showed as free goes to the first; taking it from its holder has to name them.
    const { id, owner } = tfCard(data.event, gameData);
    if (owner && owner !== ex.owner) throw new ForkConflict(`${owner} has already taken ${id}`);
    // Put back while this phone still showed it face up: taken now, it would be theirs but not from this splice.
    if (ex.faceUp && !turn.some((e) => e.data.action === "REVEAL_TF_CARD" && tfCard(e.data.event).id === id)) throw new ForkConflict(`${id} was put back`);
  }
  if (ex.owner !== undefined && data.action === "GAIN_RELIC") {
    // One relic given to two players from two phones: the second would take it from the first without a word.
    const now = gameData.relics?.[data.event.relic]?.owner;
    if (now && now !== ex.owner) throw new ForkConflict(`${now} already has ${data.event.relic}`);
  }
  if (ex.prior !== undefined && data.action === "SWAP_MAP_TILES") {
    const now = turn.find((e) => e.data.action === "SWAP_MAP_TILES");
    if ((now ? eventKey((now.data as { event?: unknown }).event) : null) !== ex.prior) throw new ForkConflict("the map was just changed on another phone");
  }
  if (ex.prior !== undefined && (data.action === "CAST_VOTES" || data.action === "PLAY_RIDER" || data.action === "UNPLAY_RIDER")) {
    // Two phones writing the same faction's vote (or the same rider, or one taking it off): the one that didn't see the other's is refused.
    const vote = data.action === "CAST_VOTES";
    const ev = data.event as { faction?: string; rider?: string };
    const same = (e: ActionLogEntry<GameUpdateData>) => e.data.action === (vote ? "CAST_VOTES" : "PLAY_RIDER")
      && (vote ? (e.data.event as { faction?: string }).faction === ev.faction : (e.data.event as { rider?: string }).rider === ev.rider);
    const now = turn.find(same); // the turn is newest first
    const key = now ? eventKey((now.data as { event?: unknown }).event) : null;
    if (key !== ex.prior) throw new ForkConflict(vote ? `${ev.faction}'s vote was changed on another phone just before this` : `the ${ev.rider} was changed on another phone just before this`);
  }
  // One step, one choice: another phone made this choice for this step, and this phone hadn't shown it (steps.ts).
  // Only a save whose screen named the step; a phone that has seen everything is never refused.
  if (ex.step && !(ex.step.seq === (gameData.sequenceNum ?? 0) && ex.step.top === (turn[0] ? entryKey(turn[0]) : null))) {
    const choice = tapOf(data)?.choice ?? "", handOver = choice.startsWith("hand-over:");
    // A question about a card that changes hands stays through End turn, so its answer can be from an earlier turn.
    const chosen = unseenChoice(handOver ? await newestEntries(t, gameRef) : turn, data, Array.isArray(ex.step.shown) ? ex.step.shown : []);
    if (chosen) throw new ForkConflict(chosenAlready(chosen));
    if (handOver) {
      // What it was about can have been undone meanwhile. (One that is further back than this many isn't looked for.)
      const asked = await t.get(gameRef.collection("actionLog").orderBy("timestampMillis", "desc").where("data.action", "in", ASKING).limit(ASKED));
      if (asked.size < ASKED && !asksFor(asked.docs.map((d) => d.data() as ActionLogEntry<GameUpdateData>), choice)) throw new ForkConflict("what this was about was undone");
    }
  }
  const upToDate = (ex.seq ?? 0) === (gameData.sequenceNum ?? 0) && ex.top === (turn[0] ? entryKey(turn[0]) : null);
  if (ex.same !== undefined && !upToDate) {
    // The game was saved since this phone's screen, and one of those saves says exactly what this one says.
    if (unseenSame(turn, data, ex.same)) throw new ForkConflict("that was just saved from another phone");
    // Or it was done another way (taken back twice): this save would change nothing and only log that it did.
    // Asked of a tap's first save only: after it, the tap's own saves are what the phone hasn't shown.
    if (!((tapOf(data)?.step ?? 0) > 0) && changesNothing(gameData, data)) throw new ForkConflict("that is already done");
  }
  if (ex.takesBack) {
    const handler = getHandler(gameData, data);
    if (handler && !hasTarget(handler)) throw new ForkConflict("there's nothing left to take back");
  }
  if (ex.newest !== undefined) {
    const newest = await t.get(gameRef.collection("actionLog").orderBy("timestampMillis", "desc").limit(1));
    const at = newest.docs[0]?.get("timestampMillis");
    if (at !== ex.newest) throw new ForkConflict("someone changed the game since");
  }
}
