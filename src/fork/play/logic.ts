// Pure helpers for the fork's /play screens. Upstream's rules stay upstream;
// these only read game data and the action log.
import { getActionCardTargets, getClaimedPlanets, getFactionVotes, getPlayedRiders, getPromissoryTargets } from "../../util/actionLog";
import { canResearchTech, getFactionPreReqs } from "../../util/techs";
import { ActionLog, Optional } from "../../util/types/types";
import { keptText } from "../actions/handover";
import { tfSentence } from "../tfplay/tf";
import { moreSentence, pointSuffix, type ManualPoints } from "./logText";

export type NameOf = (id: Optional<string>) => string;
type Entry = ActionLogEntry<GameUpdateData>;

// Who did this, recorded by the fork's write layer on every event it sends.
export interface Actor {
  seat?: FactionId; // the phone's seat, if any
  as?: FactionId; // the faction the action was for, when it isn't the seat's
  id: string; // shared by every entry of one action, for grouped undo
  table?: boolean; // sent from a shared screen ("Always show actions")
  choice?: string; // the one-choice step this was saved for (src/fork/actions/steps.ts)
}

export function actorOf(e: Optional<Entry>): Optional<Actor> {
  const d = e?.data as unknown as Optional<{ actor?: Actor; event?: { actor?: Actor } }>;
  return d?.actor ?? d?.event?.actor;
}

const TABLE_EVENTS = new Set(["REVEAL_OBJECTIVE", "REVEAL_AGENDA", "START_VOTING", "RESOLVE_AGENDA", "REPEAL_AGENDA", "HIDE_AGENDA", "ADVANCE_PHASE", "END_GAME", "CONTINUE_GAME", "SWAP_MAP_TILES"]);

// The faction an entry is about, if any. `turn` is whose turn the entry fell in
// (see turnOwners), for entries such as SELECT_ACTION that name no faction.
export function subjectOf(e: Entry, turn?: FactionId): Optional<FactionId> {
  const ev = ((e.data as { event?: Record<string, unknown> }).event ?? {}) as Record<string, string>;
  const actor = actorOf(e);
  if (e.data.action === "SET_SPEAKER") return ev.newSpeaker as FactionId;
  if (e.data.action === "ASSIGN_STRATEGY_CARD") return (ev.pickedBy ?? ev.assignedTo) as FactionId;
  // The event's own faction first: moving Support for the Throne is the giver's
  // action, but each entry is about the player who loses or gains it.
  const own = (ev.faction ?? ev.factionId) as Optional<FactionId>;
  if (own) return own;
  if (actor?.as) return actor.as;
  if (TABLE_EVENTS.has(e.data.action)) return undefined;
  // A phone acting for its own seat (an action card played out of turn, say)
  // names that seat; entries from upstream's screens fall back to whose turn it was.
  return (actor?.seat ?? turn) as Optional<FactionId>;
}

// Whose turn each action-phase entry fell in. Upstream replays the whole game to
// know this; walking the log newest first is enough, because END_TURN records the
// player whose turn it ended and the newest turn belongs to the active player.
export function turnOwners(log: ActionLog, activeplayer: Optional<string>, phase: string) {
  const owners = new WeakMap<Entry, FactionId>();
  const real = (id: Optional<string>) => (id && id !== "None" ? (id as FactionId) : undefined);
  let current = phase === "ACTION" ? real(activeplayer) : undefined;
  for (const e of log) {
    if (e.data.action === "ADVANCE_PHASE") { current = undefined; continue; }
    if (e.data.action === "END_TURN") current = real((e.data.event as { prevFaction?: string }).prevFaction);
    if (current) owners.set(e, current);
  }
  return owners;
}

// Action cards whose target is the player who played them, not someone they hit:
// upstream's vote tallies read these as the player (VoteBlock.tsx), and its splice
// records the initiator for Engineer and the thief for Thieve (SpliceModal.tsx).
// Card ids (plays record the id; these ids are also the English names).
export const TARGET_IS_PLAYER = new Set(["Distinguished Councilor", "Council Preserve", "Predictive Intelligence", "Engineer", "Thieve"]);

