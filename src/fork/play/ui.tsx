"use client";
// Pieces shared by the /play screens: types, banners and clocks. The controls
// themselves are the fork's kit (src/fork/ui/kit.tsx).
import { useEffect, useMemo, useState } from "react";
import { useObjectives } from "../../context/objectiveDataHooks";
import { pointsBySource } from "./logic";
import { ActionLog, Optional } from "../../util/types/types";
import { Button, kit, Sheet as KitSheet } from "../ui/kit";
import type { StepRef } from "../actions/steps";
import type { useWrite } from "./useWrite";
import type { AgendaCardKind } from "./AgendaCards";
import type { StatusAbility } from "./StatusAbilities";
import type { StrategySwap } from "./StrategyAbilities";
import type { LogPlace } from "./logText";

export { Chip, cx, pcolor, Swatch } from "../ui/kit";
// Older name for the kit's Sheet.
export const SheetFrame = KitSheet;

export const PHASES: Record<string, string> = { SETUP: "Setup", STRATEGY: "Strategy", ACTION: "Action", STATUS: "Status", AGENDA: "Agenda", EDICT: "Edict", END: "Game over" };

export type Sheet =
  | { kind: "seat" }
  | { kind: "unlock" }
  | { kind: "notes" }
  | { kind: "messages" }
  | { kind: "setupChoice"; faction: FactionId }
  | { kind: "rapid"; faction: FactionId }
  | { kind: "starting"; faction: FactionId }
  // faction, rider: from the action card sheet, who played which rider (the sheet starts there).
  | { kind: "agendaCard"; card: AgendaCardKind; faction?: FactionId; rider?: string }
  | { kind: "statusAbility"; ability: StatusAbility }
  | { kind: "gift" }
  | { kind: "law"; agenda: AgendaId }
  | { kind: "playerEdit"; faction: FactionId }
  | { kind: "techTree"; faction: FactionId }
  | { kind: "frontier"; faction: FactionId }
  | { kind: "skip"; faction: FactionId }
  | { kind: "results" }
  | { kind: "replay" }
  | { kind: "objectives" }
  | { kind: "gameSettings" }
  | { kind: "photo"; id: string }
  | { kind: "puppets"; faction: FactionId }
  | ({ kind: "strategySwap" } & StrategySwap)
  // peace: Xxcha's Peace Accords after Diplomacy (no Mecatol Rex, as upstream's Diplomacy.tsx).
  | { kind: "claim"; faction: FactionId; peace?: boolean; free?: boolean }
  | { kind: "pass"; faction: FactionId }
  | { kind: "singularity" }
  | { kind: "mapTile"; component: string; faction: FactionId }
  | { kind: "baal" }
  | { kind: "player"; faction: FactionId }
  | { kind: "card"; card: StrategyCardId; pickFor?: FactionId }
  // tactical: a tactical action's secrets, without Become a Martyr and Prove Endurance (upstream's ActionPhase.tsx).
  // exclude: objective ids the sheet leaves out (Dannel's combat secrets, componentRules.ts).
  // step: the card that opened the sheet gives one choice (steps.ts).
  | { kind: "score"; faction: FactionId; which: "public" | "secret"; anyPhase?: boolean; phase?: string; tactical?: boolean; exclude?: string[]; step?: StepRef }
  | { kind: "points" }
  | { kind: "expedition"; faction: FactionId }
  | { kind: "research"; faction: FactionId; follow?: boolean; step?: StepRef }
  | { kind: "component"; faction: FactionId }
  // planet: the relic comes from first taking that planet (upstream ties it with GainRelicEvent's planet).
  | { kind: "relic"; faction: FactionId; planet?: PlanetId; fix?: boolean }
  | { kind: "actionCard"; faction?: FactionId }
  | { kind: "combat"; attacker: FactionId }
  | { kind: "endCombat"; before?: string }
  | { kind: "give"; giver: FactionId }
  | { kind: "reveal"; as?: FactionId }
  | { kind: "agenda"; as?: FactionId }
  | { kind: "vote"; faction: FactionId }
  | { kind: "resolve"; as?: FactionId }
  | { kind: "system"; system: string };

export type Ctx = {
  factions: Partial<Record<FactionId, Faction>>;
  short: (id: Optional<string>) => string;
  isFaction: (id: string) => boolean;
  subject: (e: ActionLogEntry<GameUpdateData>) => Optional<FactionId>;
  // The Imperial picks that scored a point (logText.ts's imperialPoints), once per log change.
  imperial: WeakSet<ActionLogEntry<GameUpdateData>>;
  // Each entry's phase, turn and whose turn it was (logText.ts's placesOf), once per log change.
  places: WeakMap<ActionLogEntry<GameUpdateData>, LogPlace>;
  // The log's sentence for an entry (logic.ts's sentence) with the points it scored
  // that upstream logs nowhere else; null for bookkeeping entries.
  line: (e: ActionLogEntry<GameUpdateData>) => string | null;
  describe: (entries: ActionLog) => string;
  seat: Optional<FactionId>;
  helping: Optional<FactionId>;
  // "Always show actions": a shared screen shows whoever is up's controls.
  table: boolean;
  // Whether this screen shows the controls for a player's turn or pick.
  controls: (id: Optional<FactionId>) => boolean;
  setHelping: (id: Optional<FactionId>) => void;
  w: ReturnType<typeof useWrite>;
  open: (s: Sheet) => void;
  gameId: string;
  // Whether the game tracks a section; setup can turn off technologies,
  // planets, objectives and relics (options.hide), and upstream then hides them.
  tracks: (s: AppSection) => boolean;
};

// Set once this phone has been asked whose it is in this game (not "play-seat-…", which the start page lists).
export const askedKey = (gameId: string) => `play-asked-${gameId}`;

// Clocks and times render only in the browser: the server's clock and time zone differ.
export function useNow(ms = 1000) {
  const [now, setNow] = useState<Optional<number>>();
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function useMounted() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}

// After "Do it for X", the way back at any time, under X's name (beside it, it cut the name on a phone). The save goes back by itself (PlayApp).
export function HelpBack({ ctx }: { ctx: Ctx }) {
  if (!ctx.helping || ctx.helping === ctx.seat || ctx.table) return null;
  return <Button size="small" onClick={() => ctx.setHelping(undefined)}>{ctx.seat ? "Back to your own seat" : "Back to watching"}</Button>;
}

// Players by points, with points by source (the same sums as upstream's computeVPs).
export function useRace(factions: Ctx["factions"]) {
  const objectives = useObjectives();
  return useMemo(() => Object.values(factions)
    .filter((f): f is Faction => !!f)
    .map((f) => ({ id: f.id, ...pointsBySource(objectives, f.id, f.vps ?? 0) }))
    .sort((a, b) => b.total - a.total), [factions, objectives]);
}
