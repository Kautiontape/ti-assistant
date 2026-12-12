// Pure rules for component follow-ups (no React), each matching the upstream
// ComponentActions file it names.
import { getClaimedPlanets } from "../../util/actionLog";
import { hasTech } from "../../util/api/techs";
import { applyAllPlanetAttachments } from "../../util/planets";
import { ActionLog, Optional } from "../../util/types/types";

// Secrets Dannel of the Tenth / Blessing of the Yin can't score (DannelOfTheTenth.tsx):
// upstream's list, in its order.
export const DANNEL_EXCLUDED: string[] = [
  "Betray a Friend",
  "Become a Martyr",
  "Prove Endurance",
  "Darken the Skies",
  "Demonstrate Your Power",
  "Destroy Their Greatest Ship",
  "Fight With Precision",
  "Make an Example of Their World",
  "Turn Their Fleets to Dust",
  "Unveil Flagship",
];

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

// Visionaria Select (TechResearchSection's duplicateToFaction): Deepwrought
// gains the technology too, but only when it's in the game and lacks it.
export function visionariaCopies(factions: Partial<Record<FactionId, Faction>>, tech: Optional<Tech>): FactionId[] | undefined {
  const deepwrought = factions["Deepwrought Scholarate"];
  return deepwrought && !hasTech(deepwrought, tech) ? [deepwrought.id] : undefined;
}

// Stellar Converter / Conventions of War Abandoned (PurgePlanet.tsx): any planet
// but an ocean or space station, judged with its attachments (a Nano-Forged
// planet is legendary); Stellar Converter also spares home planets, legendary
// planets and Mecatol Rex. Planets already purged aren't offered.
export function purgeTargets(planets: Partial<Record<PlanetId, Planet>>, attachments: Partial<Record<AttachmentId, Attachment>>, played: string): Planet[] {
  const list = applyAllPlanetAttachments(Object.values(planets).filter((p): p is Planet => !!p), attachments);
  return list.filter((p) => {
    if (p.attributes.includes("ocean") || p.attributes.includes("space-station") || p.state === "PURGED") return false;
    return played !== "Stellar Converter" || (!p.home && !p.attributes.includes("legendary") && p.id !== "Mecatol Rex");
  });
}

// Book of Latvinia (GainRelic.tsx's TechResearchSection, numTechs 2, only techs
// without prerequisites): the ones researched this turn, and while fewer than 2,
// the researchable ones without prerequisites, by name. Nekro Virus researches
// nothing and gains 3 command tokens per tech instead (gain is false there).
export function latviniaTechs(researchable: Tech[], researchedThisTurn: Optional<Tech>[], factionId: FactionId): { researched: Tech[]; offered: Tech[]; tokens: number } {
  if (factionId === "Nekro Virus") return { researched: [], offered: [], tokens: 6 };
  const researched = researchedThisTurn.filter((t): t is Tech => !!t && t.prereqs.length === 0);
  if (researched.length >= 2) return { researched, offered: [], tokens: 0 };
  const offered = researchable.filter((t) => t.prereqs.length === 0).sort((a, b) => a.name.localeCompare(b.name));
  return { researched, offered, tokens: 0 };
}

// Plagiarize (Plagiarize.tsx): a technology another player has that isn't a
// faction technology, the player lacks and hasn't researched this turn; out of
// the researchable ones (TechResearchSection's list, gained without
// prerequisites), by name.
export function plagiarizeTechs(researchable: Tech[], factions: Partial<Record<FactionId, Faction>>, techs: Partial<Record<TechId, Tech>>, factionId: FactionId, researchedThisTurn: TechId[]): Tech[] {
  const faction = factions[factionId];
  if (!faction) return [];
  const possible = new Set<TechId>();
  for (const other of Object.values(factions)) {
    for (const id of Object.keys(other?.techs ?? {}) as TechId[]) {
      const tech = techs[id];
      if (!tech || tech.faction) continue;
      if (hasTech(other, tech) && !hasTech(faction, tech) && !researchedThisTurn.includes(id)) possible.add(id);
    }
  }
  return researchable.filter((t) => possible.has(t.id)).sort((a, b) => a.name.localeCompare(b.name));
}

// UNIT.DSGN.FLAYESH (ComponentAction.tsx): any researchable technology but a
// faction technology or unit upgrade, gained without prerequisites, by name.
export function flayeshTechs(researchable: Tech[]): Tech[] {
  return researchable.filter((t) => !t.faction && t.type !== "UPGRADE").sort((a, b) => a.name.localeCompare(b.name));
}

// The picking player's breakthrough is offered once unlocked (ComponentSelect's
// "others" filter); the component itself is built from base data and has no state.
export function breakthroughUsable(faction: Optional<Faction>): boolean {
  const state = faction?.breakthrough?.state;
  return !!state && state !== "locked";
}

// Why a component is faded in the picker (ComponentSelect): a technology by the
// player's copy, a leader by the game's leader, the breakthrough by the
// player's breakthrough, anything else by its own state.
export function componentFaded(c: Component, faction: Faction, leaders: Partial<Record<LeaderId, Leader>>): Optional<"exhausted" | "used"> {
  const state = c.type === "TECH" ? faction.techs?.[c.id as TechId]?.state
    : c.type === "LEADER" ? leaders[c.id as LeaderId]?.state
    : c.type === "BREAKTHROUGH" ? faction.breakthrough?.state
    : c.state;
  if (state === "exhausted") return "exhausted";
  if (state === "used") return "used";
  return undefined;
}

// Taking back a Riftwalker Meian / Changing the Ways swap (RiftwalkerMeian.tsx
// sends SWAP_MAP_TILES; a second one this turn replaces the first in the log).
// The handler swaps the map tiles at the two indexes but, for the Mallice slot
// (index -2), uses the event's system number, so the take back names what each
// position holds now: the old position has the new system, and vice versa.
export function swapTakeBack(done: SwapMapTilesEvent): [SwapMapTilesEvent["oldItem"], SwapMapTilesEvent["newItem"]] {
  return [
    { systemNumber: done.newItem.systemNumber, index: done.oldItem.index },
    { systemNumber: done.oldItem.systemNumber, index: done.newItem.index },
  ];
}