// One plain sentence per entry, without the subject; null for bookkeeping entries.
export function sentence(e: Entry, name: NameOf, isFaction: (id: string) => boolean): string | null {
  const ev = ((e.data as { event?: Record<string, unknown> }).event ?? {}) as Record<string, any>;
  const who = (id: string) => (isFaction(id) ? name(id) : id);
  switch (e.data.action) {
    case "SELECT_ACTION":
      if (ev.action === "Pass") return "passed";
      if (ev.action === "Tactical") return "took a tactical action";
      if (ev.action === "Component") return "took a component action";
      return `played ${ev.action}`;
    case "UNSELECT_ACTION": return `changed their mind about ${ev.action === "Tactical" || ev.action === "Component" ? `a ${String(ev.action).toLowerCase()} action` : ev.action}`;
    // The first to take Mecatol Rex gets the Custodians token's point (upstream's TacticalAction).
    case "CLAIM_PLANET": return `took control of ${ev.planet}${ev.prevOwner ? ` from ${name(ev.prevOwner)}` : ev.planet === "Mecatol Rex" && ev.custodians !== false ? " and the Custodians token (+1 point)" : ""}${pointSuffix(e.data, name)}`;
    case "UNCLAIM_PLANET": return `lost ${ev.planet}${pointSuffix(e.data, name)}`;
    case "ADD_ATTACHMENT": return `attached ${ev.attachment} to ${ev.planet}`;
    case "REMOVE_ATTACHMENT": return `removed ${ev.attachment} from ${ev.planet}`;
    case "ADD_TECH": return ev.researchAgreement ? `gained ${ev.tech} (Research Agreement)` : `researched ${ev.tech}`;
    case "REMOVE_TECH": return `removed ${ev.tech}`;
    case "SCORE_OBJECTIVE":
      return ev.objective === "Support for the Throne" && ev.key ? `received Support for the Throne from ${name(ev.key)}` : `scored ${ev.objective}`;
    case "UNSCORE_OBJECTIVE":
      return ev.objective === "Support for the Throne" && ev.key ? `lost ${name(ev.key)}'s Support for the Throne` : `took back ${ev.objective}`;
    case "REVEAL_OBJECTIVE": return `Objective revealed: ${ev.objective}`;
    case "CHOOSE_STARTING_TECH": return `chose ${ev.tech} as a starting technology`;
    case "CHOOSE_SUB_FACTION": return `took the ${ev.subFaction} home system`;
    case "ASSIGN_STRATEGY_CARD":
      return ev.pickedBy && ev.pickedBy !== ev.assignedTo ? `gave ${ev.id} to ${name(ev.assignedTo)}` : `picked ${ev.id}`;
    case "ADVANCE_PHASE": return ev.state?.phase ? `The ${String(ev.state.phase).toLowerCase()} phase ended` : "The game moved to the next phase";
    case "MARK_PRIMARY": return ev.completed ? "finished the primary" : null;
    case "MARK_SECONDARY": return ev.state === "DONE" ? "followed the secondary" : ev.state === "SKIPPED" ? "skipped the secondary" : null;
    case "SET_SPEAKER": return "became speaker";
    // Only Book of Latvinia has prevFaction: the speaker before it gave the token (actions/latvinia.ts).
    case "PLAY_COMPONENT": return `used ${ev.name}${ev.prevFaction ? ` and ${ev.prevFaction === ev.factionId ? "kept" : "took"} the speaker token` : ""}${pointSuffix(e.data, name)}`;
    case "GAIN_RELIC": return `gained ${ev.relic}${pointSuffix(e.data, name)}`;
    case "COMMIT_TO_EXPEDITION": return ev.factionId ? `committed to the ${EXPEDITION_NAMES[ev.expedition] ?? ev.expedition} expedition` : `took back the ${EXPEDITION_NAMES[ev.expedition] ?? ev.expedition} expedition`;
    case "REVEAL_AGENDA": return `Agenda revealed: ${ev.agenda}`;
    case "CAST_VOTES": {
      const n = (ev.votes ?? 0) + (ev.extraVotes ?? 0);
      return ev.votes ? `cast ${n} vote${n === 1 ? "" : "s"} for ${who(ev.target)}` : "abstained";
    }
    case "RESOLVE_AGENDA": {
      const paid = riderPayoutText((ev as { paid?: RiderPaid[] }).paid, who);
      return `${ev.agenda}: ${who(ev.target)}${pointSuffix(e.data, name)}${paid ? `; ${paid}` : ""}`;
    }
    case "REPEAL_AGENDA": return `Law repealed: ${ev.agenda}`;
    case "START_VOTING": return "Voting started";
    case "HIDE_AGENDA": return ev.veto ? `Agenda vetoed: ${ev.agenda}` : null;
    case "PLAY_RIDER": return ev.outcome ? `played ${ev.rider}, predicting ${who(ev.outcome)}` : `played ${ev.rider}`;
    case "PLAY_RELIC": return ev.relic === "Maw of Worlds" && ev.tech ? `used Maw of Worlds and gained ${ev.tech}`
      : ev.relic === "The Crown of Emphidia" ? "purged The Crown of Emphidia for 1 point" : `used ${ev.relic}`;
    case "PLAY_LEADER": return `used ${ev.leader}`;
    case "SELECT_SUB_COMPONENT": return ev.subComponent && ev.subComponent !== "None" ? `chose ${ev.subComponent}` : null;
    case "SELECT_FACTION": return ev.faction && ev.faction !== "None" ? `chose ${name(ev.faction)}` : null;
    case "PURGE_TECH": return `purged ${ev.techId}`;
    case "PURGE_SYSTEM": return `purged system ${ev.systemId}`;
    case "UPDATE_PLANET_STATE": return ev.state === "PURGED" ? `purged ${ev.planet}` : null;
    case "GIFT_OF_PRESCIENCE": return ev.faction === "Naalu Collective" ? "Naalu kept the 0 token" : `Naalu gave the 0 token to ${name(ev.faction)}`;
    case "SWAP_STRATEGY_CARDS": return `${ev.cardOne} and ${ev.cardTwo} were swapped${ev.imperialArbiter ? " (Imperial Arbiter)" : ""}`;
    case "SELECT_ELIGIBLE_OUTCOMES": return ev.outcomes && ev.outcomes !== "None" ? `Covert Legislation's outcomes: ${ev.outcomes}` : null;
    case "SELECT_SUB_AGENDA": return ev.subAgenda && ev.subAgenda !== "None" ? `Covert Legislation was ${ev.subAgenda}` : null;
    case "SPEAKER_TIE_BREAK": return ev.tieBreak && ev.tieBreak !== "None" ? `broke the tie: ${who(ev.tieBreak)}` : null;
    case "PLAY_PROMISSORY_NOTE": return `played ${ev.card}`;
    case "PLAY_ACTION_CARD": {
      // "played Sabotage on Sol" when it was aimed at another player.
      const a = actorOf(e);
      const on = ev.target && ev.target !== "None" && isFaction(ev.target) && !TARGET_IS_PLAYER.has(ev.card) && ev.target !== (a?.as ?? a?.seat);
      return on ? `played ${ev.card} on ${name(ev.target)}` : `played ${ev.card}`;
    }
    case "MANUAL_VP_UPDATE": return `${ev.vps > 0 ? "gained" : "lost"} ${Math.abs(ev.vps)} point${Math.abs(ev.vps) === 1 ? "" : "s"} by hand${typeof ev.reason === "string" && ev.reason ? `: ${ev.reason}` : ""}`;
    case "MANUAL_VOTE_UPDATE": return `${ev.votes > 0 ? "has" : "lost"} ${Math.abs(ev.votes)} ${ev.votes > 0 ? "more " : ""}vote${Math.abs(ev.votes) === 1 ? "" : "s"} available, set by hand`;
    case "END_GAME": return "The game ended";
    case "START_COMBAT": return `started a ${ev.kind} combat with ${name(ev.defender)}${ev.planet ? ` on ${ev.planet}` : ""}`;
    case "END_COMBAT":
      return ev.winner === "None" ? `ended the combat with ${name(ev.defender)} with no winner`
        : ev.winner === ev.faction ? `won the combat against ${name(ev.defender)}` : `lost the combat to ${name(ev.defender)}`;
    case "KEEP_CARD": return keptText(ev as KeepCardEvent, name);
    case "CONTINUE_GAME": return "The game continued";
    default: { // logText.ts (with the Shard's point on LOSE_RELIC, PURGE_RELIC, UNPURGE_RELIC); Twilight's Fall (src/fork/tfplay/tf.ts)
      const more = moreSentence(e.data, who);
      return more !== null ? more + pointSuffix(e.data, name) : tfSentence(e.data, who);
    }
  }
}

