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

// The sides that reached the target, the winner first. Players score one at a
// time in initiative order, and the first to reach the target wins (rules 81.1
// and 98.7), so between two players only `order` counts (initiative or speaker
// order, see endTieBreak), not who ended up with more. Between two alliances the
// most points go first, and a tie goes to the side whose earliest member comes first.
export function rankSides<T extends string>(sides: T[][], points: Record<string, number>, order: readonly string[]): T[][] {
  const at = (id: string) => (order.indexOf(id) < 0 ? Infinity : order.indexOf(id));
  const first = (side: readonly string[]) => Math.min(...side.map(at));
  const more = (a: T[], b: T[]) => (a.length === 1 && b.length === 1 ? 0 : sideTotal(b, points) - sideTotal(a, points));
  return [...sides].sort((a, b) => more(a, b) || first(a) - first(b));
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

// The winner at game over: the first of `sides` that met the end condition
// (reachedGroups), so a side ranked high on points that never met it
// (alliance-separate with a partner below the secondary target) doesn't win. If
// none met it, as when the game was ended by hand early, the first side. `tied`
// are the later sides from the same pool that lost on the tie-break: those on
// the same points, and any other player who also reached the target.
export function pickWinner<T extends string>(sides: T[][], reached: readonly (readonly string[])[], points: Record<string, number>): { winner: T[]; tied: T[][] } {
  const key = (side: readonly string[]) => [...side].sort().join("\u0000");
  const met = new Set(reached.map(key));
  const qualifying = sides.filter((s) => met.has(key(s)));
  const pool = qualifying.length ? qualifying : sides;
  const winner = pool[0];
  if (!winner) return { winner: [], tied: [] };
  const top = sideTotal(winner, points);
  const players = qualifying.length > 0 && winner.length === 1;
  return { winner, tied: pool.slice(1).filter((s) => players || sideTotal(s, points) === top) };
}

// Who wins, for the end banner, the game-over screen and Discord alike. `order`
// is every player in initiative or speaker order (endTieBreak). `reached` are the
// sides that met the end condition, the first in `order` first; with none, the
// winner is the side with the most points. With several, the winner is the one
// that got there first, which the points alone don't say: `said` is what the
// table confirmed when it ended the game (END_GAME's event, from NowEnd.tsx), and
// without it nobody is named (`how` is "open"). "alone": only that side was there
// when the game ended, so nobody was asked.
export type SaidWinner = { winner: string; by: "order" | "table" | "alone" };
export type EndRules<T extends string> = {
  variant?: string;
  points: Record<string, number>;
  partners: Record<string, string | undefined>;
  target: number;
  secondary: number;
  order: readonly T[];
  said?: Partial<SaidWinner>;
};
export type GameResult<T extends string> = { reached: T[][]; winner: T[]; tied: T[][]; how: "order" | "first" | "alone" | "open"; target: number };
export function gameResult<T extends string>({ variant, points, partners, target, secondary, order, said }: EndRules<T>): GameResult<T> {
  const alliance = variant === "alliance-combined" || variant === "alliance-separate";
  const reached = rankSides(reachedGroups(variant, points, partners, target, secondary) as T[][], points, order);
  if (reached.length > 1) {
    const first = reached.find((s) => (s as string[]).includes(said?.winner ?? ""));
    const others = reached.filter((s) => s !== first);
    if (!first) return { reached, winner: [], tied: reached, how: "open", target };
    return said?.by === "order" ? { reached, ...pickWinner([first, ...others], reached, points), how: "order", target } : { reached, winner: first, tied: others, how: said?.by === "alone" ? "alone" : "first", target };
  }
  // Ended early: most points first, ties in `order` (the sort is stable).
  const sides = sidesInOrder(order, partners as Partial<Record<T, T | undefined>>, alliance).sort((a, b) => sideTotal(b, points) - sideTotal(a, points));
  return { reached, ...pickWinner(reached.length ? reached : sides, reached, points), how: "order", target };
}

// Whether `order` settles who wins between several sides at the target: only when
// they all got there in this status phase, where players score one at a time in
// initiative order. If the table played on after someone reached it, or a point
// has its own moment (Imperial, Support for the Throne, a secret of another phase
// entered late, one added by hand), the app can't tell who was first and has to
// ask. So too for alliances, where it takes both partners. `log` is newest first.
const scoredInOrder = (o: Objective) => o.type === "STAGE ONE" || o.type === "STAGE TWO" || (o.type === "SECRET" && (o.phase ?? "STATUS") === "STATUS");
export function settledByOrder({ variant, points, partners, target, secondary }: Omit<EndRules<string>, "order" | "said">, phase: string, log: readonly { data: GameUpdateData }[], objectives: Partial<Record<ObjectiveId, Objective>>): boolean {
  if (phase !== "STATUS" || variant === "alliance-combined" || variant === "alliance-separate") return false;
  // The points each player had when the phase began.
  const before = { ...points };
  const add = (id: string, n: number) => { before[id] = (before[id] ?? 0) + n; };
  // Support for the Throne logs both halves of a move (seam S22): only a card lost in all counts, not one given and taken back.
  const lost = new Map<string, number>();
  for (const { data: d } of log) {
    if (d.action === "ADVANCE_PHASE") break;
    if (d.action === "MANUAL_VP_UPDATE") add(d.event.faction, Math.max(0, -d.event.vps));
    if (d.action !== "SCORE_OBJECTIVE" && d.action !== "UNSCORE_OBJECTIVE") continue;
    const o = objectives[d.event.objective];
    if (d.event.key) {
      const card = `${d.event.faction}/${d.event.key}`, was = lost.get(card) ?? 0, now = was + (d.action === "UNSCORE_OBJECTIVE" ? 1 : -1);
      lost.set(card, now);
      add(d.event.faction, (Math.max(0, now) - Math.max(0, was)) * (o?.points ?? 0));
      continue;
    }
    if (d.action === "UNSCORE_OBJECTIVE") add(d.event.faction, o?.points ?? 0);
    else if (o && scoredInOrder(o)) add(d.event.faction, -o.points);
  }
  return reachedGroups(variant, before, partners, target, secondary).length === 0;
}

// The result in one line, for the game-over screen and Discord.
export function resultLine<T extends string>({ winner, tied, how, target }: GameResult<T>, { variant, points, rule, name }: { variant?: string; points: Record<string, number>; rule: "INITIATIVE" | "SPEAKER"; name: (id: T) => string }): string {
  const total = (side: readonly T[]) => sideTotal(side, points);
  const names = (side: readonly T[]) => side.map(name).join(" and ");
  const withTotals = (sides: T[][]) => sides.map((s) => `${names(s)} (${total(s)})`).join(" and ");
  if (how === "open") return `${withTotals(tied)} ${tied.length === 2 ? "both" : "all"} reached ${target} points`;
  const top = total(winner);
  if (!winner.length || top <= 0) return "No points scored";
  const onTie = `on ${rule === "INITIATIVE" ? "initiative" : "speaker order"}`;
  const won = winner.length === 2 && variant === "alliance-combined" ? `${names(winner)} win with ${top} points together`
    : winner.length === 2 && variant === "alliance-separate" ? `${names(winner)} win with ${winner.map((id) => points[id] ?? 0).join(" and ")} points`
      : `${names(winner)} wins with ${top} points`;
  if (how === "first") return `${won}, the first to reach ${target}, ahead of ${withTotals(tied)}`;
  if (!tied.length || how === "alone") return won;
  if (winner.length === 2) return `${won}, ahead of ${tied.map(names).join(" and of ")} ${onTie}`;
  if (tied.every((s) => total(s) === top)) return `${names(winner)} wins ${onTie}, tied with ${tied.map(names).join(" and ")} on ${top} points`;
  return `${won} ${onTie}, ahead of ${withTotals(tied)}`;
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
