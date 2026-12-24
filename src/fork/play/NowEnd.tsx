"use client";
// The end of the game: a banner when someone reaches the target, and the
// game-over screen (results, points by source, time per player).
import { useState } from "react";
import { useActionLog, useOptions, useTimers } from "../../context/dataHooks";
import { useObjectives } from "../../context/objectiveDataHooks";
import { Events } from "../../util/api/events";
import { computeVPs } from "../../util/factions";
import { useCompleteOrderedFactionIds } from "../../context/gameDataHooks";
import { useFinalPhase, useGameState } from "../../context/stateDataHooks";
import { combats as combatsOf, fmtDuration, playClock, timeByPlayer } from "./logic";
import styles from "./play.module.scss";
import { endTieBreak, gameResult, resultLine, settledByOrder, sideTotal, type SaidWinner } from "./rules";
import { useNow, useRace, type Ctx } from "./ui";
import { Optional } from "../../util/types/types";
import { Button, Chip, Choices, cx, kit, pcolor, RowLink, Rows } from "../ui/kit";
import { DM_OPEN_GRACE_MS } from "../dms/model";

const GRACE_MIN = Math.round(DM_OPEN_GRACE_MS / 60_000);

// Upstream's results page (points and technologies by round, map lapse, timers).
export function ResultsRow({ open }: Pick<Ctx, "open">) {
  return <Rows><RowLink onClick={() => open({ kind: "results" })} title="How the game went" detail="Points and technology by round, the map by round, time per player" /></Rows>;
}

// Who has reached the target, as sides: a player, or a pair of partners in an
// alliance game. Upstream's header offers "End Game" on the same condition
// (reachedGroups): alliance-combined counts partners' points together;
// alliance-separate needs one partner at the target and the other at the
// secondary target.
export function useReachedTarget(factions: Ctx["factions"]) {
  const options = useOptions();
  const objectives = useObjectives();
  const target = options["victory-points"] ?? 10;
  const secondary = options["secondary-victory-points"] ?? 0;
  const variant = options["game-variant"];
  const alliance = variant === "alliance-combined" || variant === "alliance-separate" ? variant : undefined;
  const ids = Object.values(factions).filter((f): f is Faction => !!f).map((f) => f.id);
  const vps: Record<string, number> = Object.fromEntries(ids.map((id) => [id, computeVPs(factions, id, objectives)]));
  const partners = Object.fromEntries(ids.map((id) => [id, factions[id]?.alliancePartner]));
  // The earliest in initiative order first in the action and status phases, else in
  // speaker order (endTieBreak, as upstream). `settled`: that order also says who won.
  const { phase } = useGameState();
  const log = useActionLog();
  const rule = endTieBreak(phase);
  const order = useCompleteOrderedFactionIds(rule);
  const rules = { variant, points: vps, partners, target, secondary, order };
  const result = gameResult(rules);
  const sides = result.reached;
  const settled = sides.length === 1 || (sides.length > 1 && settledByOrder(rules, phase, log, objectives));
  const points = (id: FactionId) => vps[id] ?? 0;
  const total = (side: readonly FactionId[]) => sideTotal(side, vps);
  const line = (name: (id: FactionId) => string) => resultLine(result, { variant, points: vps, rule, name });
  return { target, secondary, alliance, sides, settled, points, total, rule, line };
}