// The round each entry falls in (0 for setup). ADVANCE_PHASE records the phase
// and round it ends; a round ends with the agenda phase (the edict phase in
// Twilight's Fall), or with the status phase when that phase is skipped.
export function roundsOf(log: ActionLog): WeakMap<Entry, number> {
  const out = new WeakMap<Entry, number>();
  let round = 0;
  for (const e of [...log].reverse()) {
    out.set(e, round);
    if (e.data.action !== "ADVANCE_PHASE") continue;
    const ev = (e.data as { event?: { state?: { phase?: string; round?: number }; skipAgenda?: boolean } }).event;
    const phase = ev?.state?.phase, r = ev?.state?.round ?? round;
    round = phase === "SETUP" ? 1 : phase === "AGENDA" || phase === "EDICT" || (phase === "STATUS" && ev?.skipAgenda) ? r + 1 : r;
  }
  return out;
}

// Undo groups: the newest entries that share one action id.
export function newestGroup(log: ActionLog): Entry[] {
  const first = log[0];
  if (!first) return [];
  const id = actorOf(first)?.id;
  if (!id) return [first];
  const out: Entry[] = [];
  for (const e of log) {
    if (actorOf(e)?.id !== id) break;
    out.push(e);
  }
  return out;
}

// What identifies one action: its actor id, or, for entries sent from upstream's
// screens, the newest entry's timestamp.
export function groupKey(group: Entry[]): Optional<string> {
  const first = group[0];
  return first ? actorOf(first)?.id ?? `t:${first.timestampMillis}` : undefined;
}

export interface PointGroup { label: string; points: number; items: string[] }

const OTHER_GROUPS: Record<string, string> = { "Imperial Point": "Imperial", "Custodians Token": "Custodians", "Support for the Throne": "Support for the Throne", "Imperial Rider": "Imperial Rider" };
const GROUP_ORDER = ["Stage I", "Stage II", "Secret", "Imperial", "Custodians", "Support for the Throne", "Imperial Rider", "Other", "Adjustments"];

