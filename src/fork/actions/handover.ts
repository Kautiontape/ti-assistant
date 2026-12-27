// The cards that change hands, with their point, when something happens on the board: Support for the Throne,
// Shard of the Throne (a relic, and in a base game a law) and the law The Crown of Emphidia. The app sees some of
// it happen and never moves the card by itself: it asks, and a person taps (play/Handovers.tsx).
//
// Whether something calls for the question is worked out once, by the server, when the save is made (seam S25), and
// written into its log entry (`hands`). Nothing else is stored: what is still open is read from the log
// (openHandovers), so Undo, a restore and a replay have the question exactly when they have the entry. An entry from
// before this has no `hands`, so an older game never asks about what already happened in it.
//
// It reads only what every phone already has: who holds the cards on the table, whose planet it was, and the log.
import { createIntl, createIntlCache } from "react-intl";
import { buildAttachments, buildPlanets } from "../../data/GameData";
import { ACTION_TURN_BOUNDARIES, TURN_BOUNDARIES } from "../../util/api/actionLog";
import { applyPlanetAttachments } from "../../util/planets";
import type { ActionLog } from "../../util/types/types";
import { LogOnlyHandler } from "./combat";
import { tapOf } from "./repeat";
import { entryKey } from "./sameSave";

const SUPPORT = "Support for the Throne", SHARD = "Shard of the Throne", CROWN = "The Crown of Emphidia";
type Entry = ActionLogEntry<GameUpdateData>;
// Who has the cards on the table: the same fields in the stored game and in what a phone shows.
export type Table = {
  objectives?: Partial<Record<ObjectiveId, { scorers?: FactionId[]; keyedScorers?: Partial<Record<FactionId, FactionId[]>> }>>;
  relics?: Partial<Record<RelicId, { owner?: FactionId; state?: string }>>;
};

// Support for the Throne is one card for each player who gave theirs; it goes back to that player (`to`).
export const handKey = (h: Handover) => `${h.card}|${h.from}|${h.to}`;
const sameCard = (a: Handover, b: Handover) => a.card === b.card && (a.card !== SUPPORT || a.to === b.to);

const holds = (game: Table, h: Handover) => {
  if (h.card === SUPPORT) return !!game.objectives?.[SUPPORT]?.keyedScorers?.[h.to]?.includes(h.from);
  return h.law ? !!game.objectives?.[h.card]?.scorers?.includes(h.from) : game.relics?.[SHARD]?.owner === h.from && game.relics[SHARD].state !== "purged"; // a purged card keeps its owner
};
const nobodyHas = (game: Table, h: Handover) => (h.law ? !game.objectives?.[h.card]?.scorers?.length : !game.relics?.[SHARD]?.owner);

// ---------- when the save is made ----------

// Called by the server (the dataUpdate route), and by /play for its own screen until the answer is in. Whatever the
// request says about it is replaced.
export function markHandover(gameData: StoredGameData, data: GameUpdateData) {
  if (data.action !== "CLAIM_PLANET" && data.action !== "START_COMBAT" && data.action !== "END_COMBAT") return;
  delete data.event.hands;
  const hands = handsFor(gameData, data);
  if (hands.length) data.event.hands = hands;
}

function handsFor(gameData: StoredGameData, data: ClaimPlanetData | StartCombatData | EndCombatData): Handover[] {
  const turn: Entry[] = [];
  for (const e of gameData.actionLog ?? []) { if (ACTION_TURN_BOUNDARIES.includes(e.data.action)) break; turn.push(e); }
  const support = (by: FactionId, giver: FactionId): Handover[] => {
    const h: Handover = { card: SUPPORT, from: by, to: giver };
    // One attack can be a combat and then a planet or two: answered "Not this time", it isn't asked again that turn.
    const kept = turn.some(({ data: d }) => d.action === "KEEP_CARD" && handKey(keptBy(d.event)) === handKey(h));
    return holds(gameData, h) && !kept ? [h] : [];
  };
  const law = (card: "Shard of the Throne" | "The Crown of Emphidia", from: FactionId, to: FactionId): Handover[] => {
    const h: Handover = { card, law: true, from, to };
    return gameData.agendas?.[card]?.passed && holds(gameData, h) ? [h] : [];
  };
  const inGame = (id: string) => !!gameData.factions[id as FactionId];

  if (data.action === "START_COMBAT") return support(data.event.faction, data.event.defender);
  if (data.action === "END_COMBAT") {
    const { faction, defender, winner } = data.event;
    if (winner === "None" || !inGame(winner)) return [];
    return law(SHARD, winner === faction ? defender : faction, winner);
  }
  const { faction: by, planet: id } = data.event;
  // "Lose planet" and then the claim is the same capture in two taps.
  const lost = turn.find(({ data: d }) => d.action === "UNCLAIM_PLANET" && d.event.planet === id)?.data as UnclaimPlanetData | undefined;
  const from = gameData.planets[id]?.owner ?? lost?.event.faction;
  if (!from || from === by || !inGame(from) || !inGame(by)) return [];
  const shard: Handover = { card: SHARD, from, to: by };
  const relic = holds(gameData, shard);
  const crown = law(CROWN, from, by);
  if (!relic && !crown.length) return support(by, from);
  const intl = createIntl({ locale: "en" }, createIntlCache());
  const bare = buildPlanets(gameData, intl)[id];
  if (!bare) return support(by, from);
  const planet = applyPlanetAttachments(bare, buildAttachments(gameData, intl));
  const station = planet.attributes.includes("space-station"); // it isn't a planet
  const home = !!planet.home && !station && planet.faction === (gameData.factions[from]?.startswith?.planetFaction ?? from);
  return [...support(by, from), ...(relic && (home || planet.attributes.includes("legendary")) ? [shard] : []), ...(home ? crown : [])];
}

