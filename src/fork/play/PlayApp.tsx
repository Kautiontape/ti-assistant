"use client";
// The fork's phone-first player screen (/[locale]/play/[gameId]). See the
// "Interface design" note in Trilium and prototype/play for the design.
// Strings are English and live in fork code, so upstream's message files stay untouched.
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useActionLog, useAgenda, useCurrentTurn, useGameId, useOptions, usePlanets, useRelics, useStrategyCards } from "../../context/dataHooks";
import { useFactions, usePassedFactionIds } from "../../context/factionDataHooks";
import { useActiveFactionId, useOrderedFactionIds } from "../../context/gameDataHooks";
import { useGameState } from "../../context/stateDataHooks";
import { Events } from "../../util/api/events";
import { getStrategyCardsForFaction } from "../../util/helpers";
import { actorOf, checksAndBalancesTargets, claimablePlanets, fmtDuration, groupKey, newestGroup, roundsOf, sentence, subjectOf, turnOwners } from "./logic";
import { actorNote, entryKeys, imperialPoints, phaseDurations, placesOf, withImperial } from "./logText";
import { ActionLog, Optional } from "../../util/types/types";
import styles from "./play.module.scss";
import { useWrite } from "./useWrite";
import { useUndoKey } from "./undoKey";
import { answerEntry, answerOf } from "../actions/secondary";
import { askLine } from "../actions/handover";
import { turnMoved, turnShown, type TurnShown } from "../actions/turnStart";
import NowEdict from "../tfplay/NowEdict"; // Twilight's Fall (tfall)
import { TfSetupCard, TyrantCard } from "../tfplay/TfTable";
import { useRegisterTfNames } from "../tfplay/TfThings";
import NowAction from "./NowAction";
import { CombatBanner, EndCombatSheet, StartCombatSheet } from "./Combat";
import { HandoverCards } from "./Handovers";
import { ActionCardButton, ActionCardSheet } from "./NowActionCards";
import { PointsButton, PointsSheet } from "./NowPoints";
import { ExpeditionCard, ExpeditionSheet } from "./NowExpedition";
import MapTab, { SystemSheet } from "./MapTab";
import NowAgenda, { AgendaSheet } from "./NowAgenda";
import { AgendaCardSheet } from "./AgendaCards";
import { StatusAbilitySheet } from "./StatusAbilities";
import { GiftSheet, SwapSheet } from "./StrategyAbilities";
import { ObjectivesCard, ObjectivesSheet } from "./Objectives";
import { TurnOrderCard } from "./TurnOrder";
import { LawSheet, LawsCard } from "./Laws";
import { PlayerEditSheet } from "./PlayerEdit";
import { PassSheet, PuppetsSheet, SkipTurnSheet } from "./TurnControls";
import { ResultsSheet } from "./Results";
import { ReplaySheet } from "./Replay";
import { GameCard, GameSettingsSheet } from "./GameInfo";
import { PhotoReminder, PhotosCard, PhotoSheet } from "./Photos";
import { MessagesCard, MessagesSheet } from "../dms/DmSheets";
import { NotesCard, NotesSheet } from "../notes/NotesSheet";
import { SeatPanel } from "../notes/SeatPanel";
import { seatHeaders, useSeatKey, useSeatMap } from "../notes/seatClient";
import { TechTreeSheet } from "./TechTreeSheet";
import { FrontierSheet } from "./Frontier";
import { OfflineBanner } from "./Offline";
import { RestoreWatch } from "./Restored";
import { ClockCard, PausedBanner, useUpstreamTimers } from "./Clock";
import { ResearchSheet } from "./NowCards";
import { ComponentSheet, RelicSheet } from "./NowComponent";
import NowEnd, { GameEndBanner } from "./NowEnd";
import { PlayerSheet } from "./PlayerSheet";
import { RaceTeams, raceTeams } from "./RaceTeams";
import NowStatus, { StatusSheet } from "./NowStatus";
import NowStrategy from "./NowStrategy";
import NowSetup, { RapidSheet, SetupChoiceSheet, StartingSheet } from "./NowSetup";
import { askedKey, PHASES, useMounted, useRace, type Sheet, type Ctx } from "./ui";
import { PlayPopouts } from "./things";
import { LockedBanner, UnlockSheet } from "./NowLocked";
import { BaalSheet, SingularitySheet } from "./TacticalExtras";
import { MapTileSheet } from "./MapTiles";
import { Button, CardTag, Chevron, Chip, Choices, cx, DockContext, kit, pcolor, RowAction, RowLink, Rows, Sheet as KitSheet, Swatch, Switch, Tag, TextSizeChoice, rootAttrs, useDevicePrefs, useMedia, WIDE, type Prefs } from "../ui/kit";

type Tab = "now" | "table" | "map" | "log";

// Puppets of the Blade turns the Firmament into the Obsidian mid-game (Undo turns it back), so a phone
// follows whichever of the two is in the game. The choice kept on the phone doesn't change.
const OTHER_SIDE: Partial<Record<FactionId, FactionId>> = { Firmament: "Obsidian", Obsidian: "Firmament" };

function useSeat(gameId: string, factions: Partial<Record<FactionId, Faction>>) {
  const key = `play-seat-${gameId}`;
  const [seat, setSeatState] = useState<Optional<FactionId>>();
  useEffect(() => {
    // "play-last" is the start page's "Back to game"; "play-games" (newest
    // first, at most 20) its "Games on this device", seated or only watching.
    try {
      setSeatState((localStorage.getItem(key) || undefined) as Optional<FactionId>);
      localStorage.setItem("play-last", gameId);
      let seen: unknown = [];
      try { seen = JSON.parse(localStorage.getItem("play-games") ?? "[]"); } catch { /* bad JSON: start over */ }
      const ids = Array.isArray(seen) ? seen.filter((g): g is string => typeof g === "string" && g !== gameId) : [];
      localStorage.setItem("play-games", JSON.stringify([gameId, ...ids].slice(0, 20)));
    } catch {}
  }, [key, gameId]);
  const setSeat = (id: Optional<FactionId>) => {
    setSeatState(id);
    try { id ? localStorage.setItem(key, id) : localStorage.removeItem(key); } catch {}
  };
  const other = seat && !factions[seat] ? OTHER_SIDE[seat] : undefined;
  return [other && factions[other] ? other : seat, setSeat] as const;
}

