"use client";
// The agenda phase's data from upstream, and the vote rules /play shares between
// the agenda screen (NowAgenda.tsx) and the agenda cards (AgendaCards.tsx).
import { useEffect, useState } from "react";
import { useIntl } from "react-intl";
import { canFactionVote, computeRemainingVotes, translateOutcome } from "../../components/VoteBlock/VoteBlock";
import { useActionLog, useAgendas, useAttachments, useCurrentTurn, useLeaders, useOptions, usePlanets, useRelics, useStrategyCards, useTechs } from "../../context/dataHooks";
import { useNumFactions } from "../../context/factionDataHooks";
import { useObjectives } from "../../context/objectiveDataHooks";
import { useGameState, useSpeaker } from "../../context/stateDataHooks";
import { getActionCardTargets, getActiveAgenda, getAllVotes, getLogEntries, getPlayedRelic, getPlayedRiders, getPromissoryTargets, getSelectedEligibleOutcomes, getSelectedSubAgenda } from "../../util/actionLog";
import { getCurrentPhaseLogEntries, getCurrentPhasePreviousLogEntries } from "../../util/api/actionLog";
import { hasLeader } from "../../util/factions";
import { Optional } from "../../util/types/types";
import { executedThisPhase } from "./agendaRules";
import { bonusPlayed, VOTE_BONUSES } from "./logic";
import type { Ctx } from "./ui";

// Everything the agenda screen needs from upstream, in one place.
export function useAgendaData() {
  const intl = useIntl();
  const state = useGameState();
  const agendas = useAgendas();
  const currentTurn = useCurrentTurn();
  const actionLog = useActionLog();
  const planets = usePlanets();
  const strategyCards = useStrategyCards();
  const objectives = useObjectives();
  const options = useOptions();
  const attachments = useAttachments();
  const leaders = useLeaders();
  const techs = useTechs();
  const relics = useRelics();
  const numFactions = useNumFactions();
  const speaker = useSpeaker();
  const activeId = getActiveAgenda(currentTurn);
  const agenda = activeId ? agendas[activeId] : undefined;
  const repGov = !!agendas["Representative Government"]?.passed;
  const votes = new Map(getAllVotes(currentTurn).filter((v) => v.target).map((v) => [v.faction, v]));
  // Covert Legislation: players vote on the outcomes of a hidden agenda, which
  // the speaker reads out. Votes and labels use those outcomes (upstream's
  // CastVotesSection swaps `elect` the same way).
  const covert = agenda?.id === "Covert Legislation";
  const eligible = covert ? getSelectedEligibleOutcomes(currentTurn) : undefined;
  const outcomes: Optional<OutcomeType> = eligible && eligible !== "None" ? eligible : undefined;
  const ballot = agenda && outcomes ? { ...agenda, elect: outcomes } : agenda;
  const subAgenda = covert ? getSelectedSubAgenda(currentTurn) : undefined;
  return { intl, state, agendas, currentTurn, actionLog, planets, strategyCards, objectives, options, attachments, leaders, techs, numFactions, speaker, agenda, repGov, votes, covert, outcomes, ballot, subAgenda, relics };
}
export type AgendaData = ReturnType<typeof useAgendaData>;

// The agenda on the table. Executive Order's stays in the turn once it's resolved, so that one no longer counts.
export const liveAgenda = (d: AgendaData): Optional<Agenda> =>
  d.agenda && !getLogEntries<ResolveAgendaData>(d.currentTurn, "RESOLVE_AGENDA").some((e) => e.data.event.agenda === d.agenda!.id) ? d.agenda : undefined;