// Points by source; the same sums as upstream's computeVPs. With `rounds`
// (logText.ts's pointRounds) each item says the round it came, and points by hand their reasons.
export function pointsBySource(objectives: Partial<Record<ObjectiveId, Objective>>, factionId: FactionId, manual: number,
  rounds?: { byObjective: Map<string, number[]>; manual: ManualPoints[] }) {
  const when = (r: Optional<number[]>, n: number) => (r && r.length === n ? ` (round${n > 1 ? "s" : ""} ${r.join(", ")})` : "");
  const groups: Record<string, PointGroup> = {};
  let total = 0;
  for (const o of Object.values(objectives)) {
    if (!o) continue;
    const n = (o.scorers ?? []).filter((s) => s === factionId).length;
    if (!n) continue;
    const label = o.type === "STAGE ONE" ? "Stage I" : o.type === "STAGE TWO" ? "Stage II" : o.type === "SECRET" ? "Secret" : OTHER_GROUPS[o.id] ?? "Other";
    const pts = o.points * n;
    const g = (groups[label] ??= { label, points: 0, items: [] });
    g.points += pts;
    g.items.push(`${n > 1 ? `${o.name} ×${n}` : o.name}${when(rounds?.byObjective.get(o.id), n)}`);
    total += pts;
  }
  if (manual) {
    const g = (groups.Adjustments ??= { label: "Adjustments", points: 0, items: [] });
    g.points += manual;
    const signed = (n: number) => `${n > 0 ? "+" : ""}${n}`;
    const listed = rounds?.manual.length && rounds.manual.reduce((n, m) => n + m.vps, 0) === manual ? rounds.manual : undefined;
    if (listed) g.items.push(...listed.map((m) => `${signed(m.vps)} by hand, round ${m.round}${m.reason ? `: ${m.reason}` : ""}`));
    else g.items.push(`${signed(manual)} by hand`);
    total += manual;
  }
  // As computeVPs: Mutiny's -1 never takes a player below 0, points by hand can.
  return { total: Math.max(Math.min(0, manual), total), groups: GROUP_ORDER.filter((k) => groups[k]).map((k) => groups[k]!) };
}

// Upstream's claim rule (main/phase/action/ActionPhase.tsx, AdditionalActions):
// after the first claim in a turn, only planets in the same system.
export function claimablePlanets(planets: Partial<Record<PlanetId, Planet>>, factionId: FactionId, currentTurn: ActionLog): Planet[] {
  const claimed = getClaimedPlanets(currentTurn, factionId);
  return Object.values(planets).filter((planet): planet is Planet => {
    if (!planet || planet.owner === factionId || planet.locked) return false;
    if (claimed.some((c) => c.planet === planet.id)) return false;
    if (planet.attributes.includes("ocean")) return factionId === "Deepwrought Scholarate";
    if (planet.id === "Avernus" && planet.owner) return true;
    for (const c of claimed) {
      if (c.planet === "Avernus") continue;
      const prev = planets[c.planet];
      if (prev?.attributes.includes("ocean")) continue;
      if (prev?.faction) return planet.faction === prev.faction;
      if (prev?.system) return planet.system === prev.system;
      return false;
    }
    return true;
  });
}

// The planets in a map tile, matched as upstream's PlanetOverlay does
// (src/components/Map/PlanetOverlay.tsx): Mecatol Rex is 18 or 112, the Wormhole Nexus 82A or 82B.
export function planetsInSystem(planets: Partial<Record<PlanetId, Planet>>, systemNumber: string): Planet[] {
  return Object.values(planets).filter((planet): planet is Planet => {
    const system = planet?.system as Optional<string | number>;
    if (system === undefined) return false;
    if (systemNumber === "18" || systemNumber === "112") return system === 18 || system === 112;
    if (systemNumber === "82A" || systemNumber === "82B") return system === "82A" || system === "82B";
    if (typeof system === "number") return system === parseInt(systemNumber);
    return system === systemNumber;
  });
}

const EXPEDITION_NAMES: Record<string, string> = { resources: "Resources", influence: "Influence", tradeGoods: "Trade goods", actionCards: "Action cards", secrets: "Secret objective", techSkip: "Technology skip" };

// Attachments a planet can take, as upstream's planet row offers them
// (availableAttachments in src/components/PlanetRow/PlanetRow.tsx), less the
// ones already on it.
export function attachableTo(planet: Planet, attachments: Partial<Record<AttachmentId, Attachment>>): Attachment[] {
  const on = planet.attachments ?? [];
  if (planet.attributes.includes("space-station") || planet.attributes.includes("ocean") || planet.attributes.includes("synthetic" as PlanetAttribute) || planet.locked) return [];
  return Object.values(attachments).filter((a): a is Attachment => {
    if (!a || on.includes(a.id)) return false;
    if (planet.id === "Mecatol Rex" && a.id !== "Nano-Forge") return false;
    if (a.id === "Terraform" && planet.owner === "Titans of Ul") return false;
    if (a.required.type && !planet.types.includes(a.required.type)) return false;
    if (a.required.id !== undefined && a.required.id !== planet.id) return false;
    if (a.required.home !== undefined && a.required.home !== (planet.home ?? false)) return false;
    if (a.required.legendary !== undefined && a.required.legendary !== planet.attributes.includes("legendary")) return false;
    return true;
  });
}

// Checks and Balances: the picker gives the card to a player who still has room
// for one (upstream's ChecksAndBalancesMenu rule), or keeps it if nobody does.
export function checksAndBalancesTargets(cards: StrategyCard[], players: FactionId[], picker: FactionId): FactionId[] {
  const limit = players.length > 4 ? 1 : 2;
  const room = players.filter((id) => id !== picker && cards.filter((c) => c.faction === id).length < limit);
  return room.length ? room : [picker];
}

// ---------- status phase: upstream's rules from main/phase/status/StatusPhase.tsx ----------

export const SFTT = "Support for the Throne" as ObjectiveId;

