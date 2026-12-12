// What the results graphs count: points by objective type and technologies by
// colour, as upstream's VictoryPointsGraph and TechGraph toggle them. Pure, so a
// node check can load it.

export const POINT_TYPES: readonly { type: ObjectiveType; label: string }[] = [
  { type: "STAGE ONE", label: "Stage I" },
  { type: "STAGE TWO", label: "Stage II" },
  { type: "SECRET", label: "Secrets" },
  // Upstream's OTHER: points from other objectives (Custodians, Imperial,
  // Support for the Throne) plus points added by hand, which can be negative.
  { type: "OTHER", label: "Other" },
];

// Upstream's choices; its graph never counts tech type OTHER (Twilight's Fall's
// technologies are all OTHER, so the fork offers it only when a game has some).
export const TECH_TYPES: readonly { type: TechType; label: string }[] = [
  { type: "GREEN", label: "Biotic" },
  { type: "BLUE", label: "Propulsion" },
  { type: "YELLOW", label: "Cybernetic" },
  { type: "RED", label: "Warfare" },
  { type: "UPGRADE", label: "Unit upgrades" },
];

const KEYS = {
  points: new Set<string>(["STAGE ONE", "STAGE TWO", "SECRET", "OTHER"]),
  techs: new Set<string>(["GREEN", "BLUE", "YELLOW", "RED", "UPGRADE", "OTHER"]),
};

// Upstream's rule: add up the counts whose type is chosen.
export function sumByTypes(by: Partial<Record<string, number>> | undefined, types: ReadonlySet<string>, what: "points" | "techs"): number {
  let total = 0;
  for (const [type, n] of Object.entries(by ?? {})) {
    if (KEYS[what].has(type) && types.has(type)) total += n ?? 0;
  }
  return total;
}
