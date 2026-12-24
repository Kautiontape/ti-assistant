"use client";
// Adding a system to the map: Star Chart, Azdel's Key and Age of Exploration
// (upstream's ComponentActions/AddSystemToMap.tsx). Upstream drags a tile onto
// its map builder, which needs a mouse; here the player picks the tile, then an
// open spot named by its neighbours, sees the map with it, and confirms. The
// write is upstream's SWAP_MAP_TILES, so its Undo and map work unchanged.
import { use, useState } from "react";
import GameMap from "../../components/Map/GameMap";
import { Hex } from "../../components/MapBuilder/hexGrid";
import { DatabaseFnsContext } from "../../context/contexts";
import { useCurrentTurn, useOptions, usePlanets } from "../../context/dataHooks";
import { getLogEntries } from "../../util/actionLog";
import { Events } from "../../util/api/events";
import { getFactionSystemNumber, getWormholeNexusSystemNumber, isFactionHomeSystem } from "../../util/map";
import { getMapString } from "../../util/options";
import { ActionLog, Optional } from "../../util/types/types";
import styles from "./play.module.scss";
import type { Ctx } from "./ui";
import { swapTakeBack } from "./componentRules";
import { Button, Choices, kit, RowAction, RowLink, Rows, Sheet as KitSheet } from "../ui/kit";

export const MAP_TILE_COMPONENTS = new Set(["Star Chart", "Azdel's Key", "Age of Exploration"]);

type Spot = { index: number; next: string[] };

function useTiles(ctx: Ctx, component: string) {
  const options = useOptions();
  const db = use(DatabaseFnsContext);
  const baseSystems: Partial<Record<string, { type?: string; planets?: string[] }>> = db.getBaseValue("systems") ?? {};
  const basePlanets: Partial<Record<string, { name: string }>> = db.getBaseValue("planets") ?? {};
  const ordered = Object.values(ctx.factions).filter((f): f is Faction => !!f).sort((a, b) => a.mapPosition - b.mapPosition);
  const mapString = getMapString(options, ordered.length);
  if (!mapString) return undefined;
  // Seats (P1…P8) become their home systems, so they count as neighbours.
  const tiles = mapString.split(" ").map((t) => {
    if (!t.startsWith("P")) return t;
    const f = ordered[parseInt(t.slice(-1)) - 1];
    return f ? getFactionSystemNumber(f) : t;
  });
  const numRings = Math.ceil((3 + Math.sqrt(9 - 12 * (1 - tiles.length))) / 6) + 1;
  const spiral = new Hex(0, 0, 0).spiral(numRings);
  const at = (h: Hex) => { const i = spiral.findIndex((x) => x.equals(h)); return i < 0 ? undefined : tiles[i]; };
  // Age of Exploration needs two neighbours that aren't home systems; the others two of any kind.
  const nonHome = component === "Age of Exploration";
  const spots: Spot[] = [];
  spiral.forEach((hex, index) => {
    const tile = tiles[index] ?? "-1";
    if (tile !== "-1") return;
    const next = Hex.directions().map((d) => at(hex.neighbor(d))).filter((t): t is string => !!t && t !== "-1" && t !== "0")
      .filter((t) => baseSystems[t] && baseSystems[t]!.type !== "HYPERLANE" && !(nonHome && isFactionHomeSystem(t)));
    if (next.length >= 2) spots.push({ index, next });
  });
  const unused: string[] = [];
  const range = (a: number, b: number) => { for (let i = a; i < b; i++) unused.push(String(i)); };
  range(19, 51);
  if (options.expansions.includes("POK")) range(59, 81);
  if (options.expansions.includes("THUNDERS EDGE")) range(97, 118);
  if (options.expansions.includes("DISCORDANT STARS")) range(4253, 4270);
  const onMap = new Set(mapString.split(" "));
  const planetsOf = (t: string) => (baseSystems[t]?.planets ?? []).map((p) => basePlanets[p]?.name ?? p);
  const name = (t: string) => { const p = planetsOf(t); return p.length ? `${t} (${p.join(", ")})` : `${t} (no planets)`; };
  return { mapString, tiles, baseSystems, ordered, spots, unused: unused.filter((t) => !onMap.has(t) && baseSystems[t]), name };
}

function placed(currentTurn: ActionLog) {
  return getLogEntries<SwapMapTilesData>(currentTurn, "SWAP_MAP_TILES").map((e) => e.data.event)[0];
}

export function MapTileFollowUp({ played, active, ctx }: { played: string; active: FactionId; ctx: Ctx }) {
  const currentTurn = useCurrentTurn();
  const t = useTiles(ctx, played);
  const done = placed(currentTurn);
  if (RIFTWALKER.has(played)) return <RiftwalkerFollowUp played={played} active={active} ctx={ctx} />;
  if (!t) return <p className={kit.sub}>This game has no map string, so there's no map to add a system to.</p>;
  if (done) {
    const tile = done.newItem.systemNumber;
    return (
      <Rows label="Map">
        <RowAction verb="Take back" disabled={ctx.w.pending} title={`Added system ${t.name(tile)}`} detail="The Map tab shows it"
          onClick={() => ctx.w.write([Events.SwapMapTilesEvent({ systemNumber: tile, index: done.oldItem.index }, { systemNumber: "-1", index: -1 })],
            `${ctx.short(active)} took back adding system ${tile}`, active)} />
      </Rows>
    );
  }
  return <Rows label="Map"><RowLink onClick={() => ctx.open({ kind: "mapTile", component: played, faction: active })} title="Add a system to the map" detail={`${t.spots.length} open spots next to at least 2 systems`} /></Rows>;
}

