"use client";
// The fork's layer around upstream's useDataUpdate: every event carries who did it,
// one action can send several events, a second tap waits for the first, a failed
// write says so, and undo only reverses the action the phone showed. Turn-flow
// writes say what the phone saw (`expect`, src/fork/server/guard.ts), so the same
// tap on two phones at once happens once.
import { collection, getDocsFromServer, limit, orderBy, query } from "firebase/firestore";
import DBConnection from "../../data/DBConnection";
import { use, useRef, useState } from "react";
import { DatabaseFnsContext } from "../../context/contexts";
import { useAbilities, useActionLog, useAgendas, useGameDataValue, useGameId, useGenomes, useParadigms, useRelics, useStrategyCards, useUpgrades, useViewOnly } from "../../context/dataHooks";
import { useObjectives } from "../../context/objectiveDataHooks";
import { useGameState } from "../../context/stateDataHooks";
import { useDataUpdate } from "../../util/api/dataUpdate";
import { ACTION_TURN_BOUNDARIES, getCurrentTurnLogEntries, TURN_BOUNDARIES } from "../../util/api/actionLog";
import { eventKey } from "../actions/eventKey";
import { askedBy, markHandover } from "../actions/handover";
import { markLatvinia } from "../actions/latvinia";
import { onTable, revealedIn, votesIn } from "../actions/onTable";
import { SAVED_ALREADY } from "../actions/repeat";
import { entryKey, shownSame, showsTaken } from "../actions/sameSave";
import type { Expect } from "../server/guard";
import { timesScored } from "../actions/scored";
import { answerOf, cardOf } from "../actions/secondary";
import { splicePicks, tfCard } from "../actions/splicePicks";
import { choiceOf, stepShown, type StepRef } from "../actions/steps";
import { turnShown } from "../actions/turnStart";
import { restoreSeen } from "../server/savesModel";
import { updateGameData } from "../../util/api/handler";
import { getOppositeHandler } from "../../util/api/opposite";
import { getHandler } from "../../util/api/gameLog";
import { updateActionLog } from "../../util/api/update";
import { poster } from "../../util/api/util";
import { ActionLog, Optional } from "../../util/types/types";
import { Actor, actorOf, groupKey, newestGroup } from "./logic";

// Upstream rebuilds these log entries from the event alone (revealObjective.ts,
// addTech.ts), so the actor also rides inside the event for them.
const EVENT_ONLY = new Set(["REVEAL_OBJECTIVE", "HIDE_OBJECTIVE", "REMOVE_TECH"]);
function withActor(e: GameUpdateData, actor: Actor) {
  const d = e as unknown as { action: string; event?: Record<string, unknown> };
  const own = { ...actor }; // a copy: `step` moves on with each save of the tap
  return (EVENT_ONLY.has(d.action) ? { ...d, actor: own, event: { ...d.event, actor: own } } : { ...d, actor: own }) as unknown as GameUpdateData;
}

// Where /play undoes an entry with something other than upstream's UNDO
// (src/fork/actions/agendaUndo.ts): a resolve that had riders or a hidden agenda,
// and the hidden agenda of a resolved Covert Legislation.
function undoInstead(e: ActionLogEntry<GameUpdateData>, group: ActionLog, log: ActionLog): Optional<GameUpdateData> {
  if (e.data.action === "RESOLVE_AGENDA" && e.data.event.phase !== "ACTION") {
    // The turn before the resolve: entries back to the previous turn boundary.
    // This phone's copy of its own entry can carry the phone's timestamp, so match the agenda.
    const agendaId = e.data.event.agenda;
    const at = log.findIndex((x) => x.data.action === "RESOLVE_AGENDA" && x.data.event.agenda === agendaId);
    const before: ActionLog = [];
    for (const x of at < 0 ? [] : log.slice(at + 1)) {
      if (TURN_BOUNDARIES.includes(x.data.action)) break;
      before.push(x);
    }
    const turn = before.filter((x) => x.data.action === "PLAY_RIDER" || x.data.action === "SELECT_SUB_AGENDA").map((x) => ({ action: x.data.action, event: (x.data as { event?: unknown }).event }));
    if (!turn.length) return undefined;
    const { agenda, target, prevSpeaker } = e.data.event;
    return { action: "UNRESOLVE_AGENDA", event: { agenda, target, prevSpeaker, turn } } as unknown as GameUpdateData;
  }
  if (e.data.action !== "SELECT_SUB_AGENDA" || e.data.event.subAgenda === "None") return undefined;
  const resolve = group.find((x) => x.data.action === "RESOLVE_AGENDA" && x.data.event.agenda === "Covert Legislation");
  if (!resolve || resolve.data.action !== "RESOLVE_AGENDA") return undefined;
  return { action: "UNREVEAL_SUB_AGENDA", event: { subAgenda: e.data.event.subAgenda, target: resolve.data.event.target } } as unknown as GameUpdateData;
}