// The last step before the game ends: who wins, and why. With several players at the
// target the one who got there first wins, so the table says who that was, unless
// this status phase's scoring settles it (it can still say otherwise). The answer
// goes with END_GAME, for the game-over screen and Discord (gameResult).
function EndConfirm({ ctx, close }: { ctx: Ctx; close: () => void }) {
  const { factions, short, w } = ctx;
  const { target, alliance, sides, settled, points, total, rule, line } = useReachedTarget(factions);
  const [picked, setPicked] = useState<Optional<string>>();
  const names = (side: readonly FactionId[]) => side.map((id) => short(id)).join(" and ");
  const several = sides.length > 1;
  const usual = settled ? sides[0] : undefined;
  const side = sides.find((s) => (s as string[]).includes(picked ?? "")) ?? usual;
  const byOrder = side === usual;
  const pts = side ? `${alliance === "alliance-separate" ? `${points(side[0]!)} and ${points(side[1]!)}` : total(side)} point${!alliance && total(side) === 1 ? "" : "s"}${alliance === "alliance-combined" ? " together" : ""}` : "";
  const behind = side ? sides.filter((s) => s !== side && (!byOrder || !alliance || total(s) === total(side))) : [];
  const why = !behind.length ? "" : byOrder ? `, ahead of ${behind.map((s) => (total(s) === total(side!) ? names(s) : `${names(s)} (${total(s)})`)).join(" and ")} on ${rule === "INITIATIVE" ? "initiative" : "speaker order"}` : `, the first to reach ${target}`;
  // "alone": nobody else was there, so nobody was asked. A point entered after the end keeps this winner (NowEnd).
  const said: Optional<SaidWinner> = side ? { winner: side[0]!, by: !several ? "alone" : byOrder ? "order" : "table" } : undefined;
  const end = Events.EndGameEvent();
  return (
    <>
      {several ? (
        <>
          <Choices label={`Who reached ${target} first?`} value={side?.[0]} onChange={(v) => setPicked(v)}
            options={sides.map((s) => ({ value: s[0]! as string, label: names(s), note: `${total(s)} points` }))} />
          <p className={kit.sub}>{settled ? "They got there in this status phase, so the first in initiative order wins." : `Whoever got there first wins, and the app can't tell who that was.${alliance ? "" : " In one status phase, that's the first in initiative order. If one agenda gave them both the points, it's the first in speaker order."}`}</p>
        </>
      ) : null}
      {side || !several ? <p className={kit.confirm}>{side ? `End the game with ${names(side)} the winner${side.length > 1 ? "s" : ""} on ${pts}${why}?` : `End the game? ${line(short)}.`}</p> : null}
      <p className={kit.sub}>Direct messages open to every player with a seat {GRACE_MIN} minutes after the game ends.</p>
      <div className={kit.buttons}>
        <Button kind="primary" disabled={w.pending || (several && !side)} onClick={() => w.write([said ? { ...end, event: { ...end.event, ...said } } as GameUpdateData : end], "The game ended")}>End the game</Button>
        <Button onClick={close}>Keep playing</Button>
      </div>
    </>
  );
}

export function GameEndBanner(ctx: Ctx) {
  const { factions, short, w } = ctx;
  const { target, secondary, alliance, sides, points, total } = useReachedTarget(factions);
  const [asking, setAsking] = useState(false);
  if (!sides.length) {
    // A score taken back and given again starts over, not on the last step.
    if (asking) setAsking(false);
    return null;
  }
  const names = (side: readonly FactionId[]) => side.map((id) => short(id)).join(" and ");
  const pts = (n: number) => `${n} point${n === 1 ? "" : "s"}`;
  const top = sides[0]!;
  const headline = alliance === "alliance-combined"
    ? sides.map((s, i) => (i ? `${names(s)} ${total(s)}` : `${names(s)} have ${pts(total(s))} together`)).join(", and ")
    : alliance === "alliance-separate"
      ? sides.map((s) => `${short(s[0])} has ${pts(points(s[0]!))} and ${short(s[1])} ${points(s[1]!)}`).join("; ")
      : sides.length > 1 ? `${sides.map(names).join(" and ")} have ${target} points or more` : `${names(top)} has ${pts(total(top))}`;
  const ends = alliance === "alliance-combined"
    ? `The game ends when an alliance reaches ${target} points together.`
    : alliance === "alliance-separate"
      ? `The game ends when a player reaches ${target} points and their partner at least ${secondary}.`
      : `The game ends when someone reaches ${target}.`;
  return (
    <section className={cx(kit.card, styles.hero)} aria-label="Game end">
      <p className={kit.eyebrow}><span>{target} points</span></p>
      <h2 className={kit.title}>{headline}</h2>
      <p className={kit.sub}>{ends} If a score was a mistake, fix it and keep playing.</p>
      {asking ? <EndConfirm ctx={ctx} close={() => setAsking(false)} />
        : <Button kind="primary" size="tall" block disabled={w.pending} onClick={() => setAsking(true)}>End the game</Button>}
    </section>
  );
}

// From round 9 all five stage II objectives are out. When the speaker has none left
// to reveal, the game ends and the most points wins (rule 61.15). The app doesn't
// track the deck, so it says when and leaves the call to the table.
export const LAST_REVEAL_ROUND = 8;
export function LastObjective(ctx: Ctx) {
  const [asking, setAsking] = useState(false);
  return (
    <div className={kit.section} role="group" aria-label="No objective left">
      <p className={kit.sub}>All five stage II objectives should be out by now. If none is left to reveal, the game ends once everyone has scored, and the most points wins.</p>
      {asking ? <EndConfirm ctx={ctx} close={() => setAsking(false)} />
        : <Button block disabled={ctx.w.pending} onClick={() => setAsking(true)}>End the game</Button>}
    </div>
  );
}

