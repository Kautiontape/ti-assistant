"use client";
// Replay the game: the log, combats, board photos and (once the game is over)
// direct messages in one list, oldest first, by round and phase. Opened from
// the game-over screen and from How the game went. The order comes from
// replayTimeline.ts; this file only draws it.
import { memo, useCallback, useMemo, useRef, useState } from "react";
import { useActionLog } from "../../context/dataHooks";
import { useGameState } from "../../context/stateDataHooks";
import { useMessages } from "../dms/useMessages";
import { getSeatKey } from "../notes/seatClient";
import type { Line } from "../dms/model";
import { actorOf, combats as combatsOf, fmtDuration, playClock, sentence, type Combat, type NameOf } from "./logic";
import { actorNote, withImperial } from "./logText";
import { photoCaption, usePhotos, type Photo } from "./Photos";
import { PHASE_HEADINGS, replayTimeline, roundHeading, type ReplayItem } from "./replayTimeline";
import type { Ctx } from "./ui";
import { Button, Chip, Choices, kit, Sheet, Swatch } from "../ui/kit";
import { Optional } from "../../util/types/types";
import s from "./replay.module.scss";

type Entry = ActionLogEntry<GameUpdateData>;
type Item = ReplayItem<Entry>;
type Show = "all" | "extras";
// A round's phases, each with a key from the whole timeline, so switching Show
// keeps the same rounds and phases (and an open photo) on screen.
type Section = { round: number; groups: { phase: string; key: string; items: Item[] }[] };
// What every row needs, kept the same object until the players or the game change,
// so a row only redraws when its own entry does.
type View = { gameId: string; factions: Ctx["factions"]; short: NameOf; isFaction: (id: string) => boolean; imperial: Ctx["imperial"] };
const NONE: Line[] = [];

const keyOf = (item: Item, k: number) =>
  item.kind === "photo" ? item.photo.id
  : item.kind === "combat" ? `combat-${item.combat.start}-${item.combat.attacker}`
  : item.kind === "dm" ? `dm-${item.line.from}-${item.line.to}-${item.line.at}`
  : `log-${item.entry.timestampMillis}-${k}`;

// The photos and messages polls hand back a new array every time; keep the old
// one while nothing in it changed, so the timeline isn't rebuilt for nothing.
function useSame<T>(value: T): T {
  const key = JSON.stringify(value);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => value, [key]);
}

