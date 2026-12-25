// The Custodians token is given once a game, to the first player to take Mecatol Rex (seam S21). Upstream gives its
// point to whoever takes the planet from nobody, so after it was taken off a player by hand the next one to take it
// got the point, off the player who had earned it.
//
// A claim from nobody that finds the token gone says so in its entry (`custodians: false`): its Undo then leaves the
// point where it is, and the Log doesn't say that the player got it. Every other claim is stored as before.
export function tokenGone(gameData: StoredGameData, event: ClaimPlanetEvent): boolean {
  if (event.planet !== "Mecatol Rex" || event.prevOwner || !gameData.objectives?.["Custodians Token"]?.scorers?.length) return false;
  event.custodians = false;
  return true;
}