// What the phone saw when it was tapped, for the writes two phones tend to make
// together (the server refuses a write whose game has moved on).
function expectFor(e: GameUpdateData, state: GameState, log: ActionLog, agendas: Partial<Record<AgendaId, Agenda>>, cards: Partial<Record<StrategyCardId, StrategyCard>>, objectives: Partial<Record<ObjectiveId, Objective>>, game: StoredGameData, sent: GameUpdateData[], follow?: FactionId): Optional<Expect> {
  const turn: ActionLog = [];
  for (const x of log) { if (ACTION_TURN_BOUNDARIES.includes(x.data.action)) break; turn.push(x); }
  // The server's turn: since the last turn boundary (an action-phase turn in the action phase).
  const since = () => (state.phase === "ACTION" ? turn : [...getCurrentTurnLogEntries(log)].reverse());
  // The agenda this phone shows on the table (and not yet resolved): what a vote, a rider or a card on it belongs to.
  const agenda = () => { const on = onTable(since()); return on ? { agenda: on, ...(agendas[on]?.resolved ? {} : { unresolved: on }) } : undefined; };
  // The saves this phone shows that say exactly the same, and how many saves the game had: src/fork/actions/sameSave.ts.
  // From the phone's newest log, not a sheet's from when it opened: a second tap in an open sheet has seen the first.
  const newest = game.actionLog ?? log;
  const same = () => ({ same: shownSame(newest, e), seq: (game.sequenceNum ?? 0) + sent.length, top: newest[0] ? entryKey(newest[0]) : null, ...(showsTaken(newest, e) ? { takesBack: true } : {}) });
  switch (e.action) {
    case "ADVANCE_PHASE":
      return { phase: state.phase, round: state.round };
    case "END_TURN":
    case "PASS":
      return { phase: state.phase, active: state.activeplayer };
    case "SELECT_ACTION":
      // Changing the action (one is already shown) replaces it, so only the first pick is guarded.
      return { phase: state.phase, active: state.activeplayer, ...(turn.some((x) => x.data.action === "SELECT_ACTION") ? {} : { noAction: true }) };
    case "MARK_SECONDARY": {
      // A Follow/Skip that arrives after End turn must not land on the next player's card.
      const card = (turn.find((x) => x.data.action === "SELECT_ACTION")?.data as { event?: { action?: string } } | undefined)?.event?.action;
      return { phase: state.phase, active: state.activeplayer, ...(card ? { card, answer: { faction: e.event.faction, state: answerOf(log, e.event.faction), card } } : {}) };
    }
    case "JOIN_SPLICE":
    case "LEAVE_SPLICE": {
      // The splice's own switches: on or off for the answer the phone shows.
      const card = cardOf(log);
      if (card) return { answer: { faction: e.event.factionId, state: answerOf(log, e.event.factionId), card }, ...(showsTaken(newest, e) ? { takesBack: true } : {}) };
      break;
    }
    case "CAST_VOTES":
    case "PLAY_RIDER": {
      // The faction's vote (or the rider) as this phone shows it; another phone's newer one refuses this write.
      const ev = e.event as { faction?: string; rider?: string };
      const now = since().find((x) => x.data.action === e.action && (e.action === "CAST_VOTES"
        ? (x.data.event as { faction?: string }).faction === ev.faction : (x.data.event as { rider?: string }).rider === ev.rider));
      return { prior: now ? eventKey((now.data as { event?: unknown }).event) : null, ...agenda() };
    }
    case "UNPLAY_RIDER": {
      // The rider this phone means to take off: played again meanwhile, it stays.
      const now = since().find((x) => x.data.action === "PLAY_RIDER" && x.data.event.rider === e.event.rider);
      return { prior: now ? eventKey((now.data as { event?: unknown }).event) : null, ...same() };
    }
    case "REVEAL_AGENDA":
      // A second reveal, from a phone that still shows nothing on the table, would put two agendas there.
      return { agenda: onTable(since()) };
    case "START_VOTING":
      return { ...agenda(), ...(state.votingStarted ? {} : { noVoting: true }) };
    case "HIDE_AGENDA":
    case "SELECT_ELIGIBLE_OUTCOMES":
    case "PLAY_ACTION_CARD":
    case "PLAY_PROMISSORY_NOTE": {
      // With an agenda on the table these belong to it; with none only the rule below. A card in the action phase
      // never does: an Executive Order's agenda may be on the table and the card be about something else.
      const card = e.action === "PLAY_ACTION_CARD" || e.action === "PLAY_PROMISSORY_NOTE";
      return { ...(card && state.phase !== "AGENDA" ? {} : agenda()), ...same() };
    }
    case "REVEAL_OBJECTIVE":
      // A reveal tapped in one phase that arrives after the game moved on is refused.
      // In the status phase also how many this phone shows revealed: two phones reveal different ones at once.
      // In setup too, where there are two to reveal: the guard refuses only a third there.
      return { phase: state.phase, round: state.round, ...(state.phase === "STATUS" || state.phase === "SETUP" ? { revealed: revealedIn(since()).length } : {}) };
    case "PLAY_COMPONENT":
      return { noComponent: true };
    case "SWAP_MAP_TILES": {
      // "Take back" sends a swap too: each names the swap the phone showed, or none.
      const now = since().find((x) => x.data.action === e.action);
      return { prior: now ? eventKey((now.data as { event?: unknown }).event) : null };
    }
    case "CHOOSE_EDICT":
      return { phase: state.phase, round: state.round, noEdict: true };
    case "GAIN_TF_CARD":
    case "ADD_TECH": {
      // From a follow sheet: the follow must still stand (saved just before this, or already shown).
      const card = e.action === "ADD_TECH" && follow === e.event.faction ? cardOf(log) : undefined;
      if (card) return { answer: { faction: follow!, state: "DONE", card } };
      const picks = splicePicks(since(), e);
      // Who the phone showed holding the card: nobody, or the player it is taken from.
      // And whether it showed the card face up in this turn's splice: put back meanwhile, it isn't there to take.
      const id = e.action === "GAIN_TF_CARD" ? tfCard(e.event).id : undefined;
      const faceUp = !!id && since().some((x) => x.data.action === "REVEAL_TF_CARD" && tfCard(x.data.event).id === id);
      if (e.action === "GAIN_TF_CARD") return { picks, owner: tfCard(e.event, game).owner ?? null, ...(faceUp ? { faceUp } : {}) };
      if (picks !== undefined) return { picks };
      break;
    }
    case "GAIN_RELIC":
      // Who the phone showed holding the relic: given to two players at once, it goes to the first.
      return { owner: game.relics?.[e.event.relic]?.owner ?? null, ...same() };
    case "START_COMBAT":
      return { noCombat: true };
    case "END_COMBAT":
      return { openCombat: true };
    case "SCORE_OBJECTIVE":
    case "UNSCORE_OBJECTIVE": {
      // Less the ones this tap has just taken back itself: a Support for the Throne moved to the player who already has it.
      const { objective, faction, key } = e.event;
      const mine = sent.filter((x) => x.action === "UNSCORE_OBJECTIVE" && x.event.objective === objective && x.event.faction === faction && x.event.key === key);
      return { scored: timesScored(objectives[objective], e.event) - mine.length };
    }
    case "SWAP_STRATEGY_CARDS":
      // The same swap from two phones would swap the cards back.
      // And in the phase it was tapped in: the next phase has worked out who is up from the cards as they were.
      return { phase: state.phase, round: state.round, holders: Object.fromEntries([e.event.cardOne, e.event.cardTwo].map((id) => [id, cards[id]?.faction ?? "None"])) };
    case "UNPASS":
      // Unpass puts that player up: after the action phase it would put them up in the wrong phase.
      return { phase: state.phase, round: state.round, ...same() };
    case "RESOLVE_AGENDA":
      // The agenda number moves on in the agenda phase; an Executive Order's doesn't, so also the
      // agenda the phone showed unresolved (a law shown already resolved can be resolved again).
      // And the votes the phone showed: the outcome it sends was worked out from those.
      return { phase: state.phase, agendaNum: state.agendaNum, ...(agendas[e.event.agenda]?.resolved ? {} : { unresolved: e.event.agenda }), votes: votesIn(since()) };
  }
  // Every save with no guard of its own: the same one from another phone that this phone hasn't shown yet is refused.
  return same();
}

