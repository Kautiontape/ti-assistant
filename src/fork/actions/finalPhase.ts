// The phase "Back to the game" returns to when the game doesn't say (seam S13, endGame.ts): two phones
// ending the game together used to store "END" there, which no button could get out of. The strategy cards
// tell: held and at least one played, or someone passed, is the action phase; held is the status phase;
// handed back is the agenda (or Twilight's Fall's edict) phase.
export function reopenedPhase(gameData: StoredGameData): Phase {
  const { finalPhase } = gameData.state;
  if (finalPhase && finalPhase !== "END") return finalPhase;
  const held = Object.values(gameData.strategycards ?? {}).filter((c) => c?.faction);
  if (!held.length) return gameData.options.expansions.includes("TWILIGHTS FALL") ? "EDICT" : "AGENDA";
  return held.some((c) => c?.used) || Object.values(gameData.factions).some((f) => f?.passed) ? "ACTION" : "STATUS";
}