// A sheet left open while another phone settles its agenda closes, and says why: it would come back for
// the next agenda with a live button. (For the Reveal sheet: another phone has revealed one.) True while
// it's closing. This phone's own save is left alone, as its sheet is what moved the agenda on.
export function useAgendaMoved(d: AgendaData, w: Ctx["w"], close: () => void, about = true): boolean {
  const now = liveAgenda(d);
  const [opened] = useState(now);
  const moved = about && !w.pending && opened?.id !== now?.id;
  useEffect(() => {
    if (!moved) return;
    const text = opened ? `${opened.name} isn't on the table any more, so the open sheet was closed.` : `${now?.name} is already revealed, so the open sheet was closed.`;
    // An error stays, and so does this phone's own Undo, with the reason added.
    w.setToast((t) => (t?.tone === "error" ? t : t?.undo ? { ...t, id: Date.now(), text: `${t.text}. ${text}` } : { id: Date.now(), text }));
    close();
    // Once: `close` and `w` are new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moved]);
  return moved;
}

export function outcomeLabel(d: AgendaData, ctx: Ctx, target: Optional<string>) {
  if (!target) return "";
  if (ctx.isFaction(target)) return ctx.short(target);
  if (target === "Abstain") return "Abstain";
  // A rider left from another kind of outcome (Covert Legislation's changed): upstream would say "Loading Faction...".
  if (d.ballot?.elect === "Player") return target;
  // The other way round, upstream would call anything but "For" "Against": what the rider is on keeps its own name.
  const left = d.ballot?.elect === "For/Against" ? d.planets[target as PlanetId] ?? d.agendas[target as AgendaId] ?? d.strategyCards[target as StrategyCardId] ?? d.objectives[target as ObjectiveId] : undefined;
  if (left) return left.name;
  const factions = ctx.factions;
  return translateOutcome(target, d.ballot?.elect, d.planets, factions, d.objectives, d.agendas, d.strategyCards, d.intl) ?? target;
}

// Whose cultural planets Ancient Burial Sites exhausted this phase. Upstream's
// computeRemainingVotes reads state.ancientBurialSites, which nothing sets, so
// /play fills it in from the log.
export function burialSitesTarget(d: AgendaData): Optional<FactionId> {
  const t = getActionCardTargets(getCurrentPhaseLogEntries(d.actionLog), "Ancient Burial Sites")[0];
  return t && t !== "None" ? (t as FactionId) : undefined;
}

// Upstream adds planets' resources to Xxcha's votes while their hero is unlocked:
// Codex III's Xxekir Grom. Thunder's Edge replaces that hero with an action, so
// with it upstream is asked without the hero (planetTotals.ts leaves it out too).
function votingLeaders(d: AgendaData) {
  return d.options.expansions.includes("THUNDERS EDGE") ? { ...d.leaders, "Xxekir Grom": undefined } : d.leaders;
}

function upstreamRemaining(d: AgendaData, ctx: Ctx, id: FactionId) {
  const state = { ...d.state, ancientBurialSites: burialSitesTarget(d) };
  return computeRemainingVotes(id, ctx.factions, d.planets, d.attachments, d.agendas, d.options, state,
    getCurrentPhasePreviousLogEntries(d.actionLog), votingLeaders(d), d.techs);
}

export function available(d: AgendaData, ctx: Ctx, id: FactionId) {
  const { influence } = upstreamRemaining(d, ctx, id);
  // Under Representative Government each player has one vote, sent as votes: 1
  // (upstream's tally skips entries with zero votes).
  if (d.repGov) return 1;
  // Maw of Worlds exhausts its owner's planets for the phase (VoteBlock's VotingSection).
  if (d.relics["Maw of Worlds"]?.owner === id && getPlayedRelic(getCurrentPhaseLogEntries(d.actionLog), "Maw of Worlds")) return 0;
  return influence;
}

// Without planets tracked: how many more votes a player cast on the first agenda than they had saved.
// "Available" stops at 0 there, so a new count has to make up for these first.
export function overcast(d: AgendaData, f: Optional<Faction>) {
  const cast = getAllVotes(getCurrentPhasePreviousLogEntries(d.actionLog)).filter((v) => v.faction === f?.id).reduce((n, v) => n + v.votes, 0);
  return Math.max(0, cast - (f?.availableVotes ?? 0));
}

// Votes a player could still add (upstream's "Remaining Votes"): planet votes
// plus the extras upstream counts (Zeal, Xxcha's commander, Predictive
// Intelligence, Council Preserve). One under Representative Government.
export function remainingVotes(d: AgendaData, ctx: Ctx, id: FactionId) {
  if (d.repGov) return 1;
  return available(d, ctx, id) + upstreamRemaining(d, ctx, id).extraVotes;
}

// What a vote counts for in upstream's tally: planet votes, extra votes, bonus
// cards played this agenda, and the Argent Flight's Zeal (computeVotes).
export function voteTotal(d: AgendaData, faction: FactionId, votes: number, extra: number, bonuses: string[]) {
  if (votes < 1) return 0;
  const zeal = faction === "Argent Flight" && !d.repGov ? d.numFactions : 0;
  return votes + extra + zeal + VOTE_BONUSES.filter((b) => bonuses.includes(b.id)).reduce((n, b) => n + b.votes, 0);
}
export const playedBonuses = (d: AgendaData, faction: FactionId) => VOTE_BONUSES.filter((b) => bonusPlayed(d.currentTurn, b, faction)).map((b) => b.id);

// Elected by Public Execution this agenda phase. Upstream's canFactionVote only
// covers the speaker; Xxcha's commander still lets its owner vote, as there.
function executed(d: AgendaData, f: Faction) {
  return d.state.phase === "AGENDA" && executedThisPhase(d.actionLog) === f.id && !hasLeader("Elder Qanoj", f, d.leaders);
}

export function canVote(d: AgendaData, ctx: Ctx, id: FactionId) {
  const f = ctx.factions[id];
  return !!f && canFactionVote(f, d.agendas, d.state, d.currentTurn, d.leaders) && !executed(d, f);
}

// Why a player can't vote, for the Votes card (undefined when they can). Mirrors
// upstream's canFactionVote (VoteBlock.tsx) check for check and in its order, then
// executed() above;
// follow it if upstream changes. Xxcha's commander is covered by canVote itself.
export function whyNoVote(d: AgendaData, ctx: Ctx, id: FactionId): Optional<string> {
  if (canVote(d, ctx, id)) return undefined;
  if (id === "Nekro Virus") return "Can't vote: Galactic Threat";
  if (getPromissoryTargets(d.currentTurn, "Political Secret").includes(id)) return "Can't vote: Political Secret";
  if (getActionCardTargets(d.currentTurn, "Assassinate Representative")[0] === id) return "Can't vote: Assassinate Representative";
  const rider = getPlayedRiders(d.currentTurn).find((r) => r.faction === id);
  if (rider) return `Can't vote: played ${rider.rider}`;
  const execution = d.agendas["Public Execution"];
  if (execution?.resolved && execution.target === id && execution.activeRound === d.state.round) return "Can't vote: Public Execution";
  const f = ctx.factions[id];
  if (f && executed(d, f)) return "Can't vote: Public Execution";
  return "Can't vote";
}
