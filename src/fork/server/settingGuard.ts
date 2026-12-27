// Seam S17: whether a name, a colour or an option (upstream's updateFaction and changeOption, which
// don't go through dataUpdate and its guard.ts) may be saved on the game its transaction read.
// Returns the refusal, for the phone, or undefined.
import { NextResponse } from "next/server";
import { restoreRefusal } from "./savesModel";

export function settingRefused(game: { state?: object; factions?: object }, factionId?: string) {
  // While the game is being put back the change would be gone again a moment later.
  // A faction that isn't in the game (the Firmament once it is the Obsidian) would become a player
  // with nothing but a name, and no phase could start any more.
  const why = restoreRefusal(game, {})
    ?? (factionId !== undefined && !Object.hasOwn(game.factions ?? {}, factionId) ? `${factionId} isn't in this game any more` : undefined);
  return why === undefined ? undefined : NextResponse.json({ message: why }, { status: 409 });
}
