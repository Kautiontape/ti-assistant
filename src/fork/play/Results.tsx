"use client";
// How the game went, from upstream's replay of the log (results.ts): points and
// technologies by round, the map at the end of each round, and time per player.
// Upstream shows these on its results page; here they're one sheet with a view
// picker, opened from the game-over screen or the Table tab.
import { useState } from "react";
import GameMap from "../../components/Map/GameMap";
import { useActionLog, useOptions, useTimers } from "../../context/dataHooks";
import { getWormholeNexusSystemNumber } from "../../util/map";
import { Optional } from "../../util/types/types";
import { fmtDuration, timeByPlayer } from "./logic";
import styles from "./play.module.scss";
import { useReplay, type Replay } from "./results";
import { useNow, type Ctx } from "./ui";
import { Button, Choices, cx, kit, pcolor, RowLink, Rows, Sheet as KitSheet, Swatch, Switch } from "../ui/kit";
import { POINT_TYPES, sumByTypes, TECH_TYPES } from "./resultsSum";

type View = "points" | "techs" | "map" | "time";
// last is -1 while the replay is still coming in, so no round is called the end yet.
const roundName = (r: number, last: number) => (r === 0 ? "Start" : r === last ? "End" : `Round ${r}`);

export function ResultsSheet({ close, ctx }: { close: () => void; ctx: Ctx }) {
  const [view, setView] = useState<View>("points");
  const { replay, failed } = useReplay(true);
  const empty = !useActionLog().length;
  return (
    <KitSheet title="How the game went" close={close}>
      <Choices label="Show" hideLabel value={view} onChange={setView}
        options={[{ value: "points", label: "Points" }, ...(ctx.tracks("TECHS") ? [{ value: "techs" as View, label: "Technology" }] : []), { value: "map", label: "Map" }, { value: "time", label: "Time" }]} />
      <Rows><RowLink onClick={() => ctx.open({ kind: "replay" })} title="Replay the game" detail="The log, combats, board photos and messages in order" /></Rows>
      {view === "time" ? <TimeView ctx={ctx} />
        : failed ? <p className={kit.sub}>The replay couldn't run in this browser, so the rounds can't be shown.</p>
        : empty ? <p className={kit.sub}>Nothing has been saved in this game yet, so there are no rounds to show.</p>
        : !replay ? <p className={kit.sub} role="status" aria-live="polite">Replaying the game…</p>
        : <>
          {replay.done ? null : <Progress replay={replay} />}
          {view === "points" ? <ByRound replay={replay} ctx={ctx} what="points" />
            : view === "techs" ? <ByRound replay={replay} ctx={ctx} what="techs" />
            : <MapByRound replay={replay} ctx={ctx} />}
        </>}
    </KitSheet>
  );
}

// While the worker is still replaying, the rounds shown so far aren't the whole game.
function Progress({ replay }: { replay: Replay }) {
  const rounds = Object.keys(replay.rounds).map(Number).filter((r) => r > 0);
  return <p className={kit.sub} role="status" aria-live="polite">Still replaying the game{rounds.length ? `: up to round ${Math.max(...rounds)} so far` : ""}.</p>;
}