// Saves that only open the next step of an action: a phone helping with it stays until that step is saved.
const OPENS_NEXT_STEP = new Set(["SELECT_ACTION", "UNSELECT_ACTION", "PLAY_COMPONENT", "UNPLAY_COMPONENT", "SELECT_FACTION", "SELECT_SUB_COMPONENT",
  "REVEAL_AGENDA", "HIDE_AGENDA", "SELECT_ELIGIBLE_OUTCOMES", // Executive Order, up to its vote
  "PURGE_TECH", "UNPURGE_TECH", "REMOVE_TECH", "LOSE_TF_CARD"]); // Vaults of the Heir, Ta Zern, Divert Funding, Mutate: give one up first, then gain

// How long the same tap counts as a retry of the one that got no answer, not as a new one.
const RETRY_MS = 60_000;
// A connection that is up but dead never answers: give up on a save, or on a look at the server's log, after this
// long (a save gets the time the server needs to retry a busy game). "Saving" shows once a save is slow.
const SAVE_MS = 20_000, LOOK_MS = 5_000, SLOW_MS = 2_500;
const within = <T,>(ms: number, answer: Promise<T>) => Promise.race([answer, new Promise<never>((_, no) => setTimeout(() => no(new Error("no answer")), ms))]);
const NEWEST = 10; // how many of the server's newest entries a save or an undo looks at