type Objectives = Partial<Record<ObjectiveId, Objective>>;
const isPublic = (o: Objective) => o.type === "STAGE ONE" || o.type === "STAGE TWO";

// What a player scored since the phase began (the whole status phase is one "turn").
export function scoredThisPhase(currentTurn: ActionLog, objectives: Objectives, factionId: FactionId) {
  const ids = currentTurn
    .filter((e) => e.data.action === "SCORE_OBJECTIVE" && ((e.data as { event?: { faction?: string } }).event?.faction === factionId))
    .map((e) => (e.data as unknown as { event: { objective: ObjectiveId } }).event.objective);
  const of = (id: ObjectiveId) => objectives[id];
  return {
    publics: ids.filter((id) => { const o = of(id); return !!o && isPublic(o); }),
    secrets: ids.filter((id) => of(id)?.type === "SECRET"),
  };
}

// Revealed public objectives this player hasn't scored: those scored in the status
// phase, or any of them for Imperial's primary (anyPhase).
export function scorablePublics(objectives: Objectives, factionId: FactionId, anyPhase = false) {
  return Object.values(objectives).filter((o): o is Objective =>
    !!o && !!o.selected && isPublic(o) && (anyPhase || !o.phase || o.phase === "STATUS") && !(o.scorers ?? []).includes(factionId));
}

// Secrets for this phase (status, action or agenda) nobody has scored. Hands
// aren't tracked, so all of them.
export function scorableSecrets(objectives: Objectives, phase = "STATUS") {
  return Object.values(objectives).filter((o): o is Objective =>
    !!o && o.type === "SECRET" && (o.phase ?? "STATUS") === phase && !(o.scorers ?? []).length);
}

// How many secrets a player has scored once that is all they can: 3, or 4 with The
// Obsidian (rule 61.21). Undefined while they may score more. A warning, not a block.
export function secretsAtLimit(objectives: Objectives, relics: Partial<Record<RelicId, Relic>>, factionId: FactionId): Optional<{ scored: number; obsidian: boolean }> {
  const scored = Object.values(objectives).filter((o) => o?.type === "SECRET" && o.scorers?.includes(factionId)).length;
  const obsidian = relics["The Obsidian"]?.owner === factionId;
  return scored >= (obsidian ? 4 : 3) ? { scored, obsidian } : undefined;
}
export function secretsWarning(objectives: Objectives, relics: Partial<Record<RelicId, Relic>>, factionId: FactionId, name: string): Optional<string> {
  const at = secretsAtLimit(objectives, relics, factionId);
  return at && `${name} has already scored ${at.scored} secrets, the most a player can${at.obsidian ? " with The Obsidian" : ""}.`;
}

// A player who doesn't control all their home planets can't score publics
// (Clan of Saar excepted; space stations don't count). Nor can one whose home system
// was purged (The Silver Flame, which has no exception): `planets` with the purged ones in it.
// Twilight's Fall: a King's home planets are those of the faction whose home system they took (`home`), and
// Saar's exception is a card, Nomadic (`nomadic`: they hold it).
export function missingHomePlanets(planets: Partial<Record<PlanetId, Planet>>, factionId: FactionId, homePurged = false, home = factionId, nomadic = factionId === "Clan of Saar") {
  if (nomadic && !homePurged) return [];
  return Object.values(planets).filter((p): p is Planet =>
    !!p && !!p.home && p.faction === home && (homePurged || p.state === "PURGED" || p.owner !== factionId) && !p.attributes.includes("space-station"));
}

export const revealStage = (round: number) => (round < 4 ? "STAGE ONE" : "STAGE TWO");

export function revealableObjectives(objectives: Objectives, round: number) {
  const stage = revealStage(round);
  return Object.values(objectives).filter((o): o is Objective => !!o && o.type === stage && !o.selected);
}

// Who holds the giver's Support for the Throne, if anyone.
export function throneHolder(objectives: Objectives, giver: FactionId): Optional<FactionId> {
  return objectives[SFTT]?.keyedScorers?.[giver]?.[0];
}

// ---------- agenda phase: upstream's rules (agenda/components/VotingColumn.tsx) ----------

// Argent Flight first (even as speaker), then from the player after the speaker
// round to the speaker. Hack Election reverses the others, still with the Argent
// Flight first and the speaker last unless the speaker is the Argent Flight
// (AgendaPhase.tsx sorts Argent Flight first, order 1 last, then
// `electionHacked ? b.order - a.order : ...`). With Thunder's Edge the card reads
// "you vote last": `hacked` is then the player who played it (hackedElection).
export function votingOrder(factions: Partial<Record<FactionId, Faction>>, speaker: FactionId, hacked: boolean | FactionId = false): FactionId[] {
  const speakerOrder = factions[speaker]?.order ?? 1;
  const rank = (f: Faction) => (f.id === "Argent Flight" ? -1 : f.order === speakerOrder ? 1000 : f.order > speakerOrder ? f.order : f.order + 100);
  const order = Object.values(factions).filter((f): f is Faction => !!f).sort((a, b) => rank(a) - rank(b)).map((f) => f.id);
  if (typeof hacked === "string") return order.includes(hacked) ? [...order.filter((id) => id !== hacked), hacked] : order;
  if (!hacked) return order;
  const first = order.filter((id) => id === "Argent Flight");
  const middle = order.filter((id) => id !== "Argent Flight" && id !== speaker).reverse();
  return [...first, ...middle, ...order.filter((id) => id === speaker && id !== "Argent Flight")];
}

