"use client";
// Now, agenda phase: reveal, start voting, vote (capped at what's available),
// resolve, twice, then the next round. Vote counts, outcomes and the tally come
// from upstream's VoteBlock and AgendaPhase; laws' effects stay on the board.
import { useEffect, useRef, useState } from "react";
import { computeVotes } from "../../../app/[locale]/game/[gameId]/main/phase/agenda/AgendaPhase";
import { getTargets } from "../../components/VoteBlock/VoteBlock";
import { getPlayedRiders } from "../../util/actionLog";
import { hasTech } from "../../util/api/techs";
import { Events } from "../../util/api/events";
import { sendsBack, sentBack, voteByHand } from "../actions/sentBack";
import { outcomeString, riderString } from "../../util/strings";
import { Optional } from "../../util/types/types";
import type { Seen } from "./useWrite";
import { bonusOffered, fmtDuration, hackedElection, riderPayoutText, ridersPaid, VOTE_BONUSES, votingOrder } from "./logic";
import { useAgendaTimes } from "./Clock";
import { BeforeVotingRows, DictatePolicyRows, followUpOwed, ResolveFollowUps, StartOfAgendaRows } from "./AgendaCards";
import { available, canVote, outcomeLabel, overcast, playedBonuses, remainingVotes, useAgendaData, useAgendaMoved, voteTotal, whyNoVote, type AgendaData } from "./agendaData";
import { voteOutlook } from "./agendaRules";
import styles from "./play.module.scss";
import type { Ctx, Sheet } from "./ui";
import { Button, Chip, Choices, cx, kit, pcolor, RowAction, RowLink, Rows, Sheet as KitSheet, Stepper, Switch, Tag } from "../ui/kit";

const AGENDA_NAMES = ["first", "second"];