// Upstream's useDataUpdate (src/util/api/dataUpdate.ts), but a refused write
// says why: the server's 409 (src/fork/server/guard.ts) names what changed.
type Sent = { ok: true } | { ok: false; conflict?: string };
function useCheckedUpdate() {
  const databaseFns = use(DatabaseFnsContext);
  return async (data: GameUpdateData): Promise<Sent> => {
    const now = Date.now();
    const gameTime: number = databaseFns.getValue("timers.game") ?? 0;
    const gameId = databaseFns.getValue("gameId");
    if (!gameId || databaseFns.getValue("viewOnly")) return { ok: false };
    const sent = fetch(`/api/${gameId}/dataUpdate`, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify({ ...data, timestamp: now, gameTime }), signal: AbortSignal.timeout(SAVE_MS) });
    try {
      databaseFns.update((stored) => {
        markLatvinia(stored, data); // as the server is about to
        markHandover(stored, data);
        const handler = getHandler(stored, data);
        if (!handler || !handler.validate()) return stored;
        updateGameData(stored, handler.getUpdates());
        updateActionLog(stored, handler, now, stored.timers?.game ?? 0);
        if (stored.timers) stored.timers.paused = false;
        return stored;
      }, "CLIENT");
    } catch { databaseFns.reset(); } // an event upstream's handler can't take: the server's answer decides
    try {
      const res = await sent;
      if (res.status === 200) return { ok: true };
      const body = await res.json().catch(() => ({}));
      databaseFns.reset();
      // This very save is on the server already (it was sent before, and only its answer was slow or lost).
      if (res.status === 409 && body?.message === SAVED_ALREADY) return { ok: true };
      return { ok: false, conflict: res.status === 409 && typeof body?.message === "string" ? body.message : undefined };
    } catch {
      databaseFns.reset();
      return { ok: false };
    }
  };
}