export function ReplaySheet({ close, ctx }: { close: () => void; ctx: Ctx }) {
  const { gameId, factions, subject, imperial } = ctx;
  const log = useActionLog();
  const state = useGameState();
  const photos = useSame(usePhotos(gameId).photos);
  const dm = useMessages(gameId, ctx.seat, false);
  const dms = useSame(ctx.seat && dm.over ? dm.lines : NONE);
  const [show, setShow] = useState<Show>("all");
  const [jumped, setJumped] = useState<Optional<string>>();
  // Photos shown full size, kept here so they stay open when Show changes.
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = useCallback((id: string) => setOpen((o) => {
    const next = new Set(o);
    if (!next.delete(id)) next.add(id);
    return next;
  }), []);
  const top = useRef<HTMLDivElement>(null);
  const rounds = useRef<(HTMLLIElement | null)[]>([]);
  const headings = useRef<(HTMLHeadingElement | null)[]>([]);

  // PlayApp's short and isFaction are new functions on every render; these are
  // the same names, kept while the players are.
  const view: View = useMemo(() => ({
    gameId, factions,
    short: (id) => (id ? factions[id as FactionId]?.shortname ?? id : "Someone"),
    isFaction: (id) => !!factions[id as FactionId],
    imperial,
  }), [gameId, factions, imperial]);

  // Combats sit at their wall-clock start but last their play time (playClock: pauses out),
  // as the game-over card and the Table tab's clock count them. combats() walks the log
  // the same way for either clock, so the two lists line up.
  const timed = useMemo(() => {
    const play = combatsOf(log, playClock(log).at);
    return combatsOf(log).map((c, i) => {
      const p = play[i];
      return c.end !== undefined && p?.end !== undefined ? { ...c, end: c.start + (p.end - p.start) } : c;
    });
  }, [log]);
  const timeline = useMemo(() => replayTimeline<Entry>({
    log, combats: timed, photos, dms,
    keep: (e) => !!sentence(e, view.short, view.isFaction),
    now: { phase: state.phase, round: state.round, finalPhase: state.finalPhase },
  }), [log, timed, photos, dms, view, state.phase, state.round, state.finalPhase]);

  // "Combats, photos and messages" hides the log; a round or phase left empty goes too.
  const keyed: Section[] = useMemo(() => timeline.map((r) => ({ round: r.round, groups: r.groups.map((g, j) => ({ ...g, key: `${g.phase}-${j}` })) })), [timeline]);
  const sections: Section[] = useMemo(() => show === "all" ? keyed : keyed
    .map((r) => ({ ...r, groups: r.groups.map((g) => ({ ...g, items: g.items.filter((i) => i.kind !== "log") })).filter((g) => g.items.length) }))
    .filter((r) => r.groups.length), [keyed, show]);

  // Scroll, then move focus there too, so a screen reader or keyboard carries on from it.
  const jump = (v: string) => {
    setJumped(v);
    rounds.current[Number(v)]?.scrollIntoView({ block: "start" });
    headings.current[Number(v)]?.focus({ preventScroll: true });
  };
  const back = () => { top.current?.scrollIntoView({ block: "start" }); top.current?.focus({ preventScroll: true }); };

  const offline = <p className={kit.sub} role="status" aria-live="polite">Couldn&apos;t reach the server for the messages. They&apos;ll show here when it&apos;s back.</p>;
  const loading = <p className={kit.sub} role="status" aria-live="polite">Loading the messages…</p>;
  return (
    <Sheet title="Replay" close={close}>
      <div className={s.replay}>
        <p className={kit.sub}>The whole game in order: the log, combats, board photos and messages.</p>
        {!ctx.seat ? <p className={kit.sub}>Messages show here on a phone with a seat in this game, once the game is over.</p>
          : dm.over ? null
          : state.phase !== "END" ? <p className={kit.sub}>Messages show here once the game is over.</p>
          : dm.offline ? offline
          // Without this phone's seat key, useMessages never asks, so nothing is loading.
          : getSeatKey(gameId) && !dm.loaded ? loading
          : <p className={kit.sub}>Messages show here once this phone has joined its seat: open Messages on the Table tab.</p>}
        {timeline.length ? (
          <>
            <div ref={top} id="replay-rounds" tabIndex={-1} role="group" aria-label="Show and jump to" className={s.controls}>
              <Choices label="Show" hideLabel value={show} onChange={(v) => { setShow(v); setJumped(undefined); }}
                options={[{ value: "all", label: "Everything" }, { value: "extras", label: "Combats, photos and messages" }]} />
              {sections.length ? (
                <Choices label="Jump to" value={jumped} onChange={jump}
                  options={sections.map((r, i) => ({ value: String(i), label: roundHeading(r.round) }))} />
              ) : null}
            </div>
            {sections.length ? (
              <ol className={s.rounds} aria-label="The game, round by round">
                {sections.map((r, i) => (
                  <li key={r.round} id={`replay-round-${r.round}`} ref={(el) => { rounds.current[i] = el; }} className={s.round}>
                    <div className={s.roundHead}>
                      <h3 tabIndex={-1} ref={(el) => { headings.current[i] = el; }}>{roundHeading(r.round)}</h3>
                      <Button kind="quiet" size="small" onClick={back} aria-label={`Back to rounds, from ${roundHeading(r.round)}`}>Back to rounds</Button>
                    </div>
                    {r.groups.map((g) => (
                      <div key={g.key} className={s.group}>
                        <div className={s.phaseHead}><h4>{PHASE_HEADINGS[g.phase] ?? g.phase}</h4></div>
                        <ul className={s.items}>
                          {g.items.map((item, k) => (
                            <Row key={keyOf(item, k)} item={item} view={view} who={item.kind === "log" ? subject(item.entry) : undefined}
                              full={item.kind === "photo" && open.has(item.photo.id)} toggle={toggle} />
                          ))}
                        </ul>
                      </div>
                    ))}
                  </li>
                ))}
              </ol>
            ) : <p className={kit.sub}>No combats, board photos or messages in this game yet.</p>}
          </>
        ) : <p className={kit.sub}>Nothing has happened in this game yet.</p>}
      </div>
      <Button kind="primary" block onClick={close}>Done</Button>
    </Sheet>
  );
}