export default function NowAgenda(ctx: Ctx) {
  const { seat, helping, w, open, factions, short } = ctx;
  const d = useAgendaData();
  const times = useAgendaTimes();
  const { agenda, speaker, state } = d;
  // A law Miscount Disclosed sent back is voted on again: one resolve more than the phase's two (sentBack.ts).
  const back = sentBack(d.actionLog);
  const agendaNum = (state.agendaNum ?? 1) - back.count;
  const again = back.owed ? d.agendas[back.owed] : undefined;
  const speakerJob = speaker === seat ? "Your job as speaker" : `${short(speaker)}'s job as speaker`;
  const help = speaker !== seat;

  if (agendaNum > 2) {
    // Checks and Balances voted down: only 3 planets ready this round (AgendaPhase.tsx).
    const checks = d.agendas["Checks and Balances"];
    const three = !!checks?.resolved && !checks.passed && checks.activeRound === state.round;
    return (
      <>
        <section className={kit.card} aria-label="Agendas done">
          <p className={kit.eyebrow}><span>Agenda phase</span></p>
          <h2 className={kit.title}>Both agendas are resolved</h2>
          <p className={kit.sub}>Game time: first agenda <span className={kit.num}>{fmtDuration(times[0])}</span>, second <span className={kit.num}>{fmtDuration(times[1])}</span>.</p>
          <p className={kit.sub}>{three ? "Checks and Balances was voted down, so each player readies only 3 planets. Then start the next round." : "Ready your planets on the board, then start the next round."}</p>
          <Button kind="primary" size="tall" block disabled={w.pending}
            onClick={() => w.write([Events.AdvancePhaseEvent()], `Round ${(state.round ?? 0) + 1} started`)}>Start round {(state.round ?? 0) + 1}</Button>
        </section>
        <DictatePolicyRows ctx={ctx} />
      </>
    );
  }

  if (!agenda) {
    return (
      <>
        <section className={kit.card} aria-label="Reveal an agenda">
          <p className={kit.eyebrow}><span>Agenda {agendaNum} of 2</span></p>
          {again ? (
            <>
              <h2 className={kit.title}>Vote on {again.name} again</h2>
              <p className={kit.sub}>Miscount Disclosed sent it back: it is voted on as if it were just revealed. Until that vote is resolved it is out of play, with anything it gave.</p>
              <Button kind="primary" size="tall" block forOther={help} disabled={w.pending}
                onClick={() => w.write([Events.RevealAgendaEvent(again.id)], `Agenda revealed: ${again.name}, to be voted on again`, speaker)}>Vote on {again.name} again</Button>
              <Button kind="quiet" disabled={w.pending} onClick={() => open({ kind: "agenda", as: speaker })}>Reveal a different agenda</Button>
            </>
          ) : (
            <>
              <h2 className={kit.title}>Reveal the {AGENDA_NAMES[agendaNum - 1]} agenda</h2>
              <p className={kit.sub}>{speakerJob}: flip the top card of the agenda deck.</p>
              <Button kind="primary" size="tall" block forOther={help} disabled={w.pending}
                onClick={() => open({ kind: "agenda", as: speaker })}>{help ? `Reveal for ${short(speaker)}` : "Reveal the agenda"}</Button>
            </>
          )}
          {agendaNum === 1 && !back.count ? (
            <div className={kit.section}>
              <p className={kit.label}>At the start of the phase</p>
              <StartOfAgendaRows ctx={ctx} />
            </div>
          ) : null}
        </section>
        <EndAgendaEarly ctx={ctx} round={state.round ?? 0} />
      </>
    );
  }

  const order = votingOrder(factions, speaker, hackedElection(d.currentTurn, d.options));
  // A shared screen ("Always show actions") leads with whoever votes next, as strategy and action lead with whoever is up.
  const upNext = ctx.table && !helping ? order.find((id) => !d.votes.has(id) && canVote(d, ctx, id)) : undefined;
  const who = helping ?? upNext ?? seat;
  return (
    <>
      <AgendaCard d={d} agendaNum={agendaNum} again={back.owed === agenda.id} ctx={ctx} />
      {!state.votingStarted ? (
        <>
          {d.covert ? <CovertOutcomes d={d} ctx={ctx} /> : null}
          <section className={kit.card} aria-label="Before voting">
            <p className={kit.eyebrow}><span>Before voting</span></p>
            <BeforeVotingRows ctx={ctx} />
            {d.covert && !d.outcomes ? <p className={kit.sub}>Voting starts once the speaker has read out the hidden agenda's outcomes.</p> : null}
            <Button kind="primary" size="tall" block disabled={w.pending || (d.covert && !d.outcomes)}
              onClick={() => w.write([Events.StartVotingEvent()], "Voting started")}>Start voting</Button>
          </section>
        </>
      ) : (
        <>
          {who && !d.votes.has(who) && canVote(d, ctx, who) ? (
            <section className={cx(kit.card, styles.hero)} style={{ ["--c" as string]: pcolor(factions[who]?.color) }} aria-label={upNext && upNext !== seat ? `Up next: ${short(upNext)} votes` : "Your vote"}>
              <VoteForm key={`${agenda.id}:${who}`} d={d} ctx={ctx} faction={who} />
            </section>
          ) : null}
          <VotesCard d={d} ctx={ctx} order={order} />
          <ResolveCard d={d} ctx={ctx} order={order} />
          <DictatePolicyRows ctx={ctx} />
        </>
      )}
      <EndAgendaEarly ctx={ctx} round={state.round ?? 0} />
    </>
  );
}

// Upstream keeps a locked "Start Next Round" under the votes the whole phase:
// for a house rule, a mistake, or an agenda that can't be revealed.
function EndAgendaEarly({ ctx, round }: { ctx: Ctx; round: number }) {
  const { w } = ctx;
  const [asking, setAsking] = useState(false);
  const next = round + 1;
  return (
    <section className={kit.card} aria-label="End the agenda phase">
      {asking ? (
        <>
          <p className={kit.confirm}>Skip the rest of the agenda phase and start round {next}?</p>
          <div className={kit.buttons}>
            <Button kind="primary" disabled={w.pending} onClick={() => w.write([Events.AdvancePhaseEvent()], `Round ${next} started`)}>Start round {next}</Button>
            <Button onClick={() => setAsking(false)}>Keep going</Button>
          </div>
        </>
      ) : <Button kind="quiet" onClick={() => setAsking(true)}>End the agenda phase now</Button>}
    </section>
  );
}

function electText(elect: OutcomeType) {
  return elect === "For/Against" ? "For or against" : `Elect a ${elect.toLowerCase()}`;
}

function AgendaCard({ d, agendaNum, again, ctx }: { d: AgendaData; agendaNum: number; again?: boolean; ctx: Ctx }) {
  const a = d.agenda!;
  const times = useAgendaTimes();
  const elect = !d.covert ? electText(a.elect) : d.outcomes ? `Hidden agenda: ${electText(d.outcomes).toLowerCase()}` : "The speaker reads out the hidden agenda's outcomes";
  return (
    <section className={kit.card} aria-label="Agenda">
      <p className={kit.eyebrow}><span>Agenda {agendaNum} of 2 · {a.type === "LAW" ? "Law" : "Directive"}{again ? " · voted on again" : ""}</span>
        {/* Before voting, a wrong reveal can be taken back (upstream's HIDE_AGENDA without a veto). */}
        {!d.state.votingStarted ? <Button kind="quiet" disabled={ctx.w.pending} onClick={() => ctx.w.write([Events.HideAgendaEvent(a.id)], `Took back ${a.name}`, d.speaker)}>Take it back</Button> : null}
      </p>
      <h2 className={kit.title}>{a.name}</h2>
      <p className={kit.sub}><b>{elect}.</b> {a.description}</p>
      <p className={kit.sub}>On this agenda for <span className={kit.num}>{fmtDuration(times[agendaNum - 1] ?? 0)}</span> of game time.</p>
    </section>
  );
}

// Covert Legislation, before voting: the speaker draws the next agenda in secret
// and reads out what kind of outcome it has. Upstream's RevealOutcomes offers
// every outcome type that some agenda in the game elects.
export function CovertOutcomes({ d, ctx }: { d: AgendaData; ctx: Ctx }) {
  const { w, short, seat } = ctx;
  const types = [...new Set(Object.values(d.agendas).filter((a): a is Agenda => !!a && !a.target && a.elect !== "???").map((a) => a.elect))];
  const [pick, setPick] = useState<Optional<OutcomeType>>(d.outcomes);
  // Another phone's answer replaces a pick not confirmed here: confirming it would overwrite theirs and take off the riders it rules out.
  const [seen, setSeen] = useState(d.outcomes);
  if (seen !== d.outcomes && !w.pending) { setSeen(d.outcomes); setPick(d.outcomes); }
  const helpSpeaker = d.speaker !== seat;
  const name = (t: OutcomeType) => (t === "For/Against" ? "For or against" : outcomeString(t, d.intl));
  // The cards recorded before a change stay (seam S24), but for a rider on an outcome the new kind doesn't have: this tap takes it off and says so.
  // One that another phone saved just before or after the change is still there: Confirm stays for it.
  const fits = pick && d.agenda ? getTargets({ ...d.agenda, elect: pick }, ctx.factions, d.strategyCards, d.planets, d.agendas, d.objectives, d.options, d.intl).map((t) => t.id as string) : [];
  const off = pick ? getPlayedRiders(d.currentTurn).filter((r) => r.faction && r.outcome && !fits.includes(r.outcome)) : [];
  const change = pick !== d.outcomes;
  const offNames = off.map((r) => `${short(r.faction)}'s ${riderString(r.rider, d.intl)} on ${outcomeLabel(d, ctx, r.outcome)}`).join(", ");
  // That Confirm sends only the removal: the outcomes sent again would undo a "Start voting" from another phone, with the votes since.
  const takeOff = async () => {
    const { log, ...seen } = w.seen(), events = off.map((r) => Events.PlayRiderEvent(r.rider, r.faction, r.outcome));
    if (!(await w.choose("covert-outcomes", off.map((r) => Events.UnplayRiderEvent(r.rider)), `Taken off, play it again if it still applies: ${offNames}`, d.speaker))) return;
    // Undo plays it as it was, and is refused if it was played again since: it says this phone showed it off.
    w.undoWith(events, `Put back: ${offNames}`, d.speaker, { ...seen, log: log.filter((e) => e.data.action !== "PLAY_RIDER") });
  };
  return (
    <section className={kit.card} aria-label="Covert Legislation">
      <p className={kit.eyebrow}><span>Covert Legislation</span></p>
      <p className={kit.sub}>{helpSpeaker ? `${short(d.speaker)} draws the next agenda without showing anyone, then reads out its outcomes.` : "Draw the next agenda without showing anyone, then read out its outcomes."} Everyone votes on those. The hidden agenda is shown when this one resolves.</p>
      <Choices label="The hidden agenda's outcomes" value={pick} onChange={setPick} options={types.map((t) => ({ value: t, label: name(t) }))} />
      {pick && (change || off.length) ? (
        <>
          <p className={kit.confirm}>{!change ? `The hidden agenda has no outcome for this prediction. Take it off: ${offNames}?` : <>The hidden agenda is {pick === "For/Against" ? "voted for or against" : `an election: ${name(pick).toLowerCase()}`}?{offNames ? ` A prediction it has no outcome for is taken off, and Undo won't bring it back: ${offNames}.` : ""}</>}</p>
          <Button kind="primary" block forOther={helpSpeaker} disabled={w.pending}
            onClick={() => !change ? takeOff() : w.choose("covert-outcomes", [Events.SelectEligibleOutcomesEvent(pick), ...off.map((r) => Events.UnplayRiderEvent(r.rider))], `Covert Legislation's outcomes: ${name(pick)}${offNames ? `; taken off, play it again if it still applies: ${offNames}` : ""}`, d.speaker)}>Confirm</Button>
        </>
      ) : null}
    </section>
  );
}

// The vote itself: outcome, then how many, capped at what's available.
export function VoteForm({ d, ctx, faction, onDone }: { d: AgendaData; ctx: Ctx; faction: FactionId; onDone?: () => void }) {
  const { short, w, seat, factions } = ctx;
  // The vote as the form showed it when it opened: another phone's vote since then refuses this one.
  // After a failed save the form follows the live vote: a lost answer may have saved it, and a refusal was said.
  const [opened, setOpened] = useState<Optional<Seen>>(w.seen);
  const avail = available(d, ctx, faction);
  // Executive Order votes in the action phase; upstream always asks for the votes each player has there (VotingColumn's manualVotes), and doesn't save them.
  const eo = d.state.phase !== "AGENDA";
  const targets = getTargets(d.ballot, factions, d.strategyCards, d.planets, d.agendas, d.objectives, d.options, d.intl).filter((t) => t.id !== "Abstain");
  // Changing a vote starts from the one cast.
  const before = d.votes.get(faction);
  const [target, setTarget] = useState<Optional<string>>(before?.votes && before.target !== "Abstain" ? before.target : undefined);
  // Without planets tracked, players set the votes they have (upstream's ManualVoteCount).
  const manual = eo || (!ctx.tracks("PLANETS") && !d.repGov);
  const [have, setHave] = useState(avail);
  const max = eo ? have : avail;
  // A vote over what's available stays as cast (the app's count can be wrong).
  const [n, setN] = useState(before?.votes || max);
  // Once a new count is saved, the vote starts from all of it.
  // Only when the count changes, so a recorded vote reopened from the Votes list keeps its count
  // (comparing with the last count, not a first-run flag, also holds under Strict Mode's double effects).
  const lastAvail = useRef(avail);
  useEffect(() => { if (manual && !eo && lastAvail.current !== avail) { setHave(avail); setN(avail); } lastAvail.current = avail; }, [manual, eo, avail]);
  const [q, setQ] = useState("");
  // Extra votes: bonus cards (played with the vote) and any others by hand.
  const played = playedBonuses(d, faction);
  const [bonuses, setBonuses] = useState<string[]>(played);
  const [extra, setExtra] = useState(before?.extraVotes ?? 0);
  const [showExtra, setShowExtra] = useState(played.length > 0 || extra > 0);
  // A bonus recorded or taken back elsewhere while the form is open (Now's "Played an action card?", another
  // phone) is followed; left as it was, casting would undo it. Not during this phone's own save, which plays them itself.
  const [seenPlayed, setSeenPlayed] = useState(played);
  const added = played.filter((id) => !seenPlayed.includes(id));
  if (!w.pending && (added.length || seenPlayed.some((id) => !played.includes(id)))) {
    setSeenPlayed(played);
    setBonuses([...(showExtra ? bonuses : []).filter((id) => played.includes(id) || !seenPlayed.includes(id)), ...added.filter((id) => !showExtra || !bonuses.includes(id))]);
    if (added.length && !showExtra) { setShowExtra(true); setExtra(0); }
  }
  const offered = VOTE_BONUSES.filter((b) => played.includes(b.id) || bonusOffered(b, faction, target, d.currentTurn, { predictive: hasTech(factions[faction], d.techs["Predictive Intelligence"]), planets: d.planets }));
  const using = showExtra ? bonuses.filter((id) => offered.some((b) => b.id === id)) : [];
  const extraVotes = showExtra ? extra : 0;
  const total = voteTotal(d, faction, n, extraVotes, using);
  const many = targets.length > 8;
  const shown = many ? targets.filter((t) => !q || t.name.toLowerCase().includes(q.toLowerCase())) : targets;
  const label = (id: string) => outcomeLabel(d, ctx, id);
  const s = (k: number) => (k === 1 ? "" : "s");
  const cast = async (votes: number) => {
    const t = votes ? target! : "Abstain";
    const keep = votes ? using : [];
    // Play the bonus cards newly used, take back the ones dropped (abstaining drops them all).
    const plays = VOTE_BONUSES.flatMap((b): GameUpdateData[] => {
      const was = played.includes(b.id), now = keep.includes(b.id);
      if (was === now) return [];
      if (b.promissory) return [now ? Events.PlayPromissoryNoteEvent(b.id, faction) : Events.UnplayPromissoryNoteEvent(b.id, faction)];
      return [now ? Events.PlayActionCardEvent(b.id, faction) : Events.UnplayActionCardEvent(b.id, faction)];
    });
    const sum = voteTotal(d, faction, votes, votes ? extraVotes : 0, keep);
    const text = votes ? `${short(faction)} cast ${sum} vote${s(sum)} for ${label(t)}` : `${short(faction)} abstained`;
    if (await w.write([...plays, Events.CastVotesEvent(faction, votes, votes ? extraVotes : 0, t)], text, faction, opened)) onDone?.();
    else setOpened(undefined);
  };
  return (
    <>
      <p className={kit.eyebrow}><span>{faction === seat ? "Your vote" : `${short(faction)}'s vote`}</span><span className={kit.num}>{max} available</span></p>
      {manual ? (
        <div className={kit.section} role="group" aria-label="Votes available">
          <p className={kit.label}>Votes {faction === seat ? "you have" : `${short(faction)} has`}</p>
          <Stepper value={have} min={0} max={99} less="One fewer vote available" more="One more vote available" onChange={(v) => { setHave(v); if (eo) setN(n === have ? v : n > have ? n : Math.min(n, v)); }} />
          {!eo && have !== max ? (
            <Button block disabled={w.pending} onClick={async () => {
              await w.write([Events.ManualVoteUpdateEvent(faction, have - max + overcast(d, factions[faction]))], `${short(faction)} has ${have} vote${s(have)} available`, faction);
            }}>Save: {have} available</Button>
          ) : null}
        </div>
      ) : null}
      {many ? <input className={kit.search} type="search" placeholder="Find an outcome" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find an outcome" /> : null}
      <Choices label={d.ballot?.elect === "Player" ? "Who should be elected?" : "For which outcome?"} value={target} onChange={setTarget}
        options={shown.map((t) => ({ value: t.id, label: ctx.isFaction(t.id) ? <Chip faction={t.id as FactionId} factions={factions} short={short} small player={false} /> : label(t.id) }))} />
      <p className={kit.label}>How many votes?</p>
      {/* Upstream's softMax: going over what's available warns but isn't blocked (an attachment or planet not entered). */}
      <Stepper value={n} min={0} max={99} less="One fewer vote" more="One more vote" onChange={setN} />
      {n > max ? (
        <p className={kit.sub} role="note">
          {eo ? `${n} is more than the ${max} vote${s(max)} set above.`
            : `${n} is more than the ${max} vote${s(max)} ${faction === seat ? "you have" : `${short(faction)} has`} available. Cast them anyway if the app has it wrong.`}
        </p>
      ) : null}
      <Switch label="Extra votes" detail="Distinguished Councilor, Predictive Intelligence, Bribery and the like" checked={showExtra} onChange={setShowExtra} />
      {showExtra ? (
        <div className={kit.section} role="group" aria-label="Extra votes">
          {offered.map((b) => (
            <Switch key={b.id} label={`${b.id}: +${b.votes}`} detail={b.note} checked={bonuses.includes(b.id)}
              onChange={(on) => setBonuses(on ? [...bonuses, b.id] : bonuses.filter((x) => x !== b.id))} />
          ))}
          <p className={kit.label}>Other extra votes</p>
          <Stepper value={extra} min={0} max={99} less="One fewer extra vote" more="One more extra vote" onChange={setExtra} />
          <p className={kit.sub}>Votes that don't come from planets' influence, such as Xxcha's commander or trade goods spent with Bribery.</p>
        </div>
      ) : null}
      <Button kind="primary" size="tall" block disabled={w.pending || !target || n < 1} onClick={() => cast(n)}
        detail={target && total !== n ? `${n} from planets, ${total - n} extra${faction === "Argent Flight" && !d.repGov ? " (with Zeal)" : ""}` : undefined}>
        {!target ? "Choose an outcome" : `Cast ${faction === seat ? "" : `${short(faction)}'s `}${total} vote${s(total)} for ${label(target)}`}
      </Button>
      <Button block disabled={w.pending} onClick={() => cast(0)}>Abstain</Button>
      <p className={kit.sub}>
        {eo ? "Executive Order: set the votes each player has. Only the vote itself is recorded." : d.repGov ? "Representative Government: one vote each." : manual ? "This game doesn't track planets, so each player sets the votes they have." : "The influence of your planets, less votes spent on the first agenda."}
      </p>
    </>
  );
}

// A player the app says can't vote still counts once a vote is recorded for them
// (someone let them vote anyway).
const counts = (d: AgendaData, ctx: Ctx, id: FactionId) => canVote(d, ctx, id) || d.votes.has(id);

export function VotesCard({ d, ctx, order }: { d: AgendaData; ctx: Ctx; order: FactionId[] }) {
  const { factions, short, open } = ctx;
  const tally = computeVotes(d.agenda, d.currentTurn, d.numFactions, d.repGov);
  const eligible = order.filter((id) => counts(d, ctx, id));
  const next = eligible.find((id) => !d.votes.has(id));
  return (
    <section className={kit.card} aria-label="Votes">
      <p className={kit.eyebrow}><span>Votes</span><span className={kit.num}>{eligible.filter((id) => d.votes.has(id)).length} of {eligible.length}</span></p>
      {Object.keys(tally).length ? (
        <div className={kit.line} style={{ flexWrap: "wrap", gap: 6 }}>
          {Object.entries(tally).map(([t, v]) => <Tag key={t} tone="done">{outcomeLabel(d, ctx, t)}: <b className={kit.num}>{v}</b></Tag>)}
        </div>
      ) : null}
      <Rows flush>
        {order.map((id) => {
          const v = d.votes.get(id);
          const can = canVote(d, ctx, id);
          // Why they can't vote goes under the name: "Can't vote: Assassinate Representative" is too wide for the row's end on a phone.
          const why = whyNoVote(d, ctx, id)?.replace(/^Can't vote(: )?/, "");
          return (
            <RowLink key={id} onClick={() => open({ kind: "vote", faction: id })} label={`${short(id)}: vote`}
              title={<Chip faction={id} factions={factions} short={short} small />} detail={why ? why[0]!.toUpperCase() + why.slice(1) : undefined}
              end={v ? <Tag tone="done">{v.target === "Abstain" || !v.votes ? "Abstained" : `${voteTotal(d, id, v.votes, v.extraVotes ?? 0, playedBonuses(d, id))} · ${outcomeLabel(d, ctx, v.target)}`}</Tag>
                : !can ? "Can't vote" : id === next ? <Tag tone="now">Up next</Tag> : "Waiting"} />
          );
        })}
      </Rows>
      <p className={kit.sub}>Tap a player to enter or change the votes they cast.</p>
    </section>
  );
}

function leadersOf(tally: Record<string, number>) {
  const max = Math.max(0, ...Object.values(tally));
  return max ? Object.keys(tally).filter((t) => tally[t] === max) : [];
}

export function ResolveCard({ d, ctx, order }: { d: AgendaData; ctx: Ctx; order: FactionId[] }) {
  const { short, open, w, seat } = ctx;
  const tally = computeVotes(d.agenda, d.currentTurn, d.numFactions, d.repGov);
  const leaders = leadersOf(tally);
  const toVote = order.filter((id) => counts(d, ctx, id) && !d.votes.has(id));
  const waiting = toVote.length;
  // Upstream's "Remaining Votes", agenda phase only (Executive Order reuses this card in
  // the action phase, when planets are exhausted): could the players still to vote change the result?
  const left = toVote.reduce((n, id) => n + remainingVotes(d, ctx, id), 0);
  const outlook = `with ${left} vote${left === 1 ? "" : "s"} left: ${voteOutlook(tally, left).canChange ? "" : "not "}enough to change the result`;
  const status = !leaders.length ? "No votes yet" : leaders.length > 1 ? `Tied: ${leaders.map((t) => outcomeLabel(d, ctx, t)).join(", ")}` : `Leading: ${outcomeLabel(d, ctx, leaders[0])} with ${tally[leaders[0]!]}`;
  return (
    <section className={kit.card} aria-label="Resolve">
      <p className={kit.eyebrow}><span>Result</span></p>
      <h2 className={kit.title}>{status}</h2>
      <p className={kit.sub}>{waiting ? `${waiting} still to vote${d.state.phase === "AGENDA" ? `, ${outlook}` : ""}. ` : "Everyone has voted. "}{d.speaker === seat ? "Resolving is your job as speaker." : `Resolving is ${short(d.speaker)}'s job as speaker.`}</p>
      <Button kind={waiting ? "secondary" : "primary"} block forOther={d.speaker !== seat} disabled={w.pending}
        onClick={() => open({ kind: "resolve", as: d.speaker })}>{d.speaker === seat ? "Resolve the agenda" : `Resolve for ${short(d.speaker)}`}</Button>
    </section>
  );
}

// ---------- sheets ----------

export function AgendaSheet({ sheet, close, ctx }: { sheet: Extract<Sheet, { kind: "agenda" | "vote" | "resolve" }>; close: () => void; ctx: Ctx }) {
  const d = useAgendaData();
  // "Let them vote anyway": on this device only, not saved (upstream's overrideVotingBlock).
  const [allowed, setAllowed] = useState<Optional<FactionId>>();
  if (useAgendaMoved(d, ctx.w, close)) return null;
  if (sheet.kind === "agenda") return <RevealAgendaSheet d={d} as={sheet.as} close={close} ctx={ctx} />;
  if (sheet.kind === "vote") {
    const can = canVote(d, ctx, sheet.faction);
    // A vote already recorded means someone let them vote: changing it needs no override.
    const voting = can || d.votes.has(sheet.faction) || allowed === sheet.faction;
    return (
      <KitSheet title={`${ctx.short(sheet.faction)} votes`} close={close}>
        {sheet.faction !== ctx.seat ? <p className={kit.sub}>You're casting {ctx.short(sheet.faction)}'s votes.{ctx.seat ? " The log says you entered them." : ""}</p> : null}
        {d.votes.has(sheet.faction) ? <p className={kit.sub}>This replaces their vote.</p> : null}
        {voting && d.agenda ? <VoteForm d={d} ctx={ctx} faction={sheet.faction} onDone={close} /> : (
          <>
            <div className={kit.line} style={{ flexWrap: "wrap", gap: 8 }}>
              <p className={kit.sub}>{ctx.short(sheet.faction)} can't vote on this agenda.</p>
              {d.agenda ? <Button onClick={() => setAllowed(sheet.faction)}>Let them vote anyway</Button> : null}
            </div>
            {d.agenda ? <p className={kit.sub}>For when the app has it wrong: Xxcha's commander lets Nekro vote, or a rider, Political Secret or Public Execution was recorded by mistake.</p> : null}
          </>
        )}
      </KitSheet>
    );
  }
  return <ResolveSheet d={d} as={sheet.as} close={close} ctx={ctx} />;
}

function RevealAgendaSheet({ d, as, close, ctx }: { d: AgendaData; as?: FactionId; close: () => void; ctx: Ctx }) {
  const [q, setQ] = useState("");
  const all = Object.values(d.agendas).filter((a): a is Agenda => !!a && (!q || a.name.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => a.name.localeCompare(b.name));
  const list = all.filter((a) => !a.resolved);
  // A resolved agenda can come back once the deck is reshuffled (upstream's AgendaSelect lists them too).
  const resolved = all.filter((a) => a.resolved && !(a.type === "LAW" && a.passed));
  const row = (a: Agenda) => (
    <RowAction key={a.id} verb="Reveal" disabled={ctx.w.pending} title={a.name} detail={`${a.type === "LAW" ? "Law" : "Directive"} · ${a.elect}`}
      onClick={async () => {
        if (await ctx.w.write([Events.RevealAgendaEvent(a.id)], `Agenda revealed: ${a.name}`, as)) close();
      }} />
  );
  return (
    <KitSheet title="Reveal an agenda" close={close}>
      <input className={kit.search} type="search" placeholder="Find the agenda you flipped" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find the agenda you flipped" />
      <Rows>{list.map(row)}</Rows>
      {resolved.length ? (
        <>
          <p className={kit.label}>Already resolved (back after a reshuffle)</p>
          <Rows>{resolved.map(row)}</Rows>
        </>
      ) : null}
    </KitSheet>
  );
}

function ResolveSheet({ d, as, close, ctx }: { d: AgendaData; as?: FactionId; close: () => void; ctx: Ctx }) {
  const { w } = ctx;
  const tally = computeVotes(d.agenda, d.currentTurn, d.numFactions, d.repGov);
  const leaders = leadersOf(tally);
  // A clear winner resolves as is; a tie (or no votes) is the speaker's choice.
  const choices = leaders.length ? leaders
    : getTargets(d.ballot, ctx.factions, d.strategyCards, d.planets, d.agendas, d.objectives, d.options, d.intl).map((t) => t.id).filter((t) => t !== "Abstain");
  const [pick, setPick] = useState<Optional<string>>(leaders.length === 1 ? leaders[0] : undefined);
  // The sheet follows the live votes: if the leaders change while it is open, the pick
  // follows them (a clear winner, or the speaker chooses again) and the sheet says so.
  const leadKey = [...leaders].sort().join("|");
  const [seenLead, setSeenLead] = useState(leadKey);
  // Against the leaders at open, so a store reset after a failed save (a blink of no votes) doesn't say "changed".
  const [openLead] = useState(leadKey);
  const changed = leadKey !== openLead;
  if (seenLead !== leadKey) {
    setSeenLead(leadKey);
    setPick(leaders.length === 1 ? leaders[0] : pick && leaders.includes(pick) ? pick : undefined);
  }
  // Covert Legislation: the speaker shows the hidden agenda, and it resolves with the vote.
  const [hidden, setHidden] = useState<Optional<AgendaId>>(d.subAgenda);
  const [q, setQ] = useState("");
  const [warned, setWarned] = useState<string>(); // the missing follow-up Confirm has spoken of (below)
  if (!d.agenda) return null; // no hook below this: the resolve itself takes the agenda off the table while the sheet is open
  const agenda = d.agenda;
  const tie = leaders.length !== 1;
  const hiddenList = Object.values(d.agendas).filter((a): a is Agenda => !!a && a.id !== agenda.id && a.elect === d.outcomes)
    .sort((a, b) => Number(!!a.resolved) - Number(!!b.resolved) || a.name.localeCompare(b.name));
  const hiddenName = hidden ? d.agendas[hidden]?.name ?? hidden : undefined;
  const ready = !!pick && (!d.covert || !!hidden);
  // The riders on the winning outcome pay out on resolve (upstream adds the Imperial Rider's point and
  // the Politics Rider's speaker itself): say each payout before and after, and in the log line.
  const paid = pick ? ridersPaid(getPlayedRiders(d.currentTurn), pick) : [];
  const payouts = riderPayoutText(paid, ctx.short);
  const speakerNote = payouts ? `; ${payouts}` : "";
  // Miscount Disclosed (also as the hidden agenda) sends the elected law back to be voted on again: it is repealed
  // first, in this turn, and its own vote comes next (sentBack.ts).
  const law = pick && sendsBack(d.covert ? hidden : agenda.id, d.state.phase) ? d.agendas[pick as AgendaId] : undefined;
  const byHand = pick && voteByHand(d.covert ? hidden : agenda.id, d.state.phase, d.agendas[pick as AgendaId]?.name); // an Executive Order's
  // What the outcome calls for and isn't recorded yet (Incentive Program's objective, a planet, a relic): Confirm
  // says so once and a second Confirm resolves anyway. `warned` is what it was said about.
  const owed = pick && ready ? followUpOwed(d, d.covert ? hidden : agenda.id, pick, ctx) : undefined;
  const missing = owed ? `${pick}|${owed}` : undefined;
  const resolve = async () => {
    if (!pick || !ready) return;
    if (missing && warned !== missing) { setWarned(missing); return; }
    const events: GameUpdateData[] = [
      ...(law?.passed && law.target ? [Events.RepealAgendaEvent(law.id, law.target)] : []),
      ...(tie ? [Events.SpeakerTieBreakEvent(pick)] : []),
      ...(d.covert && hidden && hidden !== d.subAgenda ? [Events.SelectSubAgendaEvent(hidden)] : []),
      paid.length ? (() => { const r = Events.ResolveAgendaEvent(agenda.id, pick); return { ...r, event: { ...r.event, paid } } as GameUpdateData; })() : Events.ResolveAgendaEvent(agenda.id, pick),
    ];
    const label = (d.covert ? `${agenda.name} (${hiddenName}): ${outcomeLabel(d, ctx, pick)}` : `${agenda.name}: ${outcomeLabel(d, ctx, pick)}`) + (law ? ", to be voted on again" : "") + speakerNote;
    if (await w.write(events, label, as)) close();
  };
  const passes = (name: string) => d.ballot?.elect !== "For/Against"
    ? `${outcomeLabel(d, ctx, pick)} is elected: ${name}?` : pick === "For" ? `${name} passes?` : `${name} is voted down?`;
  return (
    <KitSheet title={`Resolve ${agenda.name}`} close={close}>
      {changed ? <p className={kit.confirm} role="status">The votes changed while this was open: {!leaders.length ? "nobody has votes now" : leaders.length > 1 ? `now tied between ${leaders.map((t) => outcomeLabel(d, ctx, t)).join(" and ")}` : `${outcomeLabel(d, ctx, leaders[0])} leads with ${tally[leaders[0]!]}`}. Check the outcome before you confirm.</p> : null}
      {tie ? <p className={kit.sub}>{leaders.length ? "The vote is tied." : "Nobody voted."} The speaker chooses the outcome.</p> : null}
      <Choices label="Outcome" hideLabel={!tie} value={pick} onChange={setPick}
        options={choices.map((t) => ({ value: t, label: outcomeLabel(d, ctx, t), note: tally[t] ? `${tally[t]} votes` : undefined }))} />
      {d.covert ? (
        <div className={kit.section}>
          <p className={kit.sub}>Show the hidden agenda. It resolves with this outcome.</p>
          {hiddenList.length > 8 ? <input className={kit.search} type="search" placeholder="Find the hidden agenda" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find the hidden agenda" /> : null}
          <Choices list label="Which agenda was it?" value={hidden} onChange={(v) => setHidden(v as AgendaId)}
            options={hiddenList.filter((a) => !q || a.name.toLowerCase().includes(q.toLowerCase()) || a.id === hidden).map((a) => ({ value: a.id as string, label: a.name, note: a.resolved ? "already resolved" : a.type === "LAW" ? "Law" : "Directive" }))} />
        </div>
      ) : null}
      {pick && ready ? <ResolveFollowUps d={d} ctx={ctx} agendaId={d.covert ? hidden : agenda.id} outcome={pick} /> : null}
      {pick && ready ? (
        <>
          <p className={kit.confirm}>{passes(d.covert ? hiddenName ?? agenda.name : agenda.name)}{payouts ? ` ${payouts}.` : ""}{law ? ` ${law.name} is voted on again next, as if it were just revealed. Until then it is out of play, with anything it gave.` : ""}</p>
          {byHand ? <p className={kit.confirm} role="note">After Confirm: {byHand}</p> : null}
          {missing && warned === missing ? <p className={kit.confirm} role="alert">Not recorded yet: {owed}. Record it above, or tap Confirm again to resolve without it.</p> : null}
          <Button kind="primary" size="tall" block disabled={w.pending} onClick={resolve}>Confirm</Button>
        </>
      ) : null}
    </KitSheet>
  );
}