// Upstream's useUndo (src/util/api/undo.ts), with the server time of the entry
// it means to undo, so two phones undoing at once undo it once.
function useCheckedUndo() {
  const databaseFns = use(DatabaseFnsContext);
  return async (gameId: string, newest: number) => {
    const now = Date.now();
    const gameTime: number = databaseFns.getValue("timers.game") ?? 0;
    const updatePromise = poster(`/api/${gameId}/dataUpdate`, { action: "UNDO", expect: { newest } }, now, gameTime);
    databaseFns.update((stored) => {
      const entry = (stored.actionLog ?? [])[0];
      const handler = entry ? getOppositeHandler(stored, entry.data) : undefined;
      if (!handler || !handler.validate()) return stored;
      updateGameData(stored, handler.getUpdates());
      updateActionLog(stored, handler, now, stored.timers?.game ?? 0);
      if (stored.timers) stored.timers.paused = false;
      return stored;
    }, "CLIENT");
    try {
      return await within(SAVE_MS, updatePromise);
    } catch {
      databaseFns.reset();
    }
  };
}

// `follow`: the player a follow sheet answers for, so its technology is refused if they skipped meanwhile.
export type Seen = { state: GameState; log: ActionLog; agendas: Partial<Record<AgendaId, Agenda>>; follow?: FactionId };

// `waiting`: a stand-in shown while another save is running. `as`: the player this phone just saved it for.
// `head`: a first line in bold. A refused save has one, so what was tapped ("Creuss ended their turn") can't
// read as done; that comes after the reason, in quotes. `saved`: a good save.
export interface Toast { id: number; head?: string; text: string; saved?: boolean; undo?: boolean; tone?: "error"; waiting?: boolean; as?: FactionId }

