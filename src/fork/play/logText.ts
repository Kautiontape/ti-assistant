// Pure helpers for the /play log's text. No runtime imports, so a node test can load it.

// Who did this (same shape as logic.ts's Actor, recorded by the fork's write layer).
export interface LogActor {
  seat?: FactionId; // the phone's seat, if any
  as?: FactionId; // the faction the action was for, when it isn't the seat's
  id: string; // shared by every entry of one action, for grouped undo
  table?: boolean; // sent from a shared screen ("Always show actions")
}

// The small "who acted" note under a log line, or null when the line already says it.
// `subject` is the faction the line starts with; `name` shortens a faction id; `text`
// is the line's sentence: "By <seat>" is dropped when it already names the seat
// ("received Support for the Throne from Sol", "Naalu gave the 0 token to Hacan"),
// leaving just "On the shared screen" when it came from there.
export function actorNote(actor: LogActor | undefined, subject: FactionId | undefined, name: (id: string) => string, text?: string): string | null {
  if (!actor) return null; // entries from upstream's screens
  const onTable = actor.table ? " on the shared screen" : "";
  if (actor.as && actor.seat) return `${name(actor.seat)} did this for ${name(actor.as)}${onTable}`;
  if (actor.as) return actor.table ? `Done on the shared screen for ${name(actor.as)}` : `A watching phone did this for ${name(actor.as)}`;
  if (actor.seat && actor.seat === subject) return actor.table ? "On the shared screen" : null;
  if (actor.seat && text && names(text, name(actor.seat))) return actor.table ? "On the shared screen" : null;
  if (actor.seat) return `By ${name(actor.seat)}${onTable}`;
  return actor.table ? "On the shared screen" : "From a watching phone";
}

// `who` as a whole word in `text` ("Sol", not the start of "Solar").
function names(text: string, who: string): boolean {
  if (!who) return false;
  const word = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);
  for (let at = text.indexOf(who); at >= 0; at = text.indexOf(who, at + 1)) {
    if (!word(text[at - 1]) && !word(text[at + who.length])) return true;
  }
  return false;
}

const MAHACT = "Mahact Gene-Sorcerers";

// Past tense of a leader change, in PlayerEdit's words; the stored event has
// prevState (UpdateLeaderStateHandler), which tells readied from unlocked.
function leaderPast(state: string, prev?: string): string {
  if (state !== "readied") return state; // exhausted, locked, purged
  return prev === "locked" ? "unlocked" : prev === "purged" ? "unpurged" : "readied";
}

// Sentences for /play writes that logic.ts's sentence() doesn't cover, with the
// same contract: no subject (the UI adds it to a lowercase sentence), and a
// capital letter when the line names nobody. Null for anything else.
export function moreSentence(data: GameUpdateData, name: (id: string) => string): string | null {
  const ev = ((data as { event?: Record<string, unknown> }).event ?? {}) as Record<string, any>;
  switch (data.action) {
    // The event's faction holds fromFaction's Alliance; Mahact keeps command tokens
    // in its fleet pool instead (PlayerEdit.tsx).
    case "GAIN_ALLIANCE":
      return ev.faction === MAHACT ? `took ${name(ev.fromFaction)}'s command token into its fleet pool` : `gained ${name(ev.fromFaction)}'s Alliance`;
    case "LOSE_ALLIANCE":
      return ev.faction === MAHACT ? `returned ${name(ev.fromFaction)}'s command token` : `gave back ${name(ev.fromFaction)}'s Alliance`;
    case "LOSE_RELIC": return `lost ${ev.relic}`;
    case "PURGE_RELIC": return `purged ${ev.relic}${ev.unravel ? " (Unravel)" : ""}`;
    case "UNPURGE_RELIC": return `took back purging ${ev.relic}`;
    // MapTiles.tsx: adding sends "-1" as the old tile, taking it back sends "-1" as the
    // new one, Riftwalker Meian swaps two real tiles. A table event, so it names nobody.
    case "SWAP_MAP_TILES": {
      const from = String(ev.oldItem?.systemNumber), to = String(ev.newItem?.systemNumber);
      if (from === "-1") return `System ${to} was added to the map`;
      if (to === "-1") return `System ${from} was taken off the map`;
      return `Systems ${from} and ${to} were swapped`;
    }
    case "UPDATE_LEADER_STATE": return `${ev.leaderId} ${leaderPast(ev.state, ev.prevState)}`;
    case "UPDATE_BREAKTHROUGH_STATE": return ev.state === "readied" ? "unlocked their breakthrough" : "locked their breakthrough";
    case "PLAY_ADJUDICATOR_BAAL": return `replaced system ${ev.systemId} with the supernova (Adjudicator Ba'al)`;
    case "UNDO_ADJUDICATOR_BAAL": return "took back Adjudicator Ba'al";
    case "HIDE_OBJECTIVE": return `Objective went back to the deck: ${ev.objective}`;
    case "UNPASS": return "unpassed";
    case "SET_OBJECTIVE_POINTS": return `${ev.objective} now counts ${ev.points} point${Math.abs(ev.points) === 1 ? "" : "s"}`;
    case "REMOVE_STARTING_TECH": return `took back ${ev.tech} as a starting technology`;
    case "UNPURGE_SYSTEM": return `took back purging system ${ev.systemId}`;
    // Take-backs: upstream's updateActionLog looks back only to the first turn boundary,
    // so one whose original is in an earlier turn (Ancient Burial Sites taken back after
    // the agenda resolved, say) stays in the log. In the same turn upstream deletes both.
    case "UNPLAY_ACTION_CARD":
    case "UNPLAY_PROMISSORY_NOTE": return `took back ${ev.card}`;
    case "UNPLAY_RIDER": return `took back ${ev.rider}`;
    case "UNPLAY_LEADER": return `took back playing ${ev.leader}`;
    case "UNPURGE_TECH": return `took back purging ${ev.techId}`;
    case "UNPLAY_COMPONENT": return `took back ${ev.name}`;
    // playRelic.ts: the Crown's take-back unscores "Tomb + Crown of Emphidia".
    case "UNPLAY_RELIC":
      if (ev.relic === "Maw of Worlds" && ev.tech) return `took back Maw of Worlds and ${ev.tech}`;
      if (ev.relic === "The Crown of Emphidia") return "took back purging The Crown of Emphidia and its point";
      return `took back ${ev.relic}`;
    default: return null;
  }
}