// Hack Election played this agenda, as votingOrder takes it: true when it reverses
// the order (Codex I), the player who votes last with Thunder's Edge. The card's
// target says nothing about who played it (upstream records "None"), so that comes
// from the entry's actor; recorded on upstream's screens it has none, and the
// order stays as it was. Recorded twice (a wrong player corrected from the action
// card sheet), the newest counts; currentTurn is oldest first.
export function hackedElection(currentTurn: ActionLog, options: Options): boolean | FactionId {
  const e = currentTurn.findLast((x) => x.data.action === "PLAY_ACTION_CARD" && x.data.event.card === "Hack Election");
  if (!e) return false;
  if (!options.expansions.includes("THUNDERS EDGE")) return true;
  const actor = actorOf(e);
  return actor?.as ?? actor?.seat ?? false;
}

// ---------- agenda phase: riders (copied from VoteBlock.tsx's PredictionSection) ----------
export const RIDERS = ["Galactic Threat", "Leadership Rider", "Diplomacy Rider", "Politics Rider", "Construction Rider", "Trade Rider",
  "Warfare Rider", "Technology Rider", "Imperial Rider", "Sanction", "Keleres Rider"];

// The riders `faction` may still play this agenda: each rider once, Keleres Rider
// only with the Keleres in the game (and not by them), Galactic Threat only by the
// Nekro Virus and only in the agenda phase (not Executive Order, which runs in the
// action phase), Sanction with Codex I. `phase` is the game state's phase.
export function ridersFor(faction: FactionId, currentTurn: ActionLog, factions: Partial<Record<FactionId, Faction>>, options: Options, phase: string) {
  const played = getPlayedRiders(currentTurn);
  const secrets = getPromissoryTargets(currentTurn, "Political Secret");
  return RIDERS.filter((rider) => {
    if (rider === "Keleres Rider" && (faction === "Council Keleres" || !factions["Council Keleres"])) return false;
    if (rider === "Galactic Threat" && (phase !== "AGENDA" || faction !== "Nekro Virus" || secrets.includes("Nekro Virus"))) return false;
    if (rider === "Sanction" && !options.expansions.includes("CODEX ONE")) return false;
    return !played.some((p) => p.rider === rider);
  });
}

// ---------- setup: starting technology choices ----------
// Copied from StartingComponents.tsx (inline there): which technologies a faction
// may still choose at setup, and how many. Deepwrought Scholarate chooses from
// everything it could research; Edyn Mandate takes one of each colour.
const TECH_ORDER: TechType[] = ["GREEN", "BLUE", "YELLOW", "RED", "UPGRADE"];
const byTechOrder = (a: Tech, b: Tech) => TECH_ORDER.indexOf(a.type) - TECH_ORDER.indexOf(b.type) || a.prereqs.length - b.prereqs.length || a.name.localeCompare(b.name);

export function startingTechChoices(faction: Faction, techs: Partial<Record<TechId, Tech>>, options: Options) {
  const startswith = faction.startswith ?? { units: {} };
  const chosen = (startswith.techs ?? []).map((id) => techs[id]).filter((t): t is Tech => !!t).sort(byTechOrder);
  if (!startswith.choice) return { chosen, choices: [] as Tech[], left: 0, one: false };
  let ids = startswith.choice.options ?? [];
  if (faction.id === "Deepwrought Scholarate") {
    const prereqs = getFactionPreReqs(faction, techs, options, [], {});
    ids = Object.values(techs).filter((t): t is Tech => !!t && canResearchTech(t, options, prereqs, faction, false, techs) && (!t.faction || t.faction === faction.id)).map((t) => t.id);
  }
  const takenTypes = chosen.map((t) => t.type);
  const choices = ids.filter((id) => !(startswith.techs ?? []).includes(id)).map((id) => techs[id]).filter((t): t is Tech => !!t)
    .filter((t) => faction.id !== "Edyn Mandate" || !takenTypes.includes(t.type))
    .filter((t) => !t.faction || t.faction === faction.id)
    .sort(byTechOrder);
  const required = faction.id === "Deepwrought Scholarate" ? 2 : startswith.choice.select;
  return { chosen, choices, left: Math.min(Math.max(0, required - chosen.length), choices.length), one: required === 1 };
}

// ---------- setup: Rapid Mobilization (Thunder's Edge event) ----------
// Copied from RapidMobilization.tsx (components/StartingComponents, inline there):
// the planets a player may take next to their home system. Not locked, not
// Mecatol Rex, Mirage or Mallice, not an ocean, synthetic, home, owned or relic planet.
export function rapidMobilizationPlanets(planets: Partial<Record<PlanetId, Planet>>): Planet[] {
  return Object.values(planets).filter((planet): planet is Planet => {
    if (!planet || planet.locked) return false;
    if (planet.id === "Mecatol Rex" || planet.id === "Mirage" || planet.id === "Mallice") return false;
    if (planet.attributes.includes("ocean") || planet.attributes.includes("synthetic") || planet.home || planet.owner || planet.attributes.includes("relic")) return false;
    return true;
  }).sort((a, b) => (a.name > b.name ? 1 : -1));
}