// ---------- what is still open ----------

export type OpenHandover = Handover & {
  entry: Entry; // what happened
  half?: boolean; // taken from the player who had it and not given yet (the connection dropped between the two)
};

const handsOf = (e: Entry): Handover[] => (e.data.action === "CLAIM_PLANET" || e.data.action === "START_COMBAT" || e.data.action === "END_COMBAT" ? e.data.event.hands ?? [] : []);
const keptBy = (ev: KeepCardEvent): Handover => ({ card: ev.card, from: ev.faction, to: ev.to });

// Whether this entry says the card left (`-1`) or came to (`1`) the player who had it when the question came up.
function moved(e: Entry, h: Handover): -1 | 0 | 1 {
  const d = e.data;
  if (d.action === "LOSE_RELIC" || d.action === "GAIN_RELIC") return !h.law && d.event.relic === h.card && d.event.faction === h.from ? (d.action === "LOSE_RELIC" ? -1 : 1) : 0;
  if (d.action === "PURGE_RELIC") return !h.law && d.event.relic === h.card ? -1 : 0;
  if (d.action === "UNSCORE_OBJECTIVE" || d.action === "SCORE_OBJECTIVE") {
    const its = d.event.objective === h.card && d.event.faction === h.from && (h.card === SUPPORT ? d.event.key === h.to : !!h.law);
    return !its ? 0 : d.action === "UNSCORE_OBJECTIVE" ? -1 : 1;
  }
  return (d.action === "REPEAL_AGENDA" || d.action === "RESOLVE_AGENDA") && h.law && d.event.agenda === h.card ? -1 : 0;
}

// The questions nobody has answered, newest first, one for each card and pair of players. `log` is newest first.
export function openHandovers(whole: ActionLog, game: Table): OpenHandover[] {
  const log = withoutPairs(whole);
  const out: OpenHandover[] = [];
  const done = new Set<string>(); // asked again since, or answered "Not this time"
  const later: Handover[] = []; // the cards of the newer questions, with who had them
  for (const [at, e] of log.entries()) {
    if (e.data.action === "KEEP_CARD") done.add(handKey(keptBy(e.data.event)));
    const hands = handsOf(e);
    for (const h of hands) {
      const key = handKey(h);
      // Somebody else had the card by a newer question: it changed hands since.
      if (done.has(key) || later.some((l) => sameCard(l, h) && l.from !== h.from)) continue;
      done.add(key);
      const since = log.slice(0, at), half = onItsWay(since, game, h);
      if (!half && (!holds(game, h) || left(since, h))) continue;
      out.push({ ...h, entry: e, ...(half ? { half } : {}) });
    }
    later.push(...hands);
  }
  return out;
}

// A card that comes and goes in one turn leaves no line in the log (upstream drops both), and what is below counts on that.
// Support for the Throne keeps both (seam S22), so its pairs are left out here: given back and given again in the same turn,
// as Undo in the message does on a weak connection, it is where it was, and so is the question.
function withoutPairs(log: ActionLog): ActionLog {
  const out = new Set<Entry>();
  let turn: Entry[] = []; // this turn's Support lines that nothing has cancelled yet
  for (const e of [...log].reverse()) {
    const d = e.data;
    if (TURN_BOUNDARIES.includes(d.action)) turn = [];
    if ((d.action !== "SCORE_OBJECTIVE" && d.action !== "UNSCORE_OBJECTIVE") || d.event.objective !== SUPPORT) continue;
    const was = turn.find(({ data: o }) => (o.action === "SCORE_OBJECTIVE" || o.action === "UNSCORE_OBJECTIVE") && o.action !== d.action && o.event.faction === d.event.faction && o.event.key === d.event.key);
    if (was) { out.add(e).add(was); turn = turn.filter((o) => o !== was); } else turn.push(e);
  }
  return out.size ? log.filter((e) => !out.has(e)) : log;
}