export default function NowEnd(ctx: Ctx) {
  const { factions, short, w, open } = ctx;
  const rows = useRace(factions);
  const log = useActionLog();
  const timers = useTimers();
  // Play time (playClock): pauses out, as every clock in /play counts it.
  const { turns, fights } = timeByPlayer(log, undefined, timers.game, timers.paused);
  // Secondaries: upstream's <faction>-secondary timers (Clock.tsx's useSecondaryTimers).
  // Puppets of the Blade renames Firmament to Obsidian but leaves the Firmament keys,
  // so Obsidian's time adds them in, as upstream's Timers.tsx does.
  const time = (id: FactionId) => {
    const firm = (m: Record<string, number | undefined>, k: string) => (m[k] ?? 0) + (id === "Obsidian" ? m[k.replace("Obsidian", "Firmament")] ?? 0 : 0);
    const t = firm(turns, id), s = firm(timers, `${id}-secondary`), c = firm(fights, id);
    if (!t && !s && !c) return "No time recorded";
    return [t ? `${fmtDuration(t * 1000)} on turns and decisions` : "", s ? `${fmtDuration(s * 1000)} on secondaries` : "", c ? `${fmtDuration(c * 1000)} in combat` : ""].filter(Boolean).join(" · ");
  };
  const rule = endTieBreak(useFinalPhase());
  // Upstream's final standings (SummaryColumn): most points first, counting an
  // alliance's points together in an alliance game; tied on points, the earliest
  // in initiative order if the game ended in the action or status phase, else
  // the earliest in speaker order (endTieBreak). Each row still shows the
  // player's own points.
  const order = useCompleteOrderedFactionIds("VICTORY_POINTS", rule);
  const at = (id: FactionId) => (order.indexOf(id) < 0 ? Infinity : order.indexOf(id));
  const standing = [...rows].sort((a, b) => at(a.id) - at(b.id) || b.total - a.total);
  const options = useOptions();
  const variant = options["game-variant"];
  const own: Record<string, number> = Object.fromEntries(rows.map((r) => [r.id, r.total]));
  // Who won, by the same rule as Discord (gameResult): the player at the target; with
  // several, the one the table confirmed when it ended the game (EndConfirm), or
  // nobody if it was ended on upstream's screen; ended early, the most points.
  const said = (log.find((e) => e.data.action === "END_GAME")?.data as Optional<{ event?: Partial<SaidWinner> }>)?.event;
  const partners = Object.fromEntries(rows.map((r) => [r.id, factions[r.id]?.alliancePartner]));
  const result = gameResult({ variant, points: own, partners, target: options["victory-points"] ?? 10, secondary: options["secondary-victory-points"] ?? 0, order: useCompleteOrderedFactionIds(rule), said });
  const winners = sideTotal(result.winner, own) > 0 ? result.winner : [];
  const headline = resultLine(result, { variant, points: own, rule, name: short });
  const [goingBack, setGoingBack] = useState(false);
  return (
    <>
      <section className={cx(kit.card, styles.hero)} style={winners[0] ? { ["--c" as string]: pcolor(factions[winners[0]]?.color) } : undefined} aria-label="Game over">
        <p className={kit.eyebrow}><span>Game over</span></p>
        <h2 className={kit.title}>
          {headline}
        </h2>
        {result.how === "open" ? <p className={kit.sub}>Whoever got there first wins. To say who that was, go back to the game below and end it again.</p> : null}
        {result.how === "alone" ? <p className={kit.sub}>{result.tied.map((s) => `${s.map((id) => short(id)).join(" and ")} (${sideTotal(s, own)})`).join(" and ")} reached {options["victory-points"] ?? 10} too, with points entered after the end. Whoever got there first wins. If that wasn&apos;t {result.winner.map((id) => short(id)).join(" and ")}, go back to the game below and end it again.</p> : null}
        <DmsOpenLine />
      </section>
      <section className={kit.card} aria-label="Results">
        <p className={kit.eyebrow}><span>Results</span></p>
        <Rows flush>
          {standing.map((r) => (
            <RowLink key={r.id} onClick={() => open({ kind: "player", faction: r.id })} label={`${short(r.id)}: ${r.total} points`}
              title={<Chip faction={r.id} factions={factions} short={short} small />}
              detail={<span style={{ display: "grid", gap: 2 }}><span className={styles.srcs}>{r.groups.map((g) => `${g.label} ${g.points}`).join(" · ")}</span><span className={styles.srcs}>{time(r.id)}</span></span>}
              end={<span className={styles.vp}>{r.total}</span>} />
          ))}
        </Rows>
        <ResultsRow open={open} />
        <Rows><RowLink onClick={() => open({ kind: "replay" })} title="Replay the game" detail="The log, combats, board photos and messages in order" /></Rows>
      </section>
      <CombatSummary {...ctx} />
      <section className={kit.card} aria-label="Back to the game">
        {goingBack ? (
          <>
            <p className={kit.confirm}>Back to the game? Direct messages stay private while the game goes on, and the saved copy drops them until the game ends again.</p>
            <div className={kit.buttons}>
              <Button kind="primary" disabled={w.pending} onClick={() => w.write([Events.ContinueGameEvent()], "The game continued")}>Back to the game</Button>
              <Button onClick={() => setGoingBack(false)}>Keep it over</Button>
            </div>
          </>
        ) : (
          <>
            <p className={kit.sub}>Ended by mistake? This puts the game back where it was.</p>
            <Button block disabled={w.pending} onClick={() => setGoingBack(true)}>Back to the game</Button>
          </>
        )}
      </section>
    </>
  );
}

