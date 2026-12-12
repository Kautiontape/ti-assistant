// Small game rules as pure functions, so they can be checked without React.

// Who wins a points tie at the end of the game. Upstream's SummaryColumn.tsx
// (app/[locale]/game/[gameId]/main/summary-column) breaks it with initiative
// order when the game ended in the action or status phase, and with speaker
// order otherwise (in the agenda phase strategy cards are back, so there is no
// initiative to go by).
export function endTieBreak(phase: string): "INITIATIVE" | "SPEAKER" {
  return phase === "ACTION" || phase === "STATUS" ? "INITIATIVE" : "SPEAKER";
}

// Who has reached the target, as sides: one player in a normal game, a pair of
// partners in an alliance game. Upstream's header (src/components/Header) ends
// the game on the same condition:
// - normal: a player with the target or more;
// - alliance-combined: partners whose points add up to the target;
// - alliance-separate: one partner at the target and the other at the
//   secondary target ("secondary-victory-points") or more.
// A player with no partner in an alliance game never reaches it, as upstream.
// Each pair appears once, the partner with more points first.
export function reachedGroups(
  variant: string | undefined,
  points: Record<string, number>,
  partners: Record<string, string | undefined>,
  target: number,
  secondary: number,
): string[][] {
  const pts = (id: string) => points[id] ?? 0;
  const ids = Object.keys(points);
  if (variant !== "alliance-combined" && variant !== "alliance-separate") {
    return ids.filter((id) => pts(id) >= target).map((id) => [id]);
  }
  const seen = new Set<string>();
  const groups: string[][] = [];
  for (const a of ids) {
    const b = partners[a];
    if (!b || !(b in points) || seen.has(a) || seen.has(b)) continue;
    seen.add(a);
    seen.add(b);
    const ok = variant === "alliance-combined"
      ? pts(a) + pts(b) >= target
      : (pts(a) >= target && pts(b) >= secondary) || (pts(b) >= target && pts(a) >= secondary);
    if (ok) groups.push(pts(b) > pts(a) ? [b, a] : [a, b]);
  }
  return groups;
}

// A side's points: one player's, or both partners' together.
export function sideTotal(side: readonly string[], points: Record<string, number>): number {
  return side.reduce((n, id) => n + (points[id] ?? 0), 0);
}

// Sides with the most points first; a tie goes to the side whose earliest
// member comes first in `order` (initiative or speaker order, see endTieBreak).
export function rankSides<T extends string>(sides: T[][], points: Record<string, number>, order: readonly string[]): T[][] {
  const at = (id: string) => (order.indexOf(id) < 0 ? Infinity : order.indexOf(id));
  const first = (side: readonly string[]) => Math.min(...side.map(at));
  return [...sides].sort((a, b) => sideTotal(b, points) - sideTotal(a, points) || first(a) - first(b));
}

// The final standings as sides, from upstream's points order (players sorted by
// their alliance's points in alliance games, ties by initiative or speaker
// order): each player in turn, with their partner in an alliance game. The first
// side is the winner.
export function sidesInOrder<T extends string>(order: readonly T[], partners: Partial<Record<T, T | undefined>>, alliance: boolean): T[][] {
  const seen = new Set<T>();
  const sides: T[][] = [];
  for (const id of order) {
    if (seen.has(id)) continue;
    seen.add(id);
    const partner = alliance ? partners[id] : undefined;
    if (partner && order.includes(partner) && !seen.has(partner)) {
      seen.add(partner);
      sides.push([id, partner]);
    } else sides.push([id]);
  }
  return sides;
}

// The winner at game over: the first side in the final standings (sidesInOrder)
// that met the end condition (reachedGroups), so a side ranked high on points
// that never met it (alliance-separate with a partner below the secondary
// target) doesn't win. If none met it, as when the game was ended by hand
// early, the first side. `tied` are the later sides from the same pool on the
// same points, which lost on the tie-break.
export function pickWinner<T extends string>(sides: T[][], reached: readonly (readonly string[])[], points: Record<string, number>): { winner: T[]; tied: T[][] } {
  const key = (side: readonly string[]) => [...side].sort().join("\u0000");
  const met = new Set(reached.map(key));
  const qualifying = sides.filter((s) => met.has(key(s)));
  const pool = qualifying.length ? qualifying : sides;
  const winner = pool[0];
  if (!winner) return { winner: [], tied: [] };
  const top = sideTotal(winner, points);
  return { winner, tied: pool.slice(1).filter((s) => sideTotal(s, points) === top) };
}

// The score race in an alliance game (play-test row 75): partners as one team,
// with how far the team is from the end condition in plain words, on the same
// rule as reachedGroups:
// - alliance-combined: "Sol + Hacan 15 of 22", the partners' points added;
// - alliance-separate: the partner with more points against the target and the
//   other against the secondary target, each said met or not.
// Teams come in `order` (players by points): each player with their partner.
// A player with no partner gets a team of one that can't reach it, as upstream.
// Returns undefined outside an alliance game.
export type RaceTeam = { members: string[]; total: number; reached: boolean; progress: string };
export function allianceTeams(
  variant: string | undefined,
  order: readonly string[],
  points: Record<string, number>,
  partners: Record<string, string | undefined>,
  target: number,
  secondary: number,
  name: (id: string) => string,
): RaceTeam[] | undefined {
  if (variant !== "alliance-combined" && variant !== "alliance-separate") return undefined;
  const pts = (id: string) => points[id] ?? 0;
  const reached = new Set(reachedGroups(variant, points, partners, target, secondary).map((g) => [...g].sort().join("\u0000")));
  return sidesInOrder(order, partners, true).map((side) => {
    const members = (side.length === 2 && pts(side[1]!) > pts(side[0]!) ? [side[1], side[0]] : [...side]) as string[];
    const total = sideTotal(members, points);
    const ok = members.length === 2 && reached.has([...members].sort().join("\u0000"));
    if (members.length < 2) {
      return { members, total, reached: false, progress: `${name(members[0]!)} has no partner, so can't win under the alliance rule` };
    }
    const [a, b] = members as [string, string];
    if (variant === "alliance-combined") {
      return { members, total, reached: ok, progress: `${name(a)} + ${name(b)} ${total} of ${target}${ok ? ", reached" : ""}` };
    }
    const part = (id: string, need: number) => `${name(id)} ${pts(id)} of ${need}${pts(id) >= need ? " (met)" : ` (${need - pts(id)} to go)`}`;
    return { members, total, reached: ok, progress: `${name(a)} + ${name(b)}: ${part(a, target)}, ${part(b, secondary)}${ok ? ", reached" : ""}` };
  });
}