export function MapTileSheet(p: { component: string; faction: FactionId; close: () => void; ctx: Ctx }) {
  const done = placed(useCurrentTurn());
  // Once a component's map change is saved, from whichever phone, a second one would replace its log entry and
  // leave neither to take back. While this phone's own save is under way the sheet stays as it is.
  if (done && !p.ctx.w.pending) {
    const swap = RIFTWALKER.has(p.component);
    return (
      <KitSheet title={`${p.component}: ${swap ? "swap two systems" : "add a system"}`} close={p.close}>
        <p className={kit.sub}>Already recorded: {swap ? `systems ${done.oldItem.systemNumber} and ${done.newItem.systemNumber} were swapped` : `system ${done.newItem.systemNumber} was added`}. To change it, take it back on Now first.</p>
        <Button block onClick={p.close}>Close</Button>
      </KitSheet>
    );
  }
  return RIFTWALKER.has(p.component) ? <RiftwalkerSheet {...p} /> : <AddTileSheet {...p} />;
}

function AddTileSheet({ component, faction, close, ctx }: { component: string; faction: FactionId; close: () => void; ctx: Ctx }) {
  const { w, short } = ctx;
  const options = useOptions();
  const planets = usePlanets();
  const t = useTiles(ctx, component);
  const [tile, setTile] = useState<Optional<string>>();
  const [spot, setSpot] = useState<Optional<string>>();
  const [q, setQ] = useState("");
  if (!t) return null;
  const s = t.spots.find((x) => String(x.index) === spot);
  const shown = t.unused.filter((x) => !q || t.name(x).toLowerCase().includes(q.toLowerCase()));
  // The map as it would be, for the preview.
  const preview = tile && s ? (() => { const a = t.mapString.split(" "); while (a.length <= s.index) a.push("-1"); a[s.index] = tile; return a.join(" "); })() : undefined;
  return (
    <KitSheet title={`${component}: add a system`} close={close}>
      {!tile ? (
        <>
          <input className={kit.search} type="search" placeholder="Find a tile or planet" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a tile or planet" />
          <Choices label="Which system tile?" list value={tile} onChange={setTile}
            options={shown.slice(0, 60).map((x) => ({ value: x, label: t.name(x) }))} />
        </>
      ) : (
        <div className={kit.section}>
          <p className={kit.label}>System tile</p>
          <div className={kit.line} style={{ justifyContent: "space-between" }}>
            <b>{t.name(tile)}</b>
            <Button size="small" onClick={() => { setTile(undefined); setSpot(undefined); }}>Change</Button>
          </div>
        </div>
      )}
      {tile ? (
        <Choices label="Where?" list value={spot} onChange={setSpot}
          options={t.spots.map((x) => ({ value: String(x.index), label: `Next to ${x.next.map(t.name).join(", ")}` }))} />
      ) : null}
      {preview ? (
        <>
          {/* overflow: visible keeps the board square in the sheet's grid (a scroll box may shrink to 0); paint containment still clips the tiles. */}
          <div className={styles.board} style={{ overflow: "visible", contain: "paint" }}>
            <div className={styles.boardInner}>
              <GameMap mapString={preview} mapStyle={options["map-style"] ?? "standard"} factions={t.ordered} hideLegend hideFracture planets={planets}
                expansions={options.expansions} wormholeNexus={getWormholeNexusSystemNumber(options, planets, ctx.factions)} />
            </div>
          </div>
          <p className={kit.confirm}>Add system {t.name(tile!)} next to {s!.next.join(" and ")}?</p>
          <Button kind="primary" block disabled={w.pending} onClick={async () => {
            if (await w.write([Events.SwapMapTilesEvent({ systemNumber: "-1", index: s!.index }, { systemNumber: tile!, index: -1 })],
              `${short(faction)} added system ${tile} to the map (${component})`, faction)) close();
          }}>Add system {tile}</Button>
        </>
      ) : null}
    </KitSheet>
  );
}

// ---------- Riftwalker Meian / Changing the Ways: swap two systems ----------
// Upstream's RiftwalkerMeian.tsx drags one tile onto another in its map builder
// (hyperlanes stay put) and sends SWAP_MAP_TILES; a second swap in the same turn
// replaces the first in the log, so sending what the two positions now hold takes
// it back. Once Mallice is purged its slot holds 81 (the supernova Muaat's hero
// leaves), and upstream lets that slot (index -2) be swapped too.
const RIFTWALKER = new Set(["Riftwalker Meian", "Changing the Ways"]);