// Totals per player per round, as a line chart, a legend that highlights a
// player, and a table. Tap or point at a round for its values. Switches choose
// which objective types or technology colours count, as upstream's graphs do.
function ByRound({ replay, ctx, what }: { replay: Replay; ctx: Ctx; what: "points" | "techs" }) {
  const { factions, short } = ctx;
  const [focus, setFocus] = useState<Optional<FactionId>>();
  const [table, setTable] = useState(false);
  const rounds = Object.keys(replay.rounds).map(Number).sort((a, b) => a - b);
  const newest = rounds.at(-1) ?? 0;
  const last = replay.done ? newest : -1;
  // The replay arrives round by round; until someone picks a round, show the newest.
  const [chosen, setAt] = useState<Optional<number>>();
  const at = chosen ?? newest;
  const ids = Object.values(factions).filter((f): f is Faction => !!f).sort((a, b) => a.mapPosition - b.mapPosition).map((f) => f.id);
  // Types switched off, per graph; everything counts until someone switches one off.
  const [off, setOff] = useState<Record<"points" | "techs", ReadonlySet<string>>>({ points: new Set(), techs: new Set() });
  // Upstream never counts tech type OTHER; Twilight's Fall's technologies are all OTHER, so offer it when a game has some.
  const otherTechs = what === "techs" && rounds.some((r) => ids.some((id) => (replay.rounds[r]?.techs[id]?.OTHER ?? 0) > 0));
  const kinds = what === "points" ? POINT_TYPES : [...TECH_TYPES, ...(otherTechs ? [{ type: "OTHER" as TechType, label: "Other" }] : [])];
  const types = new Set<string>(kinds.map((k) => k.type).filter((t) => !off[what].has(t)));
  const toggle = (type: string, on: boolean) => {
    if (!on && types.size <= 1) return; // keep at least one type counting
    const next = new Set(off[what]);
    if (on) next.delete(type); else next.add(type);
    setOff({ ...off, [what]: next });
  };
  const value = (r: number, id: FactionId) => {
    const round = replay.rounds[r];
    return sumByTypes(what === "points" ? round?.victoryPoints[id] : round?.techs[id], types, what);
  };
  const values = rounds.flatMap((r) => ids.map((id) => value(r, id)));
  const max = Math.max(1, ...values);
  // Points added by hand count as Other and can be negative.
  const min = Math.min(0, ...values);
  const unit = what === "points" ? "points" : "technologies";
  // Chart geometry in viewBox units; it scales to the sheet's width.
  const W = 320, H = 180, L = 28, B = 22, T = 8, R = 10;
  const x = (r: number) => L + ((W - L - R) * (rounds.length > 1 ? rounds.indexOf(r) / (rounds.length - 1) : 0.5));
  const y = (v: number) => T + (H - T - B) * (1 - (v - min) / (max - min));
  const ticks = [min, 0, Math.round(max / 2), max].filter((v, i, a) => a.indexOf(v) === i);
  const atValues = ids.map((id) => ({ id, v: value(at, id) })).sort((a, b) => b.v - a.v);
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div role="group" aria-label="Count">
        <p className={kit.label}>Count</p>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", columnGap: 16 }}>
          {kinds.map((k) => <Switch key={k.type} label={k.label} checked={types.has(k.type)} onChange={(on) => toggle(k.type, on)} />)}
        </div>
        {types.size === 1 ? <p className={kit.sub}>At least one type has to count.</p> : null}
      </div>
      <svg className={styles.chart} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${what === "points" ? "Points" : "Technologies"} by round`}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - box.left) / box.width) * W;
          const near = rounds.reduce((best, r) => (Math.abs(x(r) - px) < Math.abs(x(best) - px) ? r : best), rounds[0] ?? 0);
          setAt(near);
        }}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className={styles.grid} />
            <text x={L - 6} y={y(t)} className={styles.axis} textAnchor="end" dominantBaseline="middle">{t}</text>
          </g>
        ))}
        {rounds.map((r) => <text key={r} x={x(r)} y={H - 6} className={styles.axis} textAnchor="middle">{r === 0 ? "S" : r}</text>)}
        <line x1={x(at)} x2={x(at)} y1={T} y2={H - B} className={styles.cross} />
        {ids.map((id) => {
          const dim = focus && focus !== id;
          const pts = rounds.map((r) => `${x(r)},${y(value(r, id))}`).join(" ");
          return (
            <g key={id} style={{ opacity: dim ? 0.18 : 1, ["--c" as string]: pcolor(factions[id]?.color) }}>
              <polyline points={pts} className={styles.line} />
              <circle cx={x(at)} cy={y(value(at, id))} r={4} className={styles.dot} />
              {/* Player colours are the game's and some sit close (blue, purple), so the highlighted line also carries its name. */}
              {focus === id ? <text x={x(newest) - 4} y={y(value(newest, id)) - 8} className={styles.axis} textAnchor="end">{short(id)}</text> : null}
            </g>
          );
        })}
      </svg>
      <p className={kit.label}>{roundName(at, last)}: {unit}</p>
      {/* The legend: identity is never colour alone. Tapping a player highlights their line. */}
      <Choices list label="Highlight a player" hideLabel value={focus ?? "all"} onChange={(v) => setFocus(v === "all" ? undefined : (v as FactionId))}
        options={[{ value: "all", label: "Everyone" }, ...atValues.map(({ id, v }) => ({ value: id as string, name: `${short(id)}: ${v} ${unit}`,
          label: <span className={kit.line} style={{ width: "100%", gap: 8 }}><Swatch faction={id} color={factions[id]?.color} small /><span className={kit.grow}>{short(id)}</span><span className={kit.num}>{v}</span></span> }))]} />
      <Choices label="Rounds" hideLabel value={String(at)} onChange={(v) => setAt(Number(v))}
        options={rounds.map((r) => ({ value: String(r), label: roundName(r, last) }))} />
      <Button kind="quiet" onClick={() => setTable(!table)}>{table ? "Hide the table" : "Show as a table"}</Button>
      {table ? (
        <div style={{ overflowX: "auto" }}>
          <table className={styles.table}>
            <thead><tr><th scope="col">Player</th>{rounds.map((r) => <th key={r} scope="col">{r === 0 ? "Start" : r}</th>)}</tr></thead>
            <tbody>{ids.map((id) => <tr key={id}><th scope="row">{short(id)}</th>{rounds.map((r) => <td key={r}>{value(r, id)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

function MapByRound({ replay, ctx }: { replay: Replay; ctx: Ctx }) {
  const options = useOptions();
  const rounds = Object.keys(replay.rounds).map(Number).sort((a, b) => a - b);
  const newest = rounds.at(-1) ?? 0;
  const last = replay.done ? newest : -1;
  const [chosen, setAt] = useState<Optional<number>>();
  const at = chosen ?? newest;
  const round = replay.rounds[at];
  const ordered = Object.values(ctx.factions).filter((f): f is Faction => !!f).sort((a, b) => a.mapPosition - b.mapPosition);
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <Choices label="At the end of" hideLabel value={String(at)} onChange={(v) => setAt(Number(v))}
        options={rounds.map((r) => ({ value: String(r), label: roundName(r, last) }))} />
      {round?.mapString ? (
        <div className={styles.board}>
          <div className={styles.boardInner}>
            <GameMap key={at} defaultOverlay="OWNERS" hideLegend factions={ordered} mapString={round.mapString} mapStyle={options["map-style"] ?? "standard"}
              wormholeNexus={getWormholeNexusSystemNumber(options, round.planets, ctx.factions)} planets={round.planets} systems={round.systems} expansions={options.expansions} />
          </div>
        </div>
      ) : <p className={kit.sub}>This game has no map string, so there's no map to show.</p>}
      <p className={kit.sub}>Planets are drawn in their owner's colour.</p>
    </div>
  );
}

// Time per player as Shawn counts it (timeByPlayer): turns, picks and votes,
// with the clock's pauses out; combat apart, for both players in it.
function TimeView({ ctx }: { ctx: Ctx }) {
  const { factions, short } = ctx;
  const timers = useTimers();
  const { turns, fights, count, longest } = timeByPlayer(useActionLog(), useNow(), timers.game, timers.paused);
  // Puppets of the Blade renames Firmament to Obsidian, but the log keeps the turns it took
  // as Firmament, so Obsidian's time adds them in, as upstream's Timers.tsx does for its timers.
  const firm = (m: Partial<Record<string, number>>, id: FactionId) => (m[id] ?? 0) + (id === "Obsidian" ? m.Firmament ?? 0 : 0);
  const time = (id: FactionId) => firm(turns, id);
  const ids = Object.values(factions).filter((f): f is Faction => !!f).map((f) => f.id).sort((a, b) => time(b) - time(a));
  const max = Math.max(1, ...ids.map(time));
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <p className={kit.sub}>Game clock: <span className={kit.num}>{fmtDuration((timers.game ?? 0) * 1000)}</span>. Each player's time is their turns, strategy picks and votes, with the clock's pauses taken out. Combat is counted on its own, for both players in it.</p>
      <ul className={styles.bars} aria-label="Time per player">
        {ids.map((id) => {
          const t = time(id), c = firm(fights, id), n = firm(count, id);
          const long = Math.max(longest[id] ?? 0, id === "Obsidian" ? longest.Firmament ?? 0 : 0);
          return (
            <li key={id} style={{ ["--c" as string]: pcolor(factions[id]?.color) }}>
              <span className={kit.line} style={{ gap: 8 }}><Swatch faction={id} color={factions[id]?.color} small /><b className={kit.grow}>{short(id)}</b><span className={kit.num}>{fmtDuration(t * 1000)}</span></span>
              <span className={styles.barTrack}><i style={{ width: `${(t / max) * 100}%` }} /></span>
              {n || c ? <span className={cx(kit.sub)}>{[n ? `${n} turn${n === 1 ? "" : "s"} · longest ${fmtDuration(long * 1000)}` : "", c ? `combat ${fmtDuration(c * 1000)}` : ""].filter(Boolean).join(" · ")}</span> : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