// ---------- points upstream scores without a log line of their own ----------

const BOOK = "Book of Latvinia", SHARD = "Shard of the Throne", STYX = "Styx", MECATOL = "Mecatol Rex";
// Agendas whose elected player scores the agenda as an objective (upstream's
// resolveAgenda.ts); the Crown relic is "Tomb + Crown of Emphidia", said by PLAY_RELIC's line.
const POINT_AGENDAS = new Set([SHARD, "The Crown of Emphidia", "Political Censure"]);
const IMPERIAL = new Set(["Imperial", "Aeterna"]);
// The components whose sub-component can be Imperial for a point (selectSubComponent.ts);
// Strategize sends one too, without a point.
const IMPERIAL_COMPONENTS = new Set(["Mathis Mathinus", "Overrule", "Sins of the Father"]);
// Upstream's TURN_BOUNDARIES (src/util/api/actionLog.ts), copied: no runtime imports here.
const TURN_BOUNDARIES = new Set(["ASSIGN_STRATEGY_CARD", "ADVANCE_PHASE", "END_TURN", "HIDE_AGENDA", "RESOLVE_AGENDA", "END_GAME", "CHOOSE_EDICT"]);

// What a line's points did, appended to its sentence: "" when it scored nothing.
// Shard of the Throne (gainRelic.ts, purgeRelic.ts), Styx (claimPlanet.ts), Book of
// Latvinia (fork/actions/latvinia.ts), the point agendas. Mecatol Rex's Custodians point is already in CLAIM_PLANET's sentence.
export function pointSuffix(data: GameUpdateData, name: (id: string) => string): string {
  const ev = ((data as { event?: Record<string, unknown> }).event ?? {}) as Record<string, any>;
  switch (data.action) {
    case "PLAY_COMPONENT": return ev.scored ? " (+1 point)" : "";
    case "GAIN_RELIC": return ev.relic === SHARD ? " (+1 point)" : "";
    case "LOSE_RELIC": return ev.relic === SHARD ? " (−1 point)" : "";
    // The owner isn't in the event: purgeRelic.ts reads it from the game.
    case "PURGE_RELIC": return ev.relic === SHARD ? " (its holder loses 1 point)" : "";
    case "UNPURGE_RELIC": return ev.relic === SHARD ? " (its holder gets 1 point back)" : "";
    case "CLAIM_PLANET":
      if (ev.planet !== STYX) return "";
      return ev.prevOwner ? ` (+1 point; ${name(ev.prevOwner)} loses Styx's point)` : " (+1 point)";
    case "UNCLAIM_PLANET": return ev.planet === STYX ? " (−1 point)" : "";
    case "RESOLVE_AGENDA": return POINT_AGENDAS.has(ev.agenda) && ev.target ? " (+1 point)" : "";
    default: return "";
  }
}