// How many technologies the event researches: the Nomad research one more.
export function rapidMobilizationTechs(factionId: FactionId) {
  return factionId === "Nomad" ? 2 : 1;
}

// ---------- votes: bonus votes ----------
// The cards that add votes when played this agenda. Upstream's tally
// (computeVotes in AgendaPhase.tsx) adds them when they're in the log, so a vote
// sends the plays and leaves them out of extraVotes. Which ones a player is
// offered is copied from VoteBlock.tsx (VotingSection, canUseBloodPact and
// hasCouncilPreserve, which aren't exported).
export type VoteBonus = { id: string; votes: number; note: string; promissory?: boolean };
export const VOTE_BONUSES: VoteBonus[] = [
  { id: "Distinguished Councilor", votes: 5, note: "action card" },
  { id: "Predictive Intelligence", votes: 3, note: "technology" },
  { id: "Council Preserve", votes: 5, note: "planet attachment" },
  { id: "Blood Pact", votes: 4, note: "Empyrean promissory note, voting with the Empyrean", promissory: true },
];

export function bonusPlayed(currentTurn: ActionLog, b: VoteBonus, faction: FactionId) {
  return (b.promissory ? getPromissoryTargets(currentTurn, b.id) : getActionCardTargets(currentTurn, b.id)).includes(faction);
}

// Whether `faction`, voting for `target`, can use the bonus this agenda.
export function bonusOffered(b: VoteBonus, faction: FactionId, target: Optional<string>, currentTurn: ActionLog, has: { predictive: boolean; planets: Partial<Record<PlanetId, Planet>> }) {
  switch (b.id) {
    case "Distinguished Councilor": {
      const user = getActionCardTargets(currentTurn, b.id)[0];
      return !user || user === faction;
    }
    case "Predictive Intelligence": return has.predictive;
    case "Council Preserve": return Object.values(has.planets).some((p) => p?.owner === faction && p.attachments?.includes("Council Preserve"));
    case "Blood Pact": {
      if (faction === "Empyrean" || !target || target === "Abstain") return false;
      const empyrean = getFactionVotes(currentTurn, "Empyrean");
      if (!empyrean?.target || empyrean.target !== target) return false;
      const user = getPromissoryTargets(currentTurn, b.id)[0];
      return !user || user === faction;
    }
  }
  return false;
}

// ---------- combat (fork actions, src/fork/actions) ----------

export interface Combat { attacker: FactionId; defender: FactionId; kind: "space" | "ground"; planet?: PlanetId; start: number; end?: number; winner?: FactionId | "None"; endedWithTurn?: boolean }

// Combats in the order they started. END_COMBAT records the result. For timing,
// a combat nobody ended stops at the next end of turn or phase change, so a
// forgotten "End combat" can't keep counting for the rest of the game. `at`
// gives an entry's time: its timestamp, or its play time (playClock).
export function combats(log: ActionLog, at: (e: ActionLogEntry<GameUpdateData>) => number = (e) => e.timestampMillis): Combat[] {
  const out: Combat[] = [];
  for (const e of [...log].reverse()) {
    const d = e.data as unknown as ForkUpdateData | { action: string; event?: unknown };
    const last = out[out.length - 1];
    if (d.action === "START_COMBAT") {
      const ev = (d as StartCombatData).event;
      out.push({ attacker: ev.faction, defender: ev.defender, kind: ev.kind, planet: ev.planet, start: at(e) });
    } else if (d.action === "END_COMBAT") {
      if (last && last.winner === undefined) { last.winner = (d as EndCombatData).event.winner; last.end ??= at(e); }
    } else if ((d.action === "END_TURN" || d.action === "ADVANCE_PHASE") && last && last.end === undefined) {
      last.end = at(e);
      last.endedWithTurn = true;
    }
  }
  return out;
}

// The combat still waiting for a result, if any (its clock may already have stopped).
export function openCombat(log: ActionLog): Optional<Combat> {
  const last = combats(log).at(-1);
  return last && last.winner === undefined ? last : undefined;
}

// Play time: how long the game has been played, with the clock's pauses taken
// out. Pauses aren't in the log, but every entry carries upstream's game clock
// (gameSeconds), which stops while paused. The log isn't quite in time order
// (upstream replaces some entries in place with a new time), so each entry is
// measured from the latest time seen so far: the game clock's step counts when
// both have one and it fits inside the wall time's step (2 s of slack for
// phones' clocks); otherwise the wall time's does (replayed games have no game
// clock). An entry older than that latest time gets the running total. `at`
// gives an entry's play time in ms, `now` the play time now: after the latest
// entry the wall clock runs while the game isn't `paused`; while it is, the
// live game clock (`live`, seconds) less the latest entry's does.
export function playClock(log: ActionLog, live?: number, wallNow = Date.now(), paused = false) {
  const times = new Map<ActionLogEntry<GameUpdateData>, number>();
  let t = 0;
  let maxWall: Optional<number>;
  let maxGame = 0;
  for (const e of [...log].reverse()) {
    const g = e.gameSeconds ?? 0;
    if (maxWall !== undefined) {
      const wall = e.timestampMillis - maxWall;
      const game = (g - maxGame) * 1000;
      t += maxGame > 0 && g > 0 && game >= 0 && game <= wall + 2000 ? game : Math.max(0, wall);
    }
    times.set(e, t);
    maxWall = Math.max(maxWall ?? e.timestampMillis, e.timestampMillis);
    maxGame = Math.max(maxGame, g);
  }
  const since = maxWall === undefined ? 0
    : paused && live !== undefined && maxGame > 0 ? (live - maxGame) * 1000
    : wallNow - maxWall;
  return { at: (e: ActionLogEntry<GameUpdateData>) => times.get(e) ?? 0, now: t + Math.max(0, since) };
}

