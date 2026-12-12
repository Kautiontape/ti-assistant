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