// When direct messages open to every seat. The server counts from when it saw
// the game end (DM_OPEN_GRACE_MS, endState in src/fork/server/messages.ts); the
// END_GAME entry's time is close enough for "about". Ticks once a minute.
function DmsOpenLine() {
  const log = useActionLog();
  const now = useNow(60_000);
  const endedAt = Math.max(0, ...log.filter((e) => e.data.action === "END_GAME").map((e) => e.timestampMillis));
  if (!endedAt || now === undefined) return null;
  const left = endedAt + DM_OPEN_GRACE_MS - now;
  if (left <= 0) return <p className={kit.sub}>Direct messages are open to every player with a seat.</p>;
  const min = Math.ceil(left / 60_000);
  return <p className={kit.sub}>Direct messages open to every player with a seat in about {min} minute{min === 1 ? "" : "s"}.</p>;
}

// Task 4's end-of-game summary, from the fork's own combat events: fights per
// player with wins, losses and no-winner results, and the longest combat.
function CombatSummary({ factions, short, open }: Ctx) {
  const log = useActionLog();
  const { game: live, paused } = useTimers();
  const { fights } = timeByPlayer(log, undefined, live, paused);
  const all = combatsOf(log, playClock(log, live, undefined, paused).at).filter((c) => c.end !== undefined);
  if (!all.length) return null;
  const ids = Object.values(factions).filter((f): f is Faction => !!f).map((f) => f.id)
    .map((id) => {
      const mine = all.filter((c) => c.attacker === id || c.defender === id);
      return { id, n: mine.length, won: mine.filter((c) => c.winner === id).length, none: mine.filter((c) => c.winner === "None" || c.winner === undefined).length, time: fights[id] ?? 0 };
    })
    .filter((r) => r.n)
    .sort((a, b) => b.n - a.n || b.won - a.won);
  const longest = [...all].sort((a, b) => (b.end! - b.start) - (a.end! - a.start))[0]!;
  const where = (c: typeof longest) => (c.kind === "space" ? "in space" : `on the ground${c.planet ? ` on ${c.planet}` : ""}`);
  return (
    <section className={kit.card} aria-label="Combats">
      <p className={kit.eyebrow}><span>Combats</span><span className={kit.num}>{all.length}</span></p>
      <Rows flush>
        {ids.map((r) => (
          <RowLink key={r.id} onClick={() => open({ kind: "player", faction: r.id })} label={`${short(r.id)}: ${r.n} combats`}
            title={<Chip faction={r.id} factions={factions} short={short} small player={false} />}
            detail={`${r.n} fought · ${r.won} won · ${r.n - r.won - r.none} lost${r.none ? ` · ${r.none} no winner` : ""} · ${fmtDuration(r.time * 1000)}`} />
        ))}
      </Rows>
      <p className={kit.sub}>Longest: {short(longest.attacker)} against {short(longest.defender)} {where(longest)}, {fmtDuration(longest.end! - longest.start)}{longest.winner && longest.winner !== "None" ? `, won by ${short(longest.winner)}` : ", no winner"}.</p>
    </section>
  );
}