// `locked` runs instead of a write while the game is view-only (it has a password
// this device hasn't entered); /play opens its password sheet. `asks`: what a good save's message adds about a card
// that should perhaps change hands because of it (handover.ts marks the events as they are saved).
export function useWrite(seat: Optional<FactionId>, describe: (entries: ActionLog) => string, table = false, locked?: () => void, asks?: (events: GameUpdateData[]) => string) {
  const dataUpdate = useDataUpdate();
  const send = useCheckedUpdate();
  const undo = useCheckedUndo();
  const state = useGameState();
  const gameId = useGameId();
  const viewOnly = useViewOnly();
  const log = useActionLog();
  const agendas = useAgendas();
  const cards = useStrategyCards();
  const objectives = useObjectives();
  const sequenceNum = useGameDataValue<number>("sequenceNum", 0);
  const tfCards = { abilities: useAbilities(), genomes: useGenomes(), paradigms: useParadigms(), upgrades: useUpgrades(), relics: useRelics(), actionLog: log, sequenceNum } as unknown as StoredGameData; // what expectFor reads of the game: tfCard()'s, who holds a relic, the newest log, the save count
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [toast, setToast] = useState<Optional<Toast>>();
  // Who the last good save was for, apart from the toast: a tap that came too early rewrites that one.
  const [savedFor, setSavedFor] = useState<{ as?: FactionId; more?: boolean }>();
  const lastId = useRef<Optional<string>>(undefined);
  const ownLine = useRef(false); // the server's log has the last good save as its newest action
  const partial = useRef<Optional<{ key: string; done: number; id: string; at: number }>>(undefined);
  const saving = useRef<Optional<string>>(undefined); // the save under way
  const ids = useRef(new Set<string>()); // the actor ids of this phone's saves
  const putBack = useRef<Optional<Parameters<typeof write>>>(undefined); // what Undo in the message saves instead (undoWith)
  const missed = useRef<Optional<string>>(undefined); // another change tapped while it ran

  const show = (t: Omit<Toast, "id">) => setToast({ ...t, id: Date.now() });
  const refuse = () => (locked ? locked() : show({ text: "This game has a password. Enter it to make changes.", tone: "error" }));

  // One save at a time. Buttons grey out meanwhile, but a switch or a key doesn't, so a tap that comes
  // too early is named, now and again once the save is done, and never dropped in silence.
  const tooEarly = (label: string) => {
    missed.current = label;
    show({ head: "Not saved yet.", text: `The last change is still saving. Tap this again in a moment: “${label}”.`, tone: "error", waiting: true });
  };
  const finish = () => {
    busy.current = false;
    saving.current = undefined;
    setPending(false);
    const late = missed.current;
    missed.current = undefined;
    if (late) setToast((shown) => {
      const t = shown?.waiting ? undefined : shown; // how the save itself went
      return { id: Date.now(), tone: "error", undo: t?.undo, ...(t?.head
        ? { head: t.head, text: `${t.text} “${late}” was tapped while that was still saving, so it isn't saved either.` }
        : { head: "Not saved. Tap it again.", text: `“${late}” was tapped while the last change was still saving.${t ? ` ${t.saved ? "Saved: " : ""}${t.text.replace(/\.$/, "")}.` : ""}` }) };
    });
  };

  // What this phone shows now, for a sheet to keep from when it opened (`seen` in write()): its
  // writes then say what the phone showed when the sheet opened, not when it was tapped.
  const seen = (): Seen => ({ state, log, agendas });

  // `inTurn`: these events belong to the turn on screen, so each also says which turn that was and
  // the server refuses it in any other. (ADVANCE_PHASE has its own: phase and round.)
  // `step`: see choose() below.
  async function write(events: GameUpdateData[], label: string, as?: FactionId, opened?: Seen, inTurn?: boolean, step?: StepRef) {
    if (viewOnly) {
      refuse();
      return false;
    }
    const key = JSON.stringify([events, label, as ?? null]);
    if (busy.current) {
      if (key !== saving.current) tooEarly(label); // not a second tap on the same button
      return false;
    }
    busy.current = true;
    saving.current = key;
    setPending(true);
    const slow = setTimeout(() => show({ text: "Saving…", waiting: true }), SLOW_MS);
    try {
      return await save(events, label, key, as, opened, inTurn, step);
    } catch {
      show({ head: "Not saved.", text: `Something went wrong on this phone. Check the screen and try again. You tapped: “${label}”.`, tone: "error" });
      return false;
    } finally {
      clearTimeout(slow);
      finish();
    }
  }

  // A save for a step with one choice, named by the screen that offers it (src/fork/actions/steps.ts): if another
  // phone made that choice and this one hadn't shown it, the save is refused and says what was recorded.
  // write() names none, and is never refused for it: correction tools and take-backs.
  const choose = (step: StepRef, events: GameUpdateData[], label: string, as?: FactionId, opened?: Seen, inTurn?: boolean) => write(events, label, as, opened, inTurn, step);

  async function save(events: GameUpdateData[], label: string, key: string, as?: FactionId, opened?: Seen, inTurn?: boolean, step?: StepRef) {
    // The same tap again after a lost connection sends only the steps the server doesn't have, with the
    // same actor: a step whose answer was lost may have saved anyway. Steps someone undid since go again.
    let from = 0;
    // Unlike any other tap's, also another phone's in the same millisecond: the server takes a save with an id and step it has for a repeat.
    let id = `${seat ?? "nobody"}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    const half = partial.current;
    partial.current = undefined;
    if (half && half.key === key && Date.now() - half.at < RETRY_MS) {
      try {
        const there = (await serverNewest()).filter((e) => actorOf(e)?.id === half.id).length;
        // The same id either way: a save of the first try that is only slow is then the same save to the server, not a second one.
        id = half.id;
        if (there) from = Math.min(events.length, Math.max(half.done, there));
      } catch {
        // Can't check, so it isn't sent: it might be saved twice.
        partial.current = half;
        show({ head: "Not saved. No connection.", text: `Check the connection, then tap it again. You tapped: “${label}”.`, tone: "error" });
        return false;
      }
    }
    ids.current.add(id);
    putBack.current = undefined;
    const choice = step ? choiceOf(step) : undefined;
    const actor: Actor & { step?: number } = { seat, as: as && as !== seat ? as : undefined, id, ...(table ? { table: true } : {}), ...(choice ? { choice } : {}) };
    let ok = true;
    let conflict: Optional<string>;
    let done = from;
    let replaced = false; // a vote or rider that stood before this one
    // A tie-break or hidden agenda sent with a resolve belongs to that agenda, and is refused with it.
    // So does the repeal of the law Miscount Disclosed sends back (src/fork/actions/sentBack.ts).
    const resolve = events.find((e) => e.action === "RESOLVE_AGENDA");
    // Joining or leaving a splice belongs to the answer it is sent with, and is refused with it too.
    const answer = events.find((e) => e.action === "MARK_SECONDARY");
    for (const [step, event] of [...events.entries()].slice(from)) {
      actor.step = step; // which of the tap's saves this is (src/fork/actions/repeat.ts)
      const lead = event.action === "SPEAKER_TIE_BREAK" || event.action === "SELECT_SUB_AGENDA" || event.action === "REPEAL_AGENDA" ? resolve : event.action === "JOIN_SPLICE" || event.action === "LEAVE_SPLICE" ? answer : undefined;
      const own = expectFor(lead ?? event, opened?.state ?? state, opened?.log ?? log, opened?.agendas ?? agendas, cards, objectives, tfCards, events.slice(from, done), opened?.follow);
      replaced ||= (event.action === "CAST_VOTES" || event.action === "PLAY_RIDER") && !!own?.prior;
      // With a step named: the saves for that choice this phone's newest log shows (not a sheet's from when it opened).
      const named = choice ? { ...own, step: { ...stepShown(log, choice, sequenceNum + done - from), ...askedBy(log, choice) } } : own;
      const expect = inTurn && event.action !== "ADVANCE_PHASE" ? { turn: turnShown(opened?.state ?? state, opened?.log ?? log), ...named } : named;
      // `restored`: the restore this screen (or the sheet, when it opened) shows; one from before a restore is refused (savesModel.ts).
      const res = await send(withActor({ ...event, ...(expect ? { expect } : {}), restored: restoreSeen(opened?.state ?? state) } as unknown as GameUpdateData, actor));
      if (!res.ok) { ok = false; conflict = res.conflict; break; }
      done++;
    }
    if (ok) {
      // Some writes cancel an earlier entry instead of adding one (taking back a
      // tech or an objective scored this turn, "Back to the game"). Offer Undo only
      // if the server's newest action is this one, whole: with another phone's save in the middle Undo would take
      // back half of it, and a changed vote replaced an entry Undo can't bring back.
      let undoable = !replaced;
      ownLine.current = false;
      try {
        const group = newestGroup(await serverNewest());
        undoable &&= groupKey(group) === actor.id && group.length >= Math.min(events.length, NEWEST);
        ownLine.current = undoable;
      } catch { /* offline: keep Undo; it re-checks */ }
      lastId.current = undoable ? actor.id : undefined;
      show({ text: label + (asks?.(events) ?? ""), saved: true, as: table ? undefined : actor.as, undo: undoable });
      setSavedFor({ as: actor.as, more: events.every((e) => OPENS_NEXT_STEP.has(e.action)
        && (e.action !== "LOSE_TF_CARD" || e.event.faction === actor.as)) }); // Genophage discards another player's card, and is done
      return true;
    }
    // After a lost connection the same tap finishes it; after a refusal (the game moved on) it
    // isn't offered: a retry would act on the new state.
    if (!conflict) partial.current = { key, done, id: actor.id, at: Date.now() };
    if (done > 0) {
      // Part of the tap saved: say which part.
      const plain = (list: GameUpdateData[]) => list.map((e) => e.action.toLowerCase().replace(/_/g, " ")).join(", ");
      const steps = (list: GameUpdateData[]) => {
        try {
          const said = describe(list.map((e) => ({ timestampMillis: 0, data: withActor(e, actor) })) as ActionLog);
          return said === "the last change" ? plain(list) : said; // describe()'s word for steps with no log sentence
        } catch { return plain(list); }
      };
      show({ head: "Only partly saved.", text: `Saved: ${steps(events.slice(0, done))}. Not saved: ${steps(events.slice(done))}${conflict ? ` (${conflict}). Check the screen; Undo or fix the saved part by hand if it no longer applies.` : ". Tap it again to save the rest; the saved part won't be repeated."} You tapped: “${label}”.`, tone: "error" });
    } else {
      show({ ...(conflict
        ? { head: "Not saved. Someone was first.", text: `Now: ${conflict}. You tapped: “${label}”. Only tap it again if it still applies.` }
        : { head: "Not saved.", text: `The connection dropped, or someone did it first. Check the screen, then tap it again. You tapped: “${label}”.` }), tone: "error" });
    }
    return false;
  }

  // The newest entries as the server has them. Upstream's UNDO removes the
  // server's newest entry, which can be newer than what this phone has shown.
  async function serverNewest(): Promise<ActionLog> {
    return (await serverNewestWithTimes()).entries;
  }
  async function serverNewestWithTimes() {
    const look = getDocsFromServer(query(collection(DBConnection.get(), "games", gameId, "actionLog"), orderBy("timestampMillis", "desc"), limit(NEWEST)));
    const snap = await within(LOOK_MS, look);
    const fresh = snap.docs.map((d) => d.data() as ActionLogEntry<GameUpdateData>);
    // Prefer the store's copies, which other helpers (whose turn it was) know;
    // `times` keeps the server's own times, which a store copy may not have.
    return { entries: fresh.map((e) => log.find((l) => l.timestampMillis === e.timestampMillis && l.data.action === e.data.action) ?? e), times: fresh.map((e) => e.timestampMillis) };
  }

  // A take-back leaves no line in the log, so the newest one isn't it: after such a save, Undo in its message saves these events.
  // Not where that save did leave a line that Undo can take back.
  const undoWith = (...tap: Parameters<typeof write>) => { if (ownLine.current) return; putBack.current = tap; setToast((t) => (t?.saved ? { ...t, undo: true } : t)); };

  // Undo this phone's last action (from the toast), or the action a button was
  // drawn with (`shown`, from groupKey). Only if it is still the server's newest
  // action; otherwise say what the newest action is and leave it.
  async function undoNewest(shown?: string) {
    if (!shown && putBack.current) { await write(...putBack.current); return; }
    const target = shown ?? lastId.current;
    if (viewOnly) { refuse(); return; }
    if (!target) return;
    if (busy.current) { tooEarly("Undo"); return; }
    busy.current = true;
    setPending(true);
    try {
      let group: ActionLog;
      let times: number[];
      let newest: Awaited<ReturnType<typeof serverNewestWithTimes>>;
      try {
        newest = await serverNewestWithTimes();
        group = newestGroup(newest.entries);
        times = newest.times;
      } catch {
        show({ text: "Couldn't check the game for newer changes, so nothing was undone. Try again.", tone: "error" });
        return;
      }
      if (!group.length) return;
      if (groupKey(group) !== target) {
        show({ text: `Someone acted since. Newest: ${describe(group)}` });
        return "someone-else" as const;
      }
      for (const [i, e] of group.entries()) {
        const instead = undoInstead(e, group, log);
        // times[i] is the server time of e, the server's newest entry by now (the ones before it are undone).
        const res = instead ? await within(SAVE_MS, dataUpdate({ ...instead, expect: { newest: times[i]! } } as unknown as GameUpdateData)) : await undo(gameId, times[i]!);
        if (res === undefined) {
          show({ text: "Not undone: someone may have just undone it, or the connection dropped. Check the log.", tone: "error" });
          return;
        }
      }
      if (target === lastId.current) lastId.current = undefined;
      const rest = !!actorOf(group[0]!)?.id && newest.entries.slice(group.length).some((e) => actorOf(e)?.id === target);
      show({ text: `Undid: ${describe(group)}${rest ? ". The rest of that tap is still saved, under someone else's change; it's in the Log" : ""}` });
    } catch {
      show({ text: "Not undone: something went wrong, or the connection dropped. Check the log.", tone: "error" });
    } finally {
      finish();
    }
  }

  // Whether this phone saved that entry (a refused save leaves none).
  const saidHere = (e: ActionLogEntry<GameUpdateData>) => ids.current.has(actorOf(e)?.id ?? "");

  return { write, choose, undoWith, undoNewest, pending, toast, setToast, seen, savedFor, saidHere };
}