// Whether the give stopped half way: nobody has the card, and the last thing that happened to it is that this answer took
// it from the player who had it. (That line is missing if they had gained it in the same turn: upstream drops both.)
function onItsWay(since: ActionLog, game: Table, h: Handover) {
  if (h.card === SUPPORT || !nobodyHas(game, h)) return false;
  const last = since.find(({ data: d }) => (h.law
    ? ((d.action === "SCORE_OBJECTIVE" || d.action === "UNSCORE_OBJECTIVE") && d.event.objective === h.card) || ((d.action === "REPEAL_AGENDA" || d.action === "RESOLVE_AGENDA") && d.event.agenda === h.card)
    : (d.action === "GAIN_RELIC" || d.action === "LOSE_RELIC" || d.action === "PURGE_RELIC") && d.event.relic === h.card));
  return !last || (moved(last, h) === -1 && tapOf(last.data)?.choice === choiceFor(h));
}

// Whether the card left that player and came back since: given again, it isn't the card the question was about.
// Taken back in the same turn, a give leaves no line of its own (upstream drops both), and a new turn shows that.
function left(since: ActionLog, h: Handover) {
  const back = since.findIndex((e) => moved(e, h) === 1);
  return since.some((e) => moved(e, h) === -1) || (back >= 0 && since.slice(back).some((e) => TURN_BOUNDARIES.includes(e.data.action)));
}

// ---------- the answer ----------

// One question, one answer: the choice both answers are saved for (steps.ts, "hand-over").
const choiceFor = (h: Handover) => `hand-over:${handKey(h)}`;

// Whether an answer comes too late: the card isn't with that player any more. Said by the guard in these words.
export function answeredLate(gameData: StoredGameData, data: GameUpdateData): string | undefined {
  const gone = (who: string, card: string) => `${who} doesn't have ${card} any more`;
  if (data.action === "KEEP_CARD") {
    const h = { ...keptBy(data.event), law: data.event.law };
    if (data.event.nobody) return nobodyHas(gameData, h) ? undefined : `${h.card} is with a player again`;
    return holds(gameData, h) ? undefined : gone(h.from, h.card);
  }
  if (data.action !== "LOSE_RELIC" || data.event.relic !== SHARD || !tapOf(data)?.choice?.startsWith("hand-over:")) return undefined;
  return holds(gameData, { card: SHARD, from: data.event.faction, to: data.event.faction }) ? undefined : gone(data.event.faction, SHARD);
}
// Whether one of these entries is what the answer is about. The phone names the one it shows (`asked`, by its entryKey),
// and the guard looks whether that one is still there: it can have been undone meanwhile.
export const asksFor = (entries: Entry[], choice: string) => entries.some((e) => handsOf(e).some((h) => choiceFor(h) === choice));
export function askedBy(log: ActionLog, choice: string): { asked?: string } {
  const e = choice.startsWith("hand-over:") ? log.find((x) => asksFor([x], choice)) : undefined;
  return e ? { asked: entryKey(e) } : {};
}

// "Not this time": the card stays where it is. Only a line in the log, which puts the question away.
export class KeepCardHandler extends LogOnlyHandler<KeepCardData> {
  getActionLogAction(): ActionLogAction {
    return "IGNORE";
  }
}

// ---------- the words ----------

type NameOf = (id: string) => string;
const cardName = (h: Handover, name: NameOf) => (h.card === SUPPORT ? `${name(h.to)}'s Support for the Throne` : h.card === SHARD ? "the Shard of the Throne" : "The Crown of Emphidia");
export const askText = (h: Handover, name: NameOf) => (h.card === SUPPORT ? `Does ${name(h.from)} give back ${cardName(h, name)}?` : `Does ${name(h.to)} get ${cardName(h, name)}?`);
export const keptText = (ev: KeepCardEvent, name: NameOf) => (ev.nobody ? `left ${cardName(keptBy(ev), name)} with nobody` : `kept ${cardName(keptBy(ev), name)}`);
export const keepLabel = (ev: KeepCardEvent, name: NameOf) => (ev.nobody ? `${cardName(keptBy(ev), name).replace(/^the/, "The")} stays with nobody` : `${name(ev.faction)} keeps ${cardName(keptBy(ev), name)}`);
// The rule, as far as it bears on this, and what the point does.
export function ruleText(h: Handover, name: NameOf): string {
  if (h.card === SUPPORT) return `The card goes back when its holder activates a system with ${name(h.to)}'s units in it. If it does, ${name(h.from)} loses its point.`;
  const how = h.card === CROWN ? "takes a planet in its holder's home system" : h.law ? "wins a combat against its holder" : "takes a legendary planet or a home planet from its holder";
  return `The card goes to a player who ${how}. If it does, its point goes from ${name(h.from)} to ${name(h.to)}.`;
}
// The line for the phone that recorded it, after what it recorded.
export const askLine = (events: GameUpdateData[], name: NameOf) => {
  const hands = events.flatMap((data) => handsOf({ timestampMillis: 0, data } as Entry));
  return hands.length ? `. ${hands.map((h) => askText(h, name)).join(" ")} Answer on Now.` : "";
};
