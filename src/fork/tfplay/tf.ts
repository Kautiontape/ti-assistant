// Twilight's Fall rules /play needs that upstream keeps inside its components.
// Each copy names its source.
import { getActionCardTargets, getGainedTFCards, getLogEntries, getRevealedTFCards, getSpliceParticipants, wasGenomeUsed } from "../../util/actionLog";
import { Events } from "../../util/api/events";
import { ActionLog, Optional } from "../../util/types/types";

export const isTwilightsFall = (options: Options) => options.expansions.includes("TWILIGHTS FALL");

export type SpliceType = "ABILITY" | "GENOME" | "UNIT_UPGRADE";
export type TfType = SpliceType | "PARADIGM";
export const TYPE_NAMES: Record<TfType, { one: string; many: string }> = {
  ABILITY: { one: "ability", many: "abilities" },
  GENOME: { one: "genome", many: "genomes" },
  UNIT_UPGRADE: { one: "unit upgrade", many: "unit upgrades" },
  PARADIGM: { one: "paradigm", many: "paradigms" },
};

// Setup step 13, the inaugural splice (Twilight's Fall rulebook): each player
// drafts 3 abilities, 2 unit upgrades and 2 genomes face down, then keeps 2
// abilities, 1 unit upgrade and 1 genome; a King technology may be taken
// instead of a card. As upstream's canGainMoreCards (GainSplicedCard.tsx) with
// InauguralSplice.tsx's targets: done at 4, techs counting toward it; here
// each type counts only up to its target.
export const INAUGURAL_KEEP: Record<SpliceType, number> = { ABILITY: 2, UNIT_UPGRADE: 1, GENOME: 1 };
export function inauguralProgress(counts: Partial<Record<SpliceType, number>>, techs: number) {
  const types = Object.keys(INAUGURAL_KEEP) as SpliceType[];
  const target = types.reduce((n, t) => n + INAUGURAL_KEEP[t], 0);
  const kept = types.reduce((n, t) => n + Math.min(counts[t] ?? 0, INAUGURAL_KEEP[t]), 0);
  const left = Math.max(0, target - kept - techs);
  return { done: left === 0, left };
}

// The strategy cards that start a splice, and its type.
export const SPLICE_CARDS: Partial<Record<string, SpliceType>> = { Noctis: "GENOME", Calamitas: "UNIT_UPGRADE", Magus: "ABILITY" };

// Following Noctis, Calamitas or Magus joins the splice; reopening the
// secondary leaves it (upstream's AllSecondaries in StrategicActions/Noctis.tsx).
// Calamitas' follower may use PRODUCTION in their home system instead of the
// splice (upstream: a "Participate" toggle per follower in Calamitas.tsx); that
// follower switches the splice off in the splice sheet or splice card before
// cards are turned up. Assumed decision (G27, nobody to ask): most followers
// splice, so joining on follow saves the common case a tap.
const JOIN_ON_FOLLOW = new Set(["Noctis", "Calamitas", "Magus"]);
export function followEvents(card: string, faction: FactionId): GameUpdateData[] {
  return [...(JOIN_ON_FOLLOW.has(card) ? [Events.JoinSpliceEvent(faction)] : []), Events.MarkSecondaryEvent(faction, "DONE")];
}
export function reopenEvents(card: string, faction: FactionId, joined: boolean): GameUpdateData[] {
  return [...(JOIN_ON_FOLLOW.has(card) && joined ? [Events.LeaveSpliceEvent(faction)] : []), Events.MarkSecondaryEvent(faction, "PENDING")];
}

export type CardEvent = AbilityEvent | GenomeEvent | ParadigmEvent | UpgradeEvent;
export function cardId(e: CardEvent): string {
  switch (e.type) {
    case "ABILITY": return e.ability;
    case "GENOME": return e.genome;
    case "PARADIGM": return e.paradigm;
    case "UNIT_UPGRADE": return e.upgrade;
  }
}
export function cardEvent(type: TfType, id: string): CardEvent {
  switch (type) {
    case "ABILITY": return { type, ability: id as TFAbilityId };
    case "GENOME": return { type, genome: id as TFGenomeId };
    case "PARADIGM": return { type, paradigm: id as TFParadigmId };
    case "UNIT_UPGRADE": return { type, upgrade: id as TFUnitUpgradeId };
  }
}

export interface SpliceState {
  participants: FactionId[]; // everyone in the splice, the initiator first (always listed; use `extra` for Magus)
  extra: boolean; // Magus' extra card: upstream records it as the initiator joining (JOIN_SPLICE); they pick first and again last
  left: FactionId[]; // who still has a pick to make, in order (Thieve's thief last)
  pickers: FactionId[]; // pick order
  current?: FactionId; // who picks now
  revealed: string[]; // cards turned face up, in order
  takenBy: Record<string, FactionId>;
  techs: { faction: FactionId; tech: TechId }[]; // King technologies taken instead of a card
  total: number; // cards to reveal
  engineer: boolean;
  reverse: boolean;
  genome: boolean; // Research Genome was used: 3 more cards
  thief?: FactionId; // Thieve was played for this player (they pick after everyone)
  finished: boolean; // every regular pick is made (Thieve may follow)
}

