// The pick a panel was opened for: whose it is, and how many picks (Milty) or log entries (Twilight's Fall) there were.
// If that pick is made on another phone while the panel is open, the panel stays theirs and can't pick for whoever is next.
import { Optional } from "../../util/types/types";

export interface Turn { player: number; seen: number }

// A panel takes on the pick being made now if it has none, or if an undo brought its own player's turn back.
export const startsTurn = (t: Optional<Turn>, seen: number, acting: number) => t === undefined || (t.player === acting && seen < t.seen);

export const turnGone = (t: Optional<Turn>, seen: number, acting: Optional<number>) =>
  t !== undefined && (acting === undefined ? t.seen !== seen : acting !== t.player || seen > t.seen);

export const goneLine = (t: Turn, seen: number, me: Optional<number>, nameOf: (p: Optional<number>) => string) =>
  seen > t.seen ? (t.player === me ? "Your pick has already been made." : `${nameOf(t.player)} has already picked.`) : `It isn't ${nameOf(t.player)}'s turn any more.`;