type LogEntry = ActionLogEntry<GameUpdateData>;
const eventOf = (e: LogEntry) => ((e.data as { event?: Record<string, unknown> }).event ?? {}) as Record<string, any>;

// The Imperial (or Aeterna) picks that scored an Imperial Point: upstream scores
// one for the active player if they hold Mecatol Rex then (selectAction.ts,
// selectSubComponent.ts). `subject` is whose turn the entry was (PlayApp's).
// A sub-component scores only when the turn's component is one of IMPERIAL_COMPONENTS:
// like getCurrentTurnLogEntries, the turn's first PLAY_COMPONENT, and an agenda
// resolved in the action phase doesn't end the turn.
export function imperialPoints(log: LogEntry[], subject: (e: LogEntry) => FactionId | undefined): WeakSet<LogEntry> {
  const out = new WeakSet<LogEntry>();
  let mecatol: FactionId | undefined;
  let component: string | undefined; // the current turn's
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i]!, ev = eventOf(e);
    if (TURN_BOUNDARIES.has(e.data.action) && !(e.data.action === "RESOLVE_AGENDA" && ev.phase === "ACTION")) component = undefined;
    switch (e.data.action) {
      case "PLAY_COMPONENT": component ??= ev.name; break;
      case "CLAIM_PLANET": if (ev.planet === MECATOL) mecatol = ev.faction; break;
      case "UNCLAIM_PLANET": if (ev.planet === MECATOL && ev.faction === mecatol) mecatol = undefined; break;
      case "SELECT_ACTION":
      case "SELECT_SUB_COMPONENT": {
        const pick = e.data.action === "SELECT_ACTION" ? ev.action : ev.subComponent;
        const who = subject(e);
        const counts = e.data.action === "SELECT_ACTION" || IMPERIAL_COMPONENTS.has(component ?? "");
        if (counts && IMPERIAL.has(pick) && who && who === mecatol) out.add(e);
        break;
      }
    }
  }
  return out;
}

// A log line with the Imperial point it scored (imperialPoints), which upstream logs nowhere else.
export const withImperial = (line: string | null, scored: boolean): string | null =>
  line && scored ? `${line} and scored an Imperial point (Mecatol Rex)` : line;

export interface ManualPoints { vps: number; round: number; reason?: string }

// The round each of a faction's point sources came, oldest first: objectives by id
// (a take-back drops the latest), the Shard of the Throne, Styx, the Custodians
// token and Imperial Points that upstream scores as objectives, and points by hand.
export function pointRounds(log: LogEntry[], factionId: FactionId, roundOf: WeakMap<LogEntry, number>,
  imperial: WeakSet<LogEntry>, subject: (e: LogEntry) => FactionId | undefined) {
  const byObjective = new Map<string, number[]>();
  const manual: ManualPoints[] = [];
  const score = (id: string, round: number) => { const r = byObjective.get(id) ?? []; r.push(round); byObjective.set(id, r); };
  const unscore = (id: string) => { byObjective.get(id)?.pop(); };
  // Who holds each single-holder point: upstream replaces its scorers outright.
  let shardRelic: FactionId | undefined, styx: FactionId | undefined, custodians: FactionId | undefined;
  const moveTo = (id: string, from: FactionId | undefined, to: FactionId | undefined, round: number) => {
    if (from === factionId) unscore(id);
    if (to === factionId) score(id, round);
    return to;
  };
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i]!, ev = eventOf(e), round = roundOf.get(e) ?? 0;
    const mine = ev.faction === factionId;
    switch (e.data.action) {
      case "SCORE_OBJECTIVE": if (mine) score(ev.objective, round); break;
      case "UNSCORE_OBJECTIVE": if (mine) unscore(ev.objective); break;
      case "PLAY_COMPONENT": if (ev.scored && ev.factionId === factionId) score(BOOK, round); break;
      case "GAIN_RELIC":
        if (ev.relic !== SHARD) break;
        shardRelic = ev.faction;
        if (mine) score(SHARD, round);
        break;
      case "LOSE_RELIC":
        if (ev.relic !== SHARD) break;
        if (ev.faction === shardRelic) shardRelic = undefined;
        if (mine) unscore(SHARD);
        break;
      case "PURGE_RELIC": if (ev.relic === SHARD && shardRelic === factionId) unscore(SHARD); break;
      case "UNPURGE_RELIC": if (ev.relic === SHARD && shardRelic === factionId) score(SHARD, round); break;
      case "RESOLVE_AGENDA": if (POINT_AGENDAS.has(ev.agenda) && ev.target === factionId) score(ev.agenda, round); break;
      // resolveAgenda.ts's repeal takes back Political Censure's point.
      case "REPEAL_AGENDA": if (ev.agenda === "Political Censure" && ev.target === factionId) unscore(ev.agenda); break;
      case "CLAIM_PLANET":
        if (ev.planet === STYX) styx = moveTo(STYX, styx, ev.faction, round);
        // The Custodians token goes to the first to claim Mecatol Rex; a later claim from nobody says it was gone (src/fork/actions/custodians.ts).
        if (ev.planet === MECATOL && !ev.prevOwner && ev.custodians !== false) custodians = moveTo("Custodians Token", custodians, ev.faction, round);
        break;
      case "UNCLAIM_PLANET": if (ev.planet === STYX) styx = moveTo(STYX, styx, undefined, round); break;
      case "SELECT_ACTION":
      case "SELECT_SUB_COMPONENT": if (imperial.has(e) && subject(e) === factionId) score("Imperial Point", round); break;
      case "MANUAL_VP_UPDATE":
        if (mine) manual.push(typeof ev.reason === "string" && ev.reason ? { vps: ev.vps, round, reason: ev.reason } : { vps: ev.vps, round });
        break;
    }
  }
  return { byObjective, manual };
}

