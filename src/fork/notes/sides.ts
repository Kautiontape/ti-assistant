// Puppets of the Blade turns the Firmament into the Obsidian mid-game, and Undo turns it back. It is one player,
// so one seat: its key, PIN, notes and messages stay stored under the name the seat was set up with, and are
// read and written under whichever name is in the game now. Shared by the server and the phone. See docs/ktn/seats-and-notes.md.
const SIDES = ["Firmament", "Obsidian"];
export const otherSide = (f: string): string | undefined => (SIDES.includes(f) ? SIDES.find((s) => s !== f) : undefined);
// One name for both sides, for telling whether two names are one player's.
export const oneName = (f: string) => (f === "Obsidian" ? "Firmament" : f);

// The name a seat is stored under: its own if it was set up as that, else the other side's if that was.
// (Games from before this rule can have both: then each stays as it was.)
export const keptAs = (seats: Record<string, unknown>, f: string): string => {
  const o = otherSide(f);
  return o && !seats[f] && seats[o] ? o : f;
};
// Whichever of the two names is in the game.
export const inGame = (factions: string[], f: string): string => {
  const o = otherSide(f);
  return o && !factions.includes(f) && factions.includes(o) ? o : f;
};
// Every name a seat's things may be stored under: both sides, unless the other is a seat of its own. (Before only
// a set-up seat could be written to, a message could reach the Obsidian while the seat was set up as the Firmament.)
export const namesOf = (seats: Record<string, unknown>, f: string): string[] => {
  const o = otherSide(f);
  return o && !(seats[f] && seats[o]) ? [f, o] : [f];
};
// The name now in the game for a stored one.
export const playedAs = (seats: Record<string, unknown>, factions: string[], kept: string): string =>
  namesOf(seats, kept).length > 1 ? inGame(factions, kept) : kept;
