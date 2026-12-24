// The galaxy as the table needs it: the string Tabletop Simulator's TI4 mod
// builds a map from, and the tiles to pull from the box. Pure, so a Node script
// can check it.
//
// The format is the mod's own (Steam Workshop 1288687076, parseMapString and
// placeTilesCoroutine in the version of 2026-11-07):
// - The middle tile comes first, in braces. Without them the mod puts Mecatol
//   Rex there itself and every tile after it moves on by one, or, if the string
//   has Mecatol Rex's number in it, leaves the middle empty.
// - Then ring by ring from 12 o'clock, clockwise: the order the app stores.
// - 0 is a home system. The mod moves the players' home markers there, but only
//   when there are as many 0s as players, so an empty space has to be -1.
// - A hyperlane is its number, its side and its turn in sixths, clockwise. The
//   app leaves out a turn of 0, which the mod's saved strings always have.

// A player's home, in seat order (P1 first): its tile as upstream's
// getFactionSystemNumber gives it, and whose it is. That function says 299 for
// every home it doesn't know, so Keleres is told apart by a flag.
export type Home = { number?: string; who: string; keleres?: boolean };
export type Tile = { label: string; number: number; count: number; box: string; who?: string };

type Place = { home: true; seat?: number; id?: string } | { home: false; number: number; side: string; turn: number };

// Upstream's own ids for homes with no number of their own: Discordant Stars'
// (1001 and on), and 299 for one that isn't chosen yet.
const isHome = (n: number) => (n >= 1 && n <= 17) || (n >= 52 && n <= 58) || (n >= 92 && n <= 96) || (n >= 200 && n <= 202) || n === 299 || (n >= 1001 && n <= 1034);
// The box's numbers, and Discordant Stars' printed ones.
const isTile = (n: number) => (n >= 18 && n <= 124) || (n >= 4253 && n <= 4276);

// One place on the map; undefined for an empty space, or a token that's no tile.
function place(token: string): Place | undefined {
  const seat = token.match(/^P([1-8])$/i);
  if (seat) return { home: true, seat: Number(seat[1]) - 1 };
  const m = token.match(/^(\d+)([AB]?)([0-5]?)$/i);
  if (!m) return undefined;
  const number = Number(m[1]), side = m[2]!.toUpperCase();
  if (isHome(number)) return { home: true, id: `${number}${side}` };
  return isTile(number) ? { home: false, number, side, turn: Number(m[3] || 0) } : undefined;
}

// One space between places, as the app reads it: a tile added on a new outer ring has blanks before it, which are places too.
const places = (mapString: string) => mapString.trim().split(" ").map(place);

export function ttsString(mapString: string) {
  const [middle, ...rest] = places(mapString).map((p) => (!p ? "-1" : p.home ? "0" : p.side ? `${p.number}${p.side}${p.turn}` : String(p.number)));
  return [`{${middle}}`, ...rest].join(" ");
}

const BOXES: [number, string][] = [[51, "Base game"], [91, "Prophecy of Kings"], [124, "Thunder's Edge"], [Infinity, "Discordant Stars"]];
// Keleres has no tile of its own: it takes the home of the faction it chose, which is what's printed on it.
const KELERES: Record<string, string> = { "200": "14", "201": "58", "202": "2" };
// The Creuss and Rebellion homes on the map are only gates; their planets are on a second tile.
const SECOND: Record<string, string> = { "17": "51", "94": "118" };

export function tilesToPull(mapString: string, homes: Home[], expansions: string[]) {
  const tiles = new Map<string, Tile>(), beside = new Map<string, Tile>();
  const unnumbered: string[] = [];
  let total = 0;
  const add = (to: Map<string, Tile>, label: string, who?: string) => {
    const had = to.get(label), number = parseInt(label);
    if (had) had.count++;
    else to.set(label, { label, number, count: 1, box: BOXES.find(([last]) => number <= last)![1], ...(who ? { who } : {}) });
  };
  for (const p of places(mapString)) {
    if (!p) continue;
    total++;
    if (!p.home) { add(tiles, `${p.number}${p.side}`); continue; }
    const home = p.seat !== undefined ? homes[p.seat] : homes.find((h) => h.number === p.id);
    const id = home?.number ?? p.id ?? "299";
    const label = KELERES[id] ?? id;
    const who = home?.who;
    if (parseInt(label) > 124) { unnumbered.push(`${who ?? "A player"}: ${id === "299" ? (home?.keleres ? "2, 14 or 58, whichever home they choose" : "home not chosen yet") : "a home with no number on it"}`); continue; }
    add(tiles, label, who);
    if (SECOND[label]) add(beside, SECOND[label]!, who);
  }
  if (expansions.includes("POK")) add(beside, "82");
  const inOrder = (m: Map<string, Tile>) => [...m.values()].sort((a, b) => a.number - b.number || a.label.localeCompare(b.label));
  const list = inOrder(tiles);
  // How many boxes it takes. A hyperlane's two sides are one piece, so its number counts, not its side.
  const copies = Math.max(1, ...list.map((t) => list.reduce((sum, x) => sum + (x.number === t.number ? x.count : 0), 0)));
  return { tiles: list, total, copies, beside: inOrder(beside), unnumbered };
}
