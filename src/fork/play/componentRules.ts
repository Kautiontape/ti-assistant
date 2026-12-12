// Pure rules for component follow-ups (no React), each matching the upstream
// ComponentActions file it names.
import { getClaimedPlanets } from "../../util/actionLog";
import { ActionLog } from "../../util/types/types";

// Dannel of the Tenth / Blessing of the Yin (DannelOfTheTenth.tsx): any planet
// that isn't a home planet, locked, already the player's or an ocean, in any
// system; none once 3 are taken this turn.
export function dannelPlanets(planets: Partial<Record<PlanetId, Planet>>, factionId: FactionId, currentTurn: ActionLog): Planet[] {
  const claimed = getClaimedPlanets(currentTurn, factionId);
  if (claimed.length >= 3) return [];
  return Object.values(planets).filter((planet): planet is Planet => {
    if (!planet || planet.home || planet.locked || planet.owner === factionId) return false;
    if (planet.attributes.includes("ocean")) return false;
    return !claimed.some((c) => c.planet === planet.id);
  });
}