export default function PlayApp() {
  const gameId = useGameId();
  const factions = useFactions();
  const state = useGameState();
  const log = useActionLog();
  const [seat, setSeat] = useSeat(gameId, factions);
  const [tab, setTab] = useState<Tab>("now");
  const phaseKey = `${state.phase}:${state.round}`;
  // `phase`: what was on when the sheet was opened. `turn`: it was opened from a turn's own controls (Now) and belongs to that turn only.
  const [opened, setOpened] = useState<Optional<{ sheet: Sheet; phase: string; turn?: TurnShown }>>();
  const sheet = opened?.sheet;
  const setSheet = (s: Optional<Sheet>) => setOpened(s && { sheet: s, phase: phaseKey });
  const [helping, setHelping] = useState<Optional<FactionId>>();

  const short = (id: Optional<string>) => (id ? factions[id as FactionId]?.shortname ?? id : "Someone");
  const isFaction = (id: string) => !!factions[id as FactionId];
  const owners = useMemo(() => turnOwners(log, state.activeplayer, state.phase), [log, state.activeplayer, state.phase]);
  // Where each entry happened, for the Log's headings. Its turn owners match turnOwners
  // (the same END_TURN rule) and add the last turn of a game that ended in the action phase.
  const places = useMemo(() => placesOf(log, { phase: state.phase, activeplayer: state.activeplayer, finalPhase: state.finalPhase }),
    [log, state.phase, state.activeplayer, state.finalPhase]);
  // A memo, so it changes only with the log and whose turn it is: the memos that read it
  // (imperial here, the rounds in PlayerSheet, the Log's lines) can list it as a dependency.
  const subject = useMemo(() => (e: ActionLogEntry<GameUpdateData>) => subjectOf(e, owners.get(e) ?? places.get(e)?.owner), [owners, places]);
  // Imperial picks that scored a point: upstream gives it without a log line of its own.
  const imperial = useMemo(() => imperialPoints(log, subject), [log, subject]);
  const line = (e: ActionLogEntry<GameUpdateData>) => withImperial(sentence(e, short, isFaction), imperial.has(e));
  useRegisterTfNames(); // log and Undo text use card names, not ids (tfall)
  const describe = (entries: ActionLog) => {
    const parts = [...entries].reverse().map((e) => {
      const s = line(e);
      const who = subject(e);
      return s ? (who && !/^[A-Z]/.test(s) ? `${short(who)} ${s}` : s) : null;
    }).filter(Boolean);
    return parts.join(", then ") || "the last change";
  };
  const { prefs, setPrefs } = useDevicePrefs();
  const table = prefs.always;
  // Someone who joins by code has no seat yet: ask whose phone this is, once.
  useEffect(() => {
    try {
      const asked = localStorage.getItem(askedKey(gameId)); // "again": Change seat on the crash page
      if (asked !== "again" && (asked || state.phase === "END" || localStorage.getItem(`play-seat-${gameId}`) || localStorage.getItem("play-always-actions") === "1")) return;
      localStorage.setItem(askedKey(gameId), "1");
    } catch { return; }
    setOpened((o) => o ?? { sheet: { kind: "seat" }, phase: `${state.phase}:${state.round}` });
  }, [gameId]);
  const w = useWrite(seat, describe, table, () => setSheet({ kind: "unlock" }), (events) => askLine(events, short));
  // A sheet that acts in one phase (reveal, vote, pass…) closes when the phase or round ends,
  // so it can't act on a phase that's over; sheets that only show or edit the game stay.
  // Not while this phone's own write is saving: its sheet may be what moved the phase on. Once it's done, the
  // sheet closes if the save was refused: tapping it again would save into the new phase.
  if (opened && opened.phase !== phaseKey && !w.pending && !PHASELESS_SHEETS.has(opened.sheet.kind)) {
    setSheet(undefined);
    w.setToast((t) => (t?.tone === "error" ? t : { id: Date.now(), text: "The game moved on to a new phase, so the open sheet was closed." }));
  }
  // A sheet of one turn closes when that turn ends, from whichever phone: Pass, Skip or a component
  // left open would otherwise act on the next player.
  else if (opened?.turn && !w.pending && turnMoved(opened.turn, state, log)) {
    setSheet(undefined);
    w.setToast((t) => (t?.tone === "error" ? t : { id: Date.now(), text: "That turn is over, so the open sheet was closed." }));
  }
  // A follow sheet belongs to a secondary not answered yet, or answered from this phone (half a follow saved): when
  // another phone answers for that player, it closes.
  else if (sheet?.kind === "research" && sheet.follow && !w.pending) {
    const theirs = answerEntry(log, sheet.faction), answer = answerOf(log, sheet.faction);
    if (theirs && answer !== "PENDING" && !w.saidHere(theirs)) {
      const said = `${short(sheet.faction)} ${answer === "DONE" ? "followed" : "skipped"} on another phone, so the open sheet was closed.`;
      setSheet(undefined);
      // After half a save an error is still up, asking for another tap in this sheet: the news goes first.
      w.setToast((t) => (t?.tone === "error" ? { ...t, id: Date.now(), text: `${said} Before that: ${t.text}` } : { id: Date.now(), text: said }));
    }
  }
  useUndoKey(() => void w.undoNewest(groupKey(newestGroup(log))), log.length > 0); // Ctrl/Cmd+Z, same server check as the Log tab's Undo
  const wide = useMedia(WIDE);
  const dockInfo = wide && prefs.dock === "beside";
  const [mapBig, setMapBig] = useState(false);

  useEffect(() => {
    if (!w.toast || w.toast.tone === "error" || w.toast.waiting) return; // an error stays until it's tapped, "Saving" until it is saved
    const t = setTimeout(() => w.setToast(undefined), 6000);
    return () => clearTimeout(t);
  }, [w.toast?.id]);

  const active = useActiveFactionId();
  const phase = state.phase;
  useUpstreamTimers();

  // Helping lasts as long as what it was for: the phase, and in turn-based
  // phases the helped player's turn (they may end it from their own phone).
  // Only these effects stop it: a write that returns late must not stop a help
  // started for the next player in the meantime.
  // Not while a save is under way: the phone already shows the next turn then, and a refused End turn comes back.
  const helpTurn = useRef<Optional<{ who: FactionId; turn: TurnShown }>>(undefined);
  useEffect(() => {
    if (!helping) { helpTurn.current = undefined; return; }
    if (helpTurn.current?.who !== helping) helpTurn.current = { who: helping, turn: turnShown(state, log) };
    if (w.pending) return;
    const { turn } = helpTurn.current;
    // Whose turn it is doesn't change when the helped player goes again or is the last one left (turnMoved).
    if (phase !== turn.phase || ((phase === "ACTION" || phase === "STRATEGY") && helping !== active) || (phase === "ACTION" && turnMoved(turn, state, log))) setHelping(undefined);
  }, [helping, phase, active, log, w.pending]);
  // One save for them and the phone is its own seat's again, unless that save only opened the next step (the
  // action chosen, a component played). A sheet with more steps (a splice) finishes first: some live inside
  // the helped player's card and would go with it.
  const [helped, setHelped] = useState<Optional<FactionId>>();
  useEffect(() => { if (w.savedFor?.as && !w.savedFor.more && w.savedFor.as === helping) setHelped(helping); }, [w.savedFor]);
  useEffect(() => {
    if (!helped) return;
    const t = setInterval(() => {
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      setHelping((h) => (h === helped ? undefined : h));
      setHelped(undefined);
    }, 150);
    return () => clearInterval(t);
  }, [helped]);
  const controls = (id: Optional<FactionId>) => !!id && (id === seat || id === helping || table);
  const hide = useOptions().hide;
  const tracks = (s: AppSection) => !hide?.includes(s);
  const ctx = { factions, short, isFaction, subject, imperial, places, line, describe, seat, helping, setHelping, table, controls, w, open: setSheet, gameId, tracks } satisfies Ctx;
  // The turn's own controls: what they open and save belongs to the turn on screen. A system's sheet
  // (attachments) is about the board, so it stays.
  const inTurn = (turn: TurnShown): Ctx => ({ ...ctx, open: (s) => setOpened({ sheet: s, phase: phaseKey, turn: s.kind === "system" ? undefined : turn }),
    w: { ...w, write: (events, label, as, seen) => w.write(events, label, as, seen, true), choose: (step, events, label, as, seen) => w.choose(step, events, label, as, seen, true) } });
  const turnCtx = inTurn(turnShown(state, log));
  const sheetCtx = opened?.turn ? inTurn(opened.turn) : ctx;
  const docked = !!sheet && dockInfo && INFO_SHEETS.has(sheet.kind);

  return (
    <DockContext.Provider value={dockInfo}>
    <div className={cx(kit.root, styles.root)} {...rootAttrs(prefs)} data-docked={docked || undefined}>
    <PlayPopouts>
      <header className={styles.top}>
        <div className={styles.phase}>
          <span className={styles.phaseName}>{PHASES[phase] ?? phase}</span>
          <span className={styles.round}>Round {state.round}</span>
        </div>
        <div className={styles.turn}>
          {active && (phase === "ACTION" || phase === "STRATEGY") ? (
            // Your own turn says so; a phone shows only the name otherwise. The words left out can still be read out.
            <Tag tone="now"><span className={styles.up}>{active === seat && !table ? <>Your turn<span className={styles.unseen}> ({phase === "STRATEGY" ? "Picking" : "Up"}: {short(active)})</span></>
              : <><span className={styles.upWord}>{phase === "STRATEGY" ? "Picking" : "Up"}: </span>{short(active)}</>}</span></Tag>
          ) : null}
        </div>
        <button className={styles.seatBtn} onClick={() => setSheet({ kind: "seat" })} aria-label="Change seat" aria-haspopup="dialog">
          {seat ? <Swatch faction={seat} color={factions[seat]?.color} small /> : null}
          <span><small>{table ? "All actions" : "You"}</small><b>{seat ? short(seat) : table ? "Shared screen" : "Watching"}</b></span>
          <Chevron />
        </button>
      </header>

      {tab === "now" ? (
        <main className={cx(styles.main, styles.split)}>
          <div className={styles.col}>
            <OfflineBanner gameId={gameId} />
            <LockedBanner open={setSheet} />
            <PausedBanner ctx={ctx} />
            {phase !== "END" ? <GameEndBanner {...ctx} /> : null}
            {phase === "SETUP" ? <TfSetupCard ctx={ctx} /> : null}
            <CombatBanner ctx={ctx} />
            {phase !== "END" ? <HandoverCards ctx={ctx} /> : null}
            {phase === "END" ? <NowEnd {...ctx} /> : phase === "ACTION" ? <NowAction {...turnCtx} /> : phase === "STRATEGY" ? <NowStrategy {...turnCtx} /> : phase === "STATUS" ? <NowStatus {...ctx} /> : phase === "AGENDA" ? <NowAgenda {...ctx} /> : phase === "SETUP" ? <NowSetup {...ctx} /> : phase === "EDICT" ? <NowEdict {...ctx} /> : <NotNativeYet phase={phase} gameId={gameId} seat={seat} />}
            <PhotoReminder ctx={ctx} />
            {phase === "ACTION" || phase === "STATUS" || phase === "AGENDA" || phase === "STRATEGY" ? (
              <section className={kit.card} aria-label="Anything else">
                <p className={kit.eyebrow}><span>Anything else?</span></p>
                <Rows flush><ActionCardButton ctx={ctx} /><PointsButton ctx={ctx} /></Rows>
              </section>
            ) : null}
          </div>
          <div className={styles.col}>
            {phase === "ACTION" ? <CardBoard {...ctx} /> : null}
            <Race {...ctx} />
            <Recent {...ctx} log={log} onLog={() => setTab("log")} />
          </div>
        </main>
      ) : null}
      {tab === "table" ? <main className={cx(styles.main, styles.split)}><TableTab {...ctx} /></main> : null}
      {tab === "map" ? (
        <main className={cx(styles.main, dockInfo && mapBig ? styles.mainFull : styles.mapSplit)}>
          <MapTab {...ctx} big={dockInfo ? { on: mapBig, set: setMapBig } : undefined} />
        </main>
      ) : null}
      {tab === "log" ? <main className={cx(styles.main, styles.wideLog)}><LogTab {...ctx} log={log} /></main> : null}

      {w.toast ? (
        <div className={cx(kit.toast, w.toast.tone === "error" && kit.toastError)} role="status" onClick={w.toast.tone === "error" ? () => w.setToast(undefined) : undefined}>
          <span>{w.toast.head ? <b style={{ display: "block" }}>{w.toast.head}</b> : null}{w.toast.text}{w.toast.as ? ` (logged as ${seat ? "you" : "a watching phone"}, for ${short(w.toast.as)})` : null}</span>
          {w.toast.undo ? <button onClick={(e) => { e.stopPropagation(); w.undoNewest(); }} disabled={w.pending}>Undo</button> : null}
          {w.toast.tone === "error" ? <button onClick={() => w.setToast(undefined)}>OK</button> : null}
        </div>
      ) : null}

      <nav className={styles.tabs} aria-label="Sections">
        {(["now", "table", "map", "log"] as Tab[]).map((t) => (
          <button key={t} aria-current={tab === t ? "page" : undefined} onClick={() => setTab(t)}>{t === "now" ? "Now" : t === "table" ? "Table" : t === "map" ? "Map" : "Log"}</button>
        ))}
      </nav>

      {/* A sheet closes when its save is answered: by then the player may have opened another one, which stays. */}
      {sheet ? <Sheets sheet={sheet} close={() => setOpened((o) => (o?.sheet === sheet ? undefined : o))} {...sheetCtx} setSeat={setSeat} prefs={prefs} setPrefs={setPrefs} wide={wide} /> : null}
      <RestoreWatch gameId={gameId} closeSheets={() => setOpened(undefined)} />
    </PlayPopouts>
    </div>
    </DockContext.Provider>
  );
}