// Upstream's SpliceModalContent (src/components/Splice/SpliceModal.tsx): reveal
// participants + 2 cards (2 more with Engineer, 3 more with Research Genome);
// the initiator picks first, then the others counter-clockwise (clockwise after
// Reverse). With Magus' extra card the initiator also joins: one more card is
// turned up, and after everyone has picked it passes back to them for another. `speakerOrder` is useOrderedFactionIds("SPEAKER", undefined, initiator).
export function spliceState(currentTurn: ActionLog, type: SpliceType, initiator: FactionId, speakerOrder: FactionId[], allPlayers: boolean): SpliceState {
  let joined = new Set(getSpliceParticipants(currentTurn));
  if (allPlayers) { joined = new Set(speakerOrder); joined.delete(initiator); }
  const reverse = getActionCardTargets(currentTurn, "Reverse").length > 0;
  const engineer = getActionCardTargets(currentTurn, "Engineer").length > 0;
  const genome = wasGenomeUsed(currentTurn, "Research Genome");
  const local = [...speakerOrder];
  local.shift();
  if (!reverse) local.reverse();
  local.unshift(initiator);
  const revealedEntries = getRevealedTFCards(currentTurn).filter((e) => e.data.event.type === type);
  const gained = getGainedTFCards(currentTurn).filter((e) => e.data.event.type === type);
  const techs = getLogEntries<AddTechData>(currentTurn, "ADD_TECH").map((e) => ({ faction: e.data.event.faction, tech: e.data.event.tech }));
  const index = gained.length + techs.length;
  const total = joined.size + 2 + (engineer && index === 0 ? 2 : 0) + (genome ? 3 : 0);
  const extra = joined.has(initiator);
  const pickers = [initiator, ...local.filter((id) => joined.has(id))];
  if (extra) { pickers.shift(); pickers.push(initiator); }
  // Thieve: after the last pick, the thief takes one more card. Upstream keeps
  // offering the thief the pick; here it ends after their one card.
  const thieve = allPlayers ? undefined : getActionCardTargets(currentTurn, "Thieve")[0];
  const thief = thieve && thieve !== "None" ? (thieve as FactionId) : undefined;
  const takenBy: Record<string, FactionId> = {};
  for (const e of gained) takenBy[cardId(e.data.event)] = e.data.event.faction;
  return {
    participants: [initiator, ...local.filter((id) => joined.has(id) && id !== initiator)], extra,
    left: [...pickers, ...(thief ? [thief] : [])].slice(index),
    pickers, current: pickers[index] ?? (index === pickers.length ? thief : undefined), revealed: revealedEntries.map((e) => cardId(e.data.event)), takenBy, techs, total, engineer, reverse,
    genome, thief, finished: index >= pickers.length,
  };
}

// Cards each player gained in a window of the log, by type.
export function gainedIn(log: ActionLog, faction: FactionId) {
  return getGainedTFCards(log).filter((e) => e.data.event.faction === faction).map((e) => ({ type: e.data.event.type as TfType, id: cardId(e.data.event) }));
}

// The unit upgrade `faction` would lose by gaining upgrade `id`: a faction keeps
// one upgrade per unit type, so gaining another with the same unitType drops the
// one they hold (upstream's GainTFCardHandler, src/util/model/gainTFCard.ts, prevUpgrade).
export function replacedUpgrade(upgrades: Partial<Record<string, { id: string; name: string; owner?: FactionId; unitType?: string }>>, faction: FactionId, id: string): Optional<{ id: string; name: string; unit: string }> {
  const unitType = upgrades[id]?.unitType;
  if (!unitType) return;
  const prev = Object.values(upgrades).find((u) => !!u && u.id !== id && u.owner === faction && u.unitType === unitType);
  return prev ? { id: prev.id, name: prev.name, unit: unitType.toLowerCase() } : undefined;
}

export const ownerOf = (cards: Partial<Record<string, { owner?: FactionId }>>, id: string): Optional<FactionId> => cards[id]?.owner;

// Card and edict names by id, filled by useRegisterTfNames (TfThings.tsx) so log
// sentences read "E-Res Siphons", not the internal id "ERes Siphons".
export const tfNames = new Map<string, string>();
const nm = (id: string) => tfNames.get(id) ?? id;

// Log sentences for Twilight's Fall actions, after the player's name (/play's
// sentence() in src/fork/play/logic.ts falls back to this). Card ids are names.
export function tfSentence(data: GameUpdateData, name: (id: string) => string): string | null {
  const ev = ((data as { event?: Record<string, unknown> }).event ?? {}) as Record<string, any>;
  switch (data.action) {
    case "GAIN_TF_CARD": return ev.prevFaction ? `took ${nm(cardId(ev as CardEvent))} from ${name(ev.prevFaction)}` : `gained ${nm(cardId(ev as CardEvent))}`;
    case "LOSE_TF_CARD": return `discarded ${nm(cardId(ev as CardEvent))}`;
    case "REVEAL_TF_CARD": return `${nm(cardId(ev as CardEvent))} turned up for a splice`;
    case "HIDE_TF_CARD": return `${nm(cardId(ev as CardEvent))} went back from the splice`;
    case "JOIN_SPLICE": return `${name(ev.factionId)} joined the splice`;
    case "LEAVE_SPLICE": return `${name(ev.factionId)} left the splice`;
    case "USE_GENOME": return `used ${nm(ev.genomeId)}`;
    case "UNDO_GENOME": return `took back ${nm(ev.genomeId)}`; // kept when USE_GENOME was an earlier turn
    case "CHOOSE_EDICT": return `resolved the edict ${nm(ev.edictId)}`;
    case "HIDE_EDICT": return `took back the edict ${nm(ev.edictId)}`;
    case "SET_TYRANT": return ev.newTyrant ? `${name(ev.newTyrant)} is the tyrant` : "Nobody is the tyrant";
    case "CHOOSE_TF_FACTION": return ev.subFaction ? `${name(ev.factionId)} uses ${ev.type === "Planet" ? `the ${ev.subFaction} home system` : `the ${ev.subFaction} starting units`}` : null;
    default: return null;
  }
}