function useSwappable(ctx: Ctx, component: string) {
  const t = useTiles(ctx, component);
  const options = useOptions();
  const planets = usePlanets();
  if (!t) return undefined;
  const nexus = getWormholeNexusSystemNumber(options, planets, ctx.factions);
  const home = (tile: string) => { const f = t.ordered.find((x) => getFactionSystemNumber(x) === tile); return f ? `${ctx.short(f.id)}'s home system (${tile})` : undefined; };
  const label = (tile: string, index?: number) => {
    const l = tile === "81" ? "81 (supernova)" : (isFactionHomeSystem(tile) ? home(tile) : undefined) ?? t.name(tile);
    return index === -2 ? `Wormhole nexus (Mallice's slot): ${l}` : l;
  };
  const slot = nexus === "PURGED" || nexus === "81" ? [{ tile: "81", index: -2 }] : [];
  const list = slot.concat(t.tiles.map((tile, index) => ({ tile, index })).filter(({ tile }) => tile && tile !== "-1" && tile !== "0" && t.baseSystems[tile] && t.baseSystems[tile]!.type !== "HYPERLANE"));
  return { ...t, label, list, nexus };
}

function RiftwalkerFollowUp({ played, active, ctx }: { played: string; active: FactionId; ctx: Ctx }) {
  const currentTurn = useCurrentTurn();
  const t = useSwappable(ctx, played);
  const done = placed(currentTurn);
  if (!t) return <p className={kit.sub}>This game has no map string, so there's no map to change.</p>;
  if (done) {
    return (
      <Rows label="Map">
        <RowAction verb="Take back" disabled={ctx.w.pending} title={`Swapped ${t.label(done.oldItem.systemNumber, done.oldItem.index)} and ${t.label(done.newItem.systemNumber, done.newItem.index)}`} detail="The Map tab shows it"
          onClick={() => ctx.w.write([Events.SwapMapTilesEvent(...swapTakeBack(done))], `${ctx.short(active)} took back swapping systems`, active)} />
      </Rows>
    );
  }
  return <Rows label="Map"><RowLink onClick={() => ctx.open({ kind: "mapTile", component: played, faction: active })} title="Swap two systems" detail="Not hyperlanes" /></Rows>;
}

function RiftwalkerSheet({ component, faction, close, ctx }: { component: string; faction: FactionId; close: () => void; ctx: Ctx }) {
  const { w, short } = ctx;
  const options = useOptions();
  const planets = usePlanets();
  const t = useSwappable(ctx, component);
  const [a, setA] = useState<Optional<string>>();
  const [b, setB] = useState<Optional<string>>();
  const [q, setQ] = useState("");
  if (!t) return null;
  const pick = (i: Optional<string>) => t.list.find((x) => String(x.index) === i);
  const first = pick(a), second = pick(b);
  const shown = t.list.filter((x) => String(x.index) !== a && (!q || t.label(x.tile, x.index).toLowerCase().includes(q.toLowerCase())));
  // The map as it would be, for the preview; the Mallice slot (-2) is the board's wormhole nexus corner.
  const preview = first && second ? (() => { const arr = t.tiles.slice(); if (first.index !== -2) arr[first.index] = second.tile; if (second.index !== -2) arr[second.index] = first.tile; return arr.join(" "); })() : undefined;
  const nexus = first?.index === -2 ? second?.tile : second?.index === -2 ? first?.tile : t.nexus;
  return (
    <KitSheet title={`${component}: swap two systems`} close={close}>
      <input className={kit.search} type="search" placeholder="Find a tile or planet" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a tile or planet" />
      <Choices label={first ? "Swap it with" : "Which system first?"} list value={first ? b : a} onChange={(v) => (first ? setB(v) : setA(v))}
        options={shown.slice(0, 60).map((x) => ({ value: String(x.index), label: t.label(x.tile, x.index) }))} />
      {first ? (
        <div className={kit.section}>
          <div className={kit.line} style={{ justifyContent: "space-between" }}>
            <b>{t.label(first.tile, first.index)}</b>
            <Button size="small" onClick={() => { setA(undefined); setB(undefined); }}>Change</Button>
          </div>
        </div>
      ) : null}
      {preview ? (
        <>
          <div className={styles.board} style={{ overflow: "visible", contain: "paint" }}>
            <div className={styles.boardInner}>
              <GameMap mapString={preview} mapStyle={options["map-style"] ?? "standard"} factions={t.ordered} hideLegend hideFracture planets={planets}
                expansions={options.expansions} wormholeNexus={nexus} />
            </div>
          </div>
          <p className={kit.confirm}>Swap {t.label(first!.tile, first!.index)} and {t.label(second!.tile, second!.index)}?</p>
          <Button kind="primary" block disabled={w.pending} onClick={async () => {
            if (await w.write([Events.SwapMapTilesEvent({ systemNumber: first!.tile, index: first!.index }, { systemNumber: second!.tile, index: second!.index })],
              `${short(faction)} swapped systems ${first!.tile} and ${second!.tile} (${component})`, faction)) close();
          }}>Swap the systems</Button>
        </>
      ) : null}
    </KitSheet>
  );
}