// Sheets about a thing rather than a step: on a wide screen they can open beside it.
// Every sheet drawn with `dock` must be here, or its column covers the screen.
const INFO_SHEETS = new Set<Sheet["kind"]>(["player", "techTree", "system"]);
// Sheets that don't belong to a phase: they stay open when it changes.
const PHASELESS_SHEETS = new Set<Sheet["kind"]>(["seat", "unlock", "notes", "messages", "law", "playerEdit", "techTree", "results", "replay", "objectives", "gameSettings", "photo", "player", "points", "system", "actionCard"]);

function NotNativeYet({ phase, gameId, seat }: { phase: string; gameId: string; seat: Optional<FactionId> }) {
  return (
    <section className={kit.card}>
      <p className={kit.eyebrow}><span>{PHASES[phase] ?? phase} phase</span></p>
      <h2 className={kit.title}>This phase isn't on the new screen yet</h2>
      <p className={kit.sub}>Use the full screen for it. The score, the strategy cards and the log here stay up to date.</p>
      <Rows>
        {seat ? <RowLink href={`/game/${gameId}/${encodeURIComponent(seat)}`} external title="Your faction's full screen" detail="Upstream's page for your faction" /> : null}
        <RowLink href={`/game/${gameId}/main`} external title="The table screen" detail="Upstream's page for the whole table" />
      </Rows>
    </section>
  );
}