// ---------- where each entry happened ----------

export interface LogPlace { phase: string; turn?: number; owner?: FactionId }

// The phase each entry fell in and, in the action phase, its turn (a number that
// differs from turn to turn) and whose turn it was. Walks newest first from the
// game's current phase: an ADVANCE_PHASE entry and older ones are in the phase it
// ended, END_TURN entries belong to the turn they end (the newest turn is the active
// player's), CONTINUE_GAME and older are in the game over, and END_GAME and older in
// the phase the game ended in (the one CONTINUE_GAME went back to, or finalPhase now).
export function placesOf(log: LogEntry[], now: { phase: string; activeplayer?: string; finalPhase?: string }): WeakMap<LogEntry, LogPlace> {
  const out = new WeakMap<LogEntry, LogPlace>();
  const real = (id?: string) => (id && id !== "None" ? (id as FactionId) : undefined);
  let phase = now.phase, turn = 0;
  let owner = phase === "ACTION" ? real(now.activeplayer) : undefined;
  let resumed: { phase: string; owner?: FactionId } | undefined;
  for (const e of log) {
    const ev = eventOf(e);
    switch (e.data.action) {
      case "ADVANCE_PHASE": phase = ev.state?.phase ?? phase; owner = undefined; turn++; break;
      case "END_TURN": owner = real(ev.prevFaction); turn++; break;
      case "CONTINUE_GAME": resumed = { phase, owner }; phase = "END"; owner = undefined; turn++; break;
      case "END_GAME":
        if (resumed) ({ phase, owner } = resumed);
        else {
          phase = now.finalPhase ?? phase;
          owner = phase === "ACTION" && now.phase === "END" ? real(now.activeplayer) : undefined;
        }
        resumed = undefined;
        turn++;
        break;
    }
    out.set(e, phase === "ACTION" ? (owner ? { phase, turn, owner } : { phase, turn }) : { phase });
  }
  return out;
}

// A React key per entry that stays with it as newer entries arrive (the log is newest
// first, so index keys would remount every row): its time and action, with a count
// only when entries share both, counted from the oldest so a new entry moves none.
export function entryKeys(entries: LogEntry[]): WeakMap<LogEntry, string> {
  const out = new WeakMap<LogEntry, string>();
  const seen = new Map<string, number>();
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]!, base = `${e.timestampMillis}:${e.data.action}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.set(e, n ? `${base}:${n}` : base);
  }
  return out;
}

// Game-clock seconds (pauses left out) of the phase each ADVANCE_PHASE ended: from the
// previous ADVANCE_PHASE, or from the oldest entry for the first phase. None when an
// end is missing its game time or the clock went backwards.
export function phaseDurations(log: LogEntry[]): WeakMap<LogEntry, number> {
  const out = new WeakMap<LogEntry, number>();
  let start: number | undefined = log.at(-1)?.gameSeconds ?? 0;
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i]!;
    if (e.data.action !== "ADVANCE_PHASE") continue;
    const end = e.gameSeconds;
    if (end !== undefined && start !== undefined && end >= start) out.set(e, end - start);
    start = end;
  }
  return out;
}
