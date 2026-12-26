// One rule for the saves that have no guard of their own (most of them: a planet lost, a point by hand, a card
// played, something purged, exhausted or attached). Two phones that tap the same one at the same moment used to
// be saved twice: two points for one, an attachment added and removed again, a log line twice, so that the first
// Undo seemed to do nothing and, for a planet, the second Undo could never work again.
//
// What is compared: with such a save the phone names the saves in its log that say exactly the same (`same`: same
// kind, same player, same thing), and how many saves the game had when it was tapped (`seq`). The guard
// (src/fork/server/guard.ts) refuses only if the game has been saved since AND this turn's log has a save that
// says exactly the same which the phone did not name: someone did this very thing and this phone hadn't shown it.
//
// Why a second tap that is meant still goes through: once the first one shows on the phone, the phone names it.
// A player gaining a second point, a card played twice, a planet lost, claimed and lost again are all saved.
// Any other save, however far behind the phone is, is never refused by this rule. Pages loaded before it and
// upstream's own pages name nothing, and are saved as before.
import { TURN_BOUNDARIES } from "../../util/api/actionLog";
import { eventKey } from "./eventKey";
import { tapOf } from "./repeat";

type Entry = { timestampMillis?: number; data: unknown };

// What names a log entry on the phone and on the server alike: its tap's id, or its time for upstream's.
export const entryKey = (e: Entry) => tapOf(e.data)?.id ?? `t:${e.timestampMillis}`;

// Whether a log entry says what this save says. The server adds fields of its own to some entries (who held the
// planet before), and the tapper isn't part of what was done: only what the phone sends is compared.
export function sameSave(e: Entry, data: unknown): boolean {
  const was = e.data as { action?: string; event?: Record<string, unknown> }, now = data as typeof was;
  if (was.action !== now.action) return false;
  return Object.entries(now.event ?? {}).every(([k, v]) => k === "actor" || v === undefined || eventKey(was.event?.[k]) === eventKey(v));
}

const NAMED = 12; // the newest of them are enough: the guard looks at one turn
export const shownSame = (log: Entry[], data: unknown) => log.filter((e) => sameSave(e, data)).slice(0, NAMED).map(entryKey);

// Several players can hold a copy of one action card, and the event doesn't say who played it: the tap does (who
// it was recorded for, or else whose phone it was). The same card from another player is another play. Only a
// card aimed at nobody: one aimed at a player is recorded from the agenda's rows as the phone's own player, so
// there two phones do mean one play.
const player = (data: unknown) => { const a = tapOf(data); return a?.as ?? a?.seat; };
const anothers = (e: Entry, data: unknown) => {
  const d = data as { action?: string; event?: { target?: string } };
  return d.action === "PLAY_ACTION_CARD" && (d.event?.target ?? "None") === "None" && player(e.data) !== player(data);
};

// The entry of this turn that says the same and that the phone didn't name. Not one of the same tap.
export function unseenSame<T extends Entry>(turn: T[], data: unknown, named: string[]) {
  const tap = tapOf(data)?.id;
  return turn.find((e) => sameSave(e, data) && !named.includes(entryKey(e)) && (!tap || tapOf(e.data)?.id !== tap) && !anothers(e, data));
}

// Take-backs that write nothing but the log: all they do is remove the line of what they take back. From two
// phones the second finds no such line, and used to be logged itself: a line saying it was taken back again,
// which Undo would answer by doing the thing once more. So the phone says when it shows that line (`takesBack`),
// and the guard refuses the save once the line is gone. Looked for where the server looks: the newest entries
// through the first turn boundary. A phone that doesn't show it (the older of two edicts) says nothing, as before.
const TAKES_BACK: Record<string, string> = { UNDO_GENOME: "USE_GENOME", LEAVE_SPLICE: "JOIN_SPLICE", HIDE_EDICT: "CHOOSE_EDICT" };
export function showsTaken(log: Entry[], data: unknown): boolean {
  const d = data as { action: string; event?: unknown }, taken = TAKES_BACK[d.action];
  if (!taken) return false;
  for (const e of log) {
    if (sameSave(e, { action: taken, event: d.event })) return true;
    if (TURN_BOUNDARIES.includes((e.data as { action: string }).action)) return false;
  }
  return false;
}