// The sheet only opens after a tap, in the browser, so the time zone is the phone's.
const Time = ({ at }: { at: number }) => <span className={s.time}>{new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>;

const Row = memo(function Row({ item, view, who, full, toggle }: { item: Item; view: View; who: Optional<FactionId>; full: boolean; toggle: (photo: string) => void }) {
  switch (item.kind) {
    case "log": return <LogItem e={item.entry} who={who} view={view} />;
    case "combat": return <CombatItem c={item.combat} view={view} />;
    case "photo": return <PhotoItem p={item.photo} view={view} full={full} toggle={toggle} />;
    case "dm": return <DmItem line={item.line} view={view} />;
  }
});

// As the log's feed (FeedRow in PlayApp.tsx): who, what, and who did it for them.
// `who` is PlayApp's subject (ctx.subject), so a row's owner matches the Log tab's.
function LogItem({ e, who, view }: { e: Entry; who: Optional<FactionId>; view: View }) {
  const { factions, short, isFaction, imperial } = view;
  const text = withImperial(sentence(e, short, isFaction), imperial.has(e));
  if (!text) return null;
  const capital = /^[A-Z]/.test(text);
  const by = actorNote(actorOf(e), who, short, text);
  return (
    <li className={s.log}>
      {who ? <Swatch faction={who} color={factions[who]?.color} small /> : <span />}
      <span>{who && !capital ? <b>{short(who)} </b> : null}{text}{by ? <span className={s.by}>{by}</span> : null}</span>
      <Time at={e.timestampMillis} />
    </li>
  );
}

function CombatItem({ c, view }: { c: Combat; view: View }) {
  const { factions, short } = view;
  const where = c.kind === "space" ? "in space" : `on the ground${c.planet ? ` on ${c.planet}` : ""}`;
  const result = c.winner && c.winner !== "None" ? `won by ${short(c.winner)}`
    : c.winner === "None" ? "no winner"
    : c.end !== undefined ? "no result recorded" : "still going";
  const detail = [where, c.end !== undefined ? fmtDuration(c.end - c.start) : null, result].filter(Boolean).join(" · ");
  return (
    <li className={s.extra}>
      <div className={s.combat}>
        <div className={s.extraHead}><span className={s.kind}>Combat</span><Time at={c.start} /></div>
        <div className={s.who}>
          <Chip faction={c.attacker} factions={factions} short={short} small player={false} />
          <span className={s.joint}>against</span>
          <Chip faction={c.defender} factions={factions} short={short} small player={false} />
        </div>
        <p className={s.detail}>{detail}</p>
      </div>
    </li>
  );
}

function PhotoItem({ p, view, full, toggle }: { p: Photo; view: View; full: boolean; toggle: (photo: string) => void }) {
  const { gameId, short } = view;
  const src = `/api/fork/photos/${gameId}/${p.id}`;
  return (
    <li className={s.extra}>
      <div className={s.extraHead}><span className={s.kind}>Board photo</span><Time at={p.takenAt} /></div>
      {p.by ? <p className={s.detail}>From {short(p.by)}&apos;s phone</p> : null}
      <button type="button" className={s.photo} aria-label={`Photo: ${photoCaption(p)}`} aria-expanded={full} onClick={() => toggle(p.id)}>
        {full
          ? <img src={src} alt={`The board, ${photoCaption(p).toLowerCase()}`} width={p.width} height={p.height} />
          : <img src={`${src}?size=thumb`} alt="" loading="lazy" width={p.width} height={p.height} />}
      </button>
      {full ? <a className={s.open} href={src} target="_blank" rel="noreferrer">Open the full photo ↗</a> : null}
    </li>
  );
}

function DmItem({ line, view }: { line: Line; view: View }) {
  const { factions, short } = view;
  return (
    <li className={s.extra}>
      <div className={s.extraHead}>
        <span className={s.who}>
          <Chip faction={line.from as FactionId} factions={factions} short={short} small />
          <span className={s.joint}>to</span>
          <Chip faction={line.to as FactionId} factions={factions} short={short} small />
        </span>
        <Time at={line.at} />
      </div>
      <p className={s.bubble}>{line.text}</p>
    </li>
  );
}