// Shawn's rule: "time on turns and decisions", with combat a separate block that
// counts for both players in it. Turns run from the previous boundary to each
// END_TURN, less combat inside them. Decisions are strategy picks and votes:
// the time since the previous pick or vote (or since the phase or vote began).
// All in play time (playClock), so the clock's pauses don't count. `live` is the
// game clock now, in seconds; `paused` whether it is paused.
export function timeByPlayer(log: ActionLog, now = Date.now(), live?: number, paused?: boolean) {
  const turns: Partial<Record<FactionId, number>> = {};
  const fights: Partial<Record<FactionId, number>> = {};
  const count: Partial<Record<FactionId, number>> = {};
  const longest: Partial<Record<FactionId, number>> = {};
  const add = (rec: Partial<Record<FactionId, number>>, f: Optional<string>, ms: number) => {
    if (f && f !== "None" && ms > 0) rec[f as FactionId] = (rec[f as FactionId] ?? 0) + ms / 1000;
  };
  const clock = playClock(log, live, now, paused);
  const blocks = combats(log, clock.at).map((c) => ({ ...c, end: c.end ?? clock.now }));
  for (const c of blocks) { add(fights, c.attacker, c.end - c.start); add(fights, c.defender, c.end - c.start); }
  const inCombat = (a: number, b: number) => blocks.reduce((ms, c) => ms + Math.max(0, Math.min(b, c.end) - Math.max(a, c.start)), 0);
  let boundary: Optional<number>;
  let decided: Optional<number>;
  for (const e of [...log].reverse()) {
    const t = clock.at(e);
    const ev = (e.data as { event?: Record<string, string> }).event ?? {};
    switch (e.data.action) {
      case "ADVANCE_PHASE": boundary = t; decided = t; break;
      case "END_TURN":
        if (boundary !== undefined) {
          const ms = t - boundary - inCombat(boundary, t), f = ev.prevFaction as Optional<FactionId>;
          add(turns, f, ms);
          if (f) { count[f] = (count[f] ?? 0) + 1; longest[f] = Math.max(longest[f] ?? 0, ms / 1000); }
        }
        boundary = t;
        break;
      case "ASSIGN_STRATEGY_CARD":
        if (decided !== undefined) add(turns, ev.pickedBy ?? ev.assignedTo, t - decided);
        decided = t;
        break;
      case "START_VOTING": case "RESOLVE_AGENDA": decided = t; break;
      case "CAST_VOTES":
        if (decided !== undefined) add(turns, ev.faction, t - decided);
        decided = t;
        break;
    }
  }
  return { turns, fights, count, longest };
}

export function fmtDuration(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}

// How long the current turn (or phase) has run, in play time (playClock).
export function turnElapsed(log: ActionLog, live?: number, wallNow = Date.now(), paused?: boolean): Optional<number> {
  const i = log.findIndex((e) => e.data.action === "END_TURN" || e.data.action === "ADVANCE_PHASE");
  const since = i < 0 ? log : log.slice(0, i + 1);
  const start = since[since.length - 1];
  if (!start) return undefined;
  const clock = playClock(since, live, wallNow, paused);
  return clock.now - clock.at(start);
}

// What a winning rider pays (the rider cards' text). The app adds the Imperial Rider's point and the
// Politics Rider's speaker itself (upstream's resolveAgenda.ts); the rest the player takes by hand.
const RIDER_PAYOUTS: Record<string, string> = {
  "Imperial Rider": "1 victory point (added)",
  "Politics Rider": "becomes speaker (set) and draws 3 action cards",
  "Trade Rider": "5 trade goods",
  "Leadership Rider": "3 command tokens",
  "Technology Rider": "researches 1 technology",
  "Construction Rider": "places 1 space dock on a planet they control",
  "Warfare Rider": "places 1 dreadnought in a system with one of their ships",
  "Diplomacy Rider": "chooses a system with a planet they control; each other player places a command token there",
};
export type RiderPaid = { rider: string; faction: string };
// The riders on the winning outcome, for the resolve's toast and its log line (RESOLVE_AGENDA's `paid`).
export function ridersPaid(riders: { rider: string; faction?: string; outcome?: string }[], target: Optional<string>): RiderPaid[] {
  return riders.filter((r) => r.faction && target && r.outcome === target).map((r) => ({ rider: r.rider, faction: r.faction! }));
}
export function riderPayoutText(paid: Optional<RiderPaid[]>, name: (id: string) => string): string {
  return (paid ?? []).map((p) => `${name(p.faction)}'s ${p.rider} pays: ${RIDER_PAYOUTS[p.rider] ?? "see the card"}`).join("; ");
}