// ---------- shared panels ----------

// Every card picked this round, in its colour: filled until it's played.
function CardBoard({ factions, short }: Ctx) {
  const strategyCards = useStrategyCards();
  const passed = usePassedFactionIds();
  const picked = Object.values(strategyCards).filter((c): c is StrategyCard => !!c?.faction).sort((a, b) => a.order - b.order);
  const left = picked.filter((c) => !c.used).length;
  return (
    <section className={kit.card} aria-label="Strategy cards">
      <p className={kit.eyebrow}><span>Strategy cards</span><span className={kit.num}>{left ? `${left} left` : "All played"}</span></p>
      <ul className={styles.list}>
        {picked.map((c) => (
          <li key={c.id}>
            <CardTag card={c} used={c.used} />
            <span className={kit.grow}><Chip faction={c.faction!} factions={factions} short={short} small player={false} /></span>
            <Tag tone={c.used ? undefined : "done"}>{c.used ? "Played" : passed.includes(c.faction!) ? "Passed" : "Ready"}</Tag>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Race({ factions, short, open }: Ctx) {
  const rows = useRace(factions);
  const options = useOptions();
  const target = options["victory-points"] ?? 10;
  const row = (r: (typeof rows)[number]) => (
    <RowLink key={r.id} onClick={() => open({ kind: "player", faction: r.id })} label={`${short(r.id)}: ${r.total} points`}
      title={<Chip faction={r.id} factions={factions} short={short} small />}
      detail={<span style={{ display: "grid", gap: 4 }}>
        <span className={styles.bar} style={{ ["--c" as string]: pcolor(factions[r.id]?.color) }}><i style={{ width: `${Math.min(100, (r.total / target) * 100)}%` }} /></span>
        <span className={styles.srcs}>{r.groups.map((g, k) => <span key={g.label}>{k ? "· " : ""}{g.label} {g.points}</span>)}</span>
      </span>}
      end={<span className={styles.vp}>{r.total}</span>} />
  );
  // Alliance games (row 75): partners together, with the team's progress against the alliance rule.
  const teams = raceTeams(options, rows, factions, short);
  return (
    <section className={kit.card} aria-label="Score race">
      <p className={kit.eyebrow}><span>Race to {target}</span></p>
      {teams ? <RaceTeams teams={teams} rows={rows} row={row} short={short} /> : <Rows flush>{rows.map(row)}</Rows>}
    </section>
  );
}

function FeedRow({ e, factions, short, subject, line }: { e: ActionLogEntry<GameUpdateData> } & Pick<Ctx, "factions" | "short" | "subject" | "line">) {
  const mounted = useMounted();
  const s = line(e);
  if (!s) return null;
  const who = subject(e);
  const actor = actorOf(e);
  const capital = /^[A-Z]/.test(s);
  const by = actorNote(actor, who, short, s);
  return (
    <li>
      {who ? <Swatch faction={who} color={factions[who]?.color} small /> : <span />}
      <span>{who && !capital ? <b>{short(who)} </b> : null}{s}{by ? <span className={styles.feedBy}>{by}</span> : null}</span>
      <span className={styles.feedTime}>{mounted ? new Date(e.timestampMillis).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : ""}</span>
    </li>
  );
}

function Recent({ log, onLog, ...ctx }: Ctx & { log: ActionLog; onLog: () => void }) {
  const items: ActionLogEntry<GameUpdateData>[] = [];
  for (const e of log) {
    if (items.length === 3) break;
    if (ctx.line(e)) items.push(e);
  }
  const keys = entryKeys(items);
  return (
    <section className={kit.card} aria-label="What just happened">
      <p className={kit.eyebrow}><span>Just happened</span><Button kind="quiet" onClick={onLog}>Full log</Button></p>
      <ul className={styles.feed}>{items.map((e) => <FeedRow key={keys.get(e)} e={e} {...ctx} />)}</ul>
    </section>
  );
}

// The permanent export (app/api/fork/download/[gameId]), only once the game is over.
// Fetched rather than linked so the seat key goes along: a phone with a seat gets the messages in it.
function ExportRow({ gameId }: { gameId: string }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const save = async () => {
    setBusy(true); setFailed(false);
    try {
      const r = await fetch(`/api/fork/download/${gameId}`, { headers: seatHeaders(gameId), cache: "no-store" });
      if (!r.ok) throw new Error(`export ${r.status}`);
      const url = URL.createObjectURL(await r.blob());
      const a = Object.assign(document.createElement("a"), { href: url, download: `ti-export-${gameId}.json` });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <RowAction onClick={save} verb="Save" disabled={busy} title="Download the export" detail="The permanent copy: the game, its log, the photo list and, on a phone with a seat, the messages" />
      {failed ? <p className={kit.sub} role="alert" style={{ padding: "8px 6px" }}>The export isn't ready. Try again in a minute.</p> : null}
    </>
  );
}

function TableTab(ctx: Ctx) {
  const { factions, short, open } = ctx;
  const rows = useRace(factions);
  const active = useActiveFactionId();
  const passed = usePassedFactionIds();
  const state = useGameState();
  const strategyCards = useStrategyCards();
  const alliance = (useOptions()["game-variant"] ?? "normal").startsWith("alliance");
  const two = useMedia(TWO_COLUMNS);
  const players = (
    <section className={kit.card} aria-label="Players">
      <p className={kit.eyebrow}><span>Players by points</span></p>
      <Rows flush>
        {rows.map((r) => (
          <RowLink key={r.id} onClick={() => open({ kind: "player", faction: r.id })} label={`${short(r.id)}: ${r.total} points`}
            title={<Chip faction={r.id} factions={factions} short={short} />}
            detail={<span className={kit.line} style={{ flexWrap: "wrap", gap: 6, marginTop: 4 }}>
              {r.id === active ? <Tag tone="now">Playing</Tag> : null}
              {passed.includes(r.id) ? <Tag>Passed</Tag> : null}
              {state.speaker === r.id ? <Tag>Speaker</Tag> : null}
              {alliance && factions[r.id]?.alliancePartner ? <Tag>Allied with {short(factions[r.id]?.alliancePartner)}</Tag> : null}
              {getStrategyCardsForFaction(strategyCards, r.id).map((c) => <CardTag key={c.id} card={c} used={c.used} still />)}
            </span>}
            end={<span className={styles.vp} style={{ color: "var(--ink)" }}>{r.total}</span>} />
        ))}
      </Rows>
    </section>
  );
  const soFar = (
    <section className={kit.card} aria-label="The game so far">
      <Rows flush>
        <RowLink onClick={() => open({ kind: "results" })} title="How the game went" detail="Points and technology by round, the map by round, time per player" />
        <RowLink href={`/api/${ctx.gameId}/download`} download={`ti-game-${ctx.gameId}.json`} title="Download the game" detail="The setup, timers and full log as a JSON file" />
        {state.phase === "END" ? <ExportRow gameId={ctx.gameId} /> : null}
        <RowLink href={`/restore/${ctx.gameId}`} external title="Restore an earlier moment" detail="Put the game back to how it was after any change, or get the table sheet to carry on on paper" />
      </Rows>
    </section>
  );
  // On a tablet or wider: the game's state on the left; this game's notes, records
  // and settings on the right. A phone keeps one list in this order.
  if (two) {
    return (
      <>
        <div className={styles.col}>{players}<TurnOrderCard ctx={ctx} /><ObjectivesCard ctx={ctx} /><LawsCard ctx={ctx} /><ClockCard ctx={ctx} /><ExpeditionCard ctx={ctx} /><TyrantCard ctx={ctx} /></div>
        <div className={styles.col}><NotesCard ctx={ctx} /><MessagesCard ctx={ctx} /><GameCard ctx={ctx} />{soFar}<PhotosCard ctx={ctx} /></div>
      </>
    );
  }
  return (
    <>
    {players}
    <TurnOrderCard ctx={ctx} />
    <ObjectivesCard ctx={ctx} />
    <NotesCard ctx={ctx} />
    <MessagesCard ctx={ctx} />
    <GameCard ctx={ctx} />
    {soFar}
    <PhotosCard ctx={ctx} />
    <LawsCard ctx={ctx} />
    <ClockCard ctx={ctx} />
    <ExpeditionCard ctx={ctx} />
    <TyrantCard ctx={ctx} />
    </>
  );
}

// How many rounds the Log shows at first, and how many more each tap adds.
const LOG_ROUNDS = 2;
// Matches .split in play.module.scss.
const TWO_COLUMNS = "(min-width: 760px)";

function LogTab({ log, ...ctx }: Ctx & { log: ActionLog }) {
  const [who, setWho] = useState<string>("everyone");
  // The oldest round the reader asked for (0 = the whole game); undefined = the newest
  // LOG_ROUNDS. A round, not a count back from the newest, so it stays as rounds start.
  const [shownFrom, setShownFrom] = useState<Optional<number>>();
  const order = useOrderedFactionIds("SPEAKER");
  const group = newestGroup(log);
  // Each entry's line and subject once per log change, not on every render.
  const lines = useMemo(() => {
    const m = new WeakMap<ActionLogEntry<GameUpdateData>, { line: string | null; subject: Optional<FactionId> }>();
    for (const e of log) m.set(e, { line: ctx.line(e), subject: ctx.subject(e) });
    return m;
  }, [log, ctx.factions, ctx.subject, ctx.imperial]); // what ctx.line and ctx.subject read
  const lineOf = (e: ActionLogEntry<GameUpdateData>) => lines.get(e)?.line ?? null;
  const subjectOfRow = (e: ActionLogEntry<GameUpdateData>) => lines.get(e)?.subject;
  const roundOf = useMemo(() => roundsOf(log), [log]);
  const { places } = ctx;
  const keys = useMemo(() => entryKeys(log), [log]);
  // The ADVANCE_PHASE that ended each entry's phase, for its duration; none for the current phase.
  const phaseEnd = useMemo(() => {
    const durations = phaseDurations(log);
    const m = new WeakMap<ActionLogEntry<GameUpdateData>, number>();
    let ender: Optional<ActionLogEntry<GameUpdateData>>, prev: Optional<string>;
    for (const e of log) {
      const phase = places.get(e)?.phase;
      if (e.data.action === "ADVANCE_PHASE") ender = e;
      else if (phase !== prev) ender = undefined; // game over and back
      prev = phase;
      const d = ender && durations.get(ender);
      if (d !== undefined) m.set(e, d);
    }
    return m;
  }, [log, places]);
  const newest = log[0] ? roundOf.get(log[0]) ?? 0 : 0;
  const oldestShown = Math.min(shownFrom ?? Infinity, Math.max(0, newest - LOG_ROUNDS + 1));
  const rows = log.filter((e) => (roundOf.get(e) ?? 0) >= oldestShown && lineOf(e) && (who === "everyone" || subjectOfRow(e) === who));
  const nextFrom = Math.max(0, oldestShown - LOG_ROUNDS), nextTo = oldestShown - 1;
  const roundName = (r: number) => (r === 0 ? "Setup" : `Round ${r}`);
  return (
    <section className={cx(kit.card, styles.log)} aria-label="Game log">
      <p className={kit.eyebrow}><span>Game log</span><span>Newest first</span></p>
      {group.length ? (
        <div className={kit.banner}>
          <span className={kit.grow}>Newest: {ctx.describe(group)}</span>
          <Button size="small" disabled={ctx.w.pending} onClick={() => ctx.w.undoNewest(groupKey(group))}>Undo</Button>
        </div>
      ) : null}
      <Choices label="Show" value={who} onChange={setWho}
        options={[{ value: "everyone", label: "Everyone" }, ...order.map((id) => ({ value: id as string, label: ctx.short(id) }))]} />
      <ul className={styles.feed}>{rows.map((e, i) => {
        const r = roundOf.get(e) ?? 0, place = places.get(e);
        const before = i > 0 ? rows[i - 1]! : undefined, was = before && places.get(before);
        const roundHead = !before || roundOf.get(before) !== r;
        const phaseHead = !!place && !(r === 0 && place.phase === "SETUP") && (roundHead || was?.phase !== place.phase);
        const turnHead = !!place?.owner && (phaseHead || roundHead || was?.turn !== place.turn);
        const d = phaseEnd.get(e);
        return (
          <Fragment key={keys.get(e)}>
            {roundHead ? <li className={styles.feedHead}><h3>{roundName(r)}</h3></li> : null}
            {phaseHead ? <li className={styles.feedSub}><h4>{place.phase === "END" ? PHASES.END : `${PHASES[place.phase] ?? place.phase} phase`}{d !== undefined ? ` · ${fmtDuration(d * 1000)}` : ""}</h4></li> : null}
            {turnHead ? <li className={styles.feedTurn}><h5>{ctx.short(place.owner)}&rsquo;s turn</h5></li> : null}
            <FeedRow e={e} {...ctx} line={lineOf} subject={subjectOfRow} />
          </Fragment>
        );
      })}</ul>
      {oldestShown > 0 ? (
        <div className={kit.line} style={{ flexWrap: "wrap", gap: 8, marginTop: 8 }}>
          <Button kind="quiet" onClick={() => setShownFrom(nextFrom)}>
            {nextFrom === nextTo ? `Show ${nextTo === 0 ? "setup" : `round ${nextTo}`}` : "Show earlier rounds"}
          </Button>
          {oldestShown > LOG_ROUNDS ? <Button kind="quiet" onClick={() => setShownFrom(0)}>Show the whole game</Button> : null}
        </div>
      ) : null}
    </section>
  );
}

// ---------- sheets ----------

// Upstream's theme script (src/util/theme.ts) keeps the choice in localStorage and
// exposes __setPreferredTheme; its toggle lives in the top bar /play hides.
function useTheme() {
  const [theme, setTheme] = useState<Optional<string>>();
  useEffect(() => setTheme(document.documentElement.dataset.theme), []);
  const choose = (t: string) => {
    (window as unknown as { __setPreferredTheme?: (t: string) => void }).__setPreferredTheme?.(t);
    setTheme(t);
  };
  return [theme, choose] as const;
}

type DeviceProps = { setSeat: (id: Optional<FactionId>) => void; prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void; wide: boolean };

// This device: whose phone it is, whether it shows every player's actions, and how it looks.
function DeviceSheet({ close, setSeat, prefs, setPrefs, wide, ...ctx }: Ctx & DeviceProps & { close: () => void }) {
  const { factions, short } = ctx;
  const order = useOrderedFactionIds("SPEAKER");
  const [theme, setTheme] = useTheme();
  const seatKey = useSeatKey(ctx.gameId, ctx.seat); // claims nothing: picking a seat only sets focus; the panel's confirm claims
  // Which seats are set up on this phone or another (asked again after a claim, join or release); nothing when offline.
  const seatMap = useSeatMap(ctx.gameId, `${ctx.seat ?? ""}|${seatKey.status}`, !seatKey.busy && seatKey.status !== "checking");
  const setUpOn = (id: string) => (seatMap?.[id] === "this" ? "set up on this phone" : seatMap?.[id] === "other" ? "set up on another phone" : undefined);
  return (
    <KitSheet title="This device" close={close}>
      <Choices label="Whose phone is this?" value={ctx.seat ?? "watching"} onChange={(v) => setSeat(v === "watching" ? undefined : v as FactionId)}
        options={[...order.map((id) => ({ value: id as string, label: <Chip faction={id} factions={factions} short={short} small />, note: setUpOn(id) })), { value: "watching", label: "Nobody's: just watching" }]} />
      <p className={kit.sub}>Your seat decides what this phone leads with and whose private notes it can read. It doesn't limit what you can do.</p>
      {ctx.seat ? <SeatPanel seatKey={seatKey} short={short} seat={ctx.seat} onReleased={() => setSeat(undefined)} /> : null}
      <div className={kit.section}>
        <Switch label="Always show actions" detail="For whoever is up, on a shared iPad or laptop. Off: only this seat's turn; for others, tap “Do it for…”."
          checked={prefs.always} onChange={(b) => setPrefs({ always: b })} />
      </div>
      <div className={kit.section}>
        <Choices label="Theme" value={theme} onChange={setTheme} options={[{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }]} />
      </div>
      <div className={kit.section}>
        <TextSizeChoice prefs={prefs} setPrefs={setPrefs} />
      </div>
      {wide ? (
        <div className={kit.section}>
          <Choices label="On a wide screen, a player's or a system's details open" value={prefs.dock} onChange={(v) => setPrefs({ dock: v })}
            options={[{ value: "beside", label: "Beside the screen" }, { value: "over", label: "Over the screen" }]} />
        </div>
      ) : null}
      <Button kind="primary" block onClick={close}>Done</Button>
    </KitSheet>
  );
}

function Sheets({ sheet, close, setSeat, prefs, setPrefs, wide, ...ctx }: Ctx & DeviceProps & { sheet: Sheet; close: () => void }) {
  const { factions, short, w } = ctx;
  const planets = usePlanets();
  const relics = useRelics();
  const currentTurn = useCurrentTurn();
  const strategyCards = useStrategyCards();
  const order = useOrderedFactionIds("SPEAKER");
  const checksAndBalances = useAgenda("Checks and Balances");
  const phase = useGameState().phase;
  const [q, setQ] = useState("");
  const [to, setTo] = useState<Optional<FactionId>>();
  const [taking, setTaking] = useState<Optional<Planet>>(); // claim: a planet from another player, by hand, waiting for Confirm
  switch (sheet.kind) {
    case "score":
    case "give":
    case "reveal":
      return <StatusSheet sheet={sheet} close={close} ctx={ctx} />;
    case "objectives":
      return <ObjectivesSheet close={close} ctx={ctx} />;
    case "research":
      return <ResearchSheet faction={sheet.faction} follow={sheet.follow} step={sheet.step} close={close} ctx={ctx} />;
    case "combat":
      return <StartCombatSheet attacker={sheet.attacker} close={close} ctx={ctx} />;
    case "endCombat":
      return <EndCombatSheet before={sheet.before} close={close} ctx={ctx} />;
    case "system":
      return <SystemSheet system={sheet.system} close={close} ctx={ctx} />;
    case "expedition":
      return <ExpeditionSheet faction={sheet.faction} close={close} ctx={ctx} />;
    case "points":
      return <PointsSheet phase={phase} close={close} ctx={ctx} />;
    case "actionCard":
      return <ActionCardSheet faction={sheet.faction} close={close} ctx={ctx} />;
    case "component":
      return <ComponentSheet faction={sheet.faction} close={close} ctx={ctx} />;
    case "relic":
      return <RelicSheet faction={sheet.faction} planet={sheet.planet} fix={sheet.fix} close={close} ctx={ctx} />;
    case "agenda":
    case "vote":
    case "resolve":
      return <AgendaSheet sheet={sheet} close={close} ctx={ctx} />;
    case "playerEdit":
      return <PlayerEditSheet faction={sheet.faction} close={close} ctx={ctx} />;
    case "techTree":
      return <TechTreeSheet faction={sheet.faction} close={close} ctx={ctx} />;
    case "frontier":
      return <FrontierSheet faction={sheet.faction} close={close} ctx={ctx} />;
    case "mapTile":
      return <MapTileSheet component={sheet.component} faction={sheet.faction} close={close} ctx={ctx} />;
    case "singularity":
      return <SingularitySheet close={close} ctx={ctx} />;
    case "baal":
      return <BaalSheet close={close} ctx={ctx} />;
    case "law":
      return <LawSheet agenda={sheet.agenda} close={close} ctx={ctx} />;
    case "gift":
      return <GiftSheet close={close} ctx={ctx} />;
    case "strategySwap":
      return <SwapSheet by={sheet.by} arbiter={sheet.arbiter} close={close} ctx={ctx} />;
    case "statusAbility":
      return <StatusAbilitySheet ability={sheet.ability} close={close} ctx={ctx} />;
    case "agendaCard":
      return <AgendaCardSheet card={sheet.card} faction={sheet.faction} rider={sheet.rider} close={close} ctx={ctx} />;
    case "setupChoice":
      return <SetupChoiceSheet faction={sheet.faction} close={close} ctx={ctx} />;
    case "rapid":
      return <RapidSheet faction={sheet.faction} close={close} ctx={ctx} />;
    case "starting":
      return <StartingSheet faction={sheet.faction} close={close} ctx={ctx} />;
    case "unlock":
      return <UnlockSheet close={close} ctx={ctx} />;
    case "notes":
      return <NotesSheet close={close} ctx={ctx} />;
    case "messages":
      return <MessagesSheet close={close} ctx={ctx} />;
    case "seat":
      return <DeviceSheet close={close} setSeat={setSeat} prefs={prefs} setPrefs={setPrefs} wide={wide} {...ctx} />;
    case "claim": {
      // free: a hand edit from the player's sheet, outside a tactical action, so no one-system limit (upstream's planet modal has none).
      const list = claimablePlanets(planets, sheet.faction, sheet.free ? [] : currentTurn)
        .filter((p) => !sheet.peace || p.id !== "Mecatol Rex")
        .filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase()))
        .sort((a, b) => Number(!!a.owner) - Number(!!b.owner) || a.name.localeCompare(b.name));
      const take = async (p: Planet) => {
        if (!(await w.write([Events.ClaimPlanetEvent(sheet.faction, p.id)], `${short(sheet.faction)} took control of ${p.name}${p.owner ? ` from ${short(p.owner)}` : ""}`, sheet.faction))) return;
        // First to take a relic planet (Cocytus, Lethe, Phlegethon, Styx) gains a relic, as upstream's ClaimPlanetsSection.
        const relicPlanet = !p.owner && (p.attributes ?? []).includes("relic");
        if (relicPlanet && ctx.tracks("RELICS") && Object.values(relics).some((r) => r && !r.owner)) ctx.open({ kind: "relic", faction: sheet.faction, planet: p.id, fix: sheet.free });
        else close();
      };
      return (
        <KitSheet title={sheet.peace ? `${short(sheet.faction)}: Peace Accords` : `${short(sheet.faction)} takes control of…`} close={close}>
          {sheet.peace ? <p className={kit.sub}>A planet next to one Xxcha controls, other than Mecatol Rex.</p> : null}
          {/* A hand edit that moves a planet between players is a transfer: it asks once (docs/ktn/design.md). Combat in a tactical action doesn't. */}
          {taking ? (
            <div style={{ display: "grid", gap: 8 }}>
              <p className={kit.confirm}>{short(sheet.faction)} takes {taking.name} from {short(taking.owner)}?</p>
              <div className={kit.buttons}>
                <Button kind="primary" disabled={w.pending} onClick={() => take(taking)}>Confirm</Button>
                <Button onClick={() => setTaking(undefined)}>Cancel</Button>
              </div>
            </div>
          ) : (
            <>
              <input className={kit.search} id="play-planet-search" type="search" placeholder="Find a planet" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a planet" />
              <Rows>
                {list.slice(0, 80).map((p) => (
                  <RowAction key={p.id} verb="Take" disabled={w.pending} title={p.name} detail={p.owner ? `${short(p.owner)}'s` : undefined}
                    end={<span className={kit.num}>{p.resources}/{p.influence}</span>}
                    onClick={() => (sheet.free && p.owner ? setTaking(p) : take(p))} />
                ))}
              </Rows>
            </>
          )}
        </KitSheet>
      );
    }
    case "pass":
      return <PassSheet faction={sheet.faction} close={close} ctx={ctx} />;
    case "gameSettings":
      return <GameSettingsSheet close={close} ctx={ctx} />;
    case "photo":
      return <PhotoSheet id={sheet.id} close={close} ctx={ctx} />;
    case "results":
      return <ResultsSheet close={close} ctx={ctx} />;
    case "replay":
      return <ReplaySheet close={close} ctx={ctx} />;
    case "skip":
      return <SkipTurnSheet faction={sheet.faction} close={close} ctx={ctx} />;
    case "puppets":
      return <PuppetsSheet faction={sheet.faction} close={close} ctx={ctx} />;
    case "card": {
      const c = strategyCards[sheet.card];
      const picker = sheet.pickFor;
      const canPick = !!picker && !!c && !c.faction && !c.invalid;
      const giving = canPick && !!checksAndBalances?.passed;
      const targets = giving ? checksAndBalancesTargets(Object.values(strategyCards).filter((x): x is StrategyCard => !!x), order, picker) : [];
      const pick = async (target: FactionId) => {
        if (!picker || !c) return;
        const label = target === picker ? `${short(picker)} picked ${c.name}` : `${short(picker)} gave ${c.name} to ${short(target)}`;
        if (await w.write([Events.AssignStrategyCardEvent(target, c.id, picker)], label, picker)) { setTo(undefined); close(); }
      };
      return (
        <KitSheet title={c?.name ?? sheet.card} close={close}>
          {c ? <div><CardTag card={c} used={!!c.faction || !!c.invalid} large still /></div> : null}
          <p className={kit.eyebrow}><span>Primary</span></p><p style={{ whiteSpace: "pre-line", margin: 0 }}>{c?.primary}</p>
          <p className={kit.eyebrow}><span>Secondary</span></p><p style={{ whiteSpace: "pre-line", margin: 0 }}>{c?.secondary}</p>
          {canPick && !giving ? (
            <Button kind="primary" size="tall" block disabled={w.pending} onClick={() => pick(picker)}>
              {picker === ctx.seat ? `Pick ${c.name}` : `Pick ${c.name} for ${short(picker)}`}
            </Button>
          ) : null}
          {giving ? (
            <div className={kit.section}>
              <Choices label="Checks and Balances: who gets it?" value={to} onChange={(v) => setTo(v as FactionId)}
                options={targets.map((id) => ({ value: id as string, label: <Chip faction={id} factions={factions} short={short} small /> }))} />
              {to ? (
                <>
                  <p className={kit.confirm}>{to === picker ? `${short(picker)} keeps ${c.name}, since nobody else has room for a card.` : `${short(picker)} gives ${c.name} to ${short(to)}.`}</p>
                  <Button kind="primary" size="tall" block disabled={w.pending} onClick={() => pick(to)}>Confirm</Button>
                </>
              ) : null}
            </div>
          ) : null}
        </KitSheet>
      );
    }
    case "player":
      return <PlayerSheet faction={sheet.faction} close={close} ctx={ctx} />;
  }
}
