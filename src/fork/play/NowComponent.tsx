"use client";
// Component actions: pick the component, then any follow-up the group needs
// (gain a relic, research a tech); everything else happens on the board.
// Upstream's picker and follow-ups are in main/phase/action/ComponentAction.tsx.
import { useState } from "react";
import { useActionCards, useComponents, useCurrentTurn, useLeaders, usePlanets, useRelics, useTechs } from "../../context/dataHooks";
import { getLogEntries } from "../../util/actionLog";
import { Events } from "../../util/api/events";
import { hasTech } from "../../util/api/techs";
import { Optional } from "../../util/types/types";
import type { Ctx } from "./ui";
import { FRONTIER_COMPONENTS, FrontierRow } from "./Frontier";
import { ComponentFollowUp, FOLLOW_UPS } from "./ComponentFollowUps";
import { Button, kit, RowAction, Rows, Sheet as KitSheet } from "../ui/kit";

// Upstream sends the component's id, normalised (ComponentAction.tsx, selectComponent);
// its handler looks the id up with English data, so a display name records nothing
// outside English. RESEARCH, RELIC and the follow-ups are keyed by that id.
const normalise = (name: string) => name.replace(/\./g, "").replace(/,/g, "").replace(/ Ω/g, "");
const RESEARCH = new Set(["Plagiarize", "Focused Research", "Enigmatic Device", "UNITDSGNFLAYESH"]);
const RELIC = new Set(["Gain Relic", "Black Market Forgery", "Hesh and Prit", "Fabrication", "Create", "Forge Legend"]);

interface Usable { id: string; name: string; description: string; group: string; faded?: boolean }

const GROUPS = ["Action cards", "Technology", "Leaders", "Relics and exploration", "Promissory notes", "Abilities and other"];

// Upstream's filter (ComponentAction, ComponentSelect), copied since it's inline.
function useUsableComponents(factionId: FactionId, factions: Ctx["factions"]): Usable[] {
  const components = useComponents();
  const actionCards = useActionCards();
  const relics = useRelics();
  const techs = useTechs();
  const leaders = useLeaders();
  const planets = usePlanets();
  const faction = factions[factionId];
  if (!faction) return [];
  const unownedRelics = Object.values(relics).filter((r) => r && !r.owner);
  const out: Usable[] = [];
  for (const c of Object.values(components)) {
    if (!c) continue;
    const owner = c.faction;
    if (c.type === "PROMISSORY" && owner && (!factions[owner] || owner === factionId)) continue;
    if (owner && c.type !== "PROMISSORY" && c.type !== "TECH" && c.type !== "PLANET" && owner !== factionId) continue;
    if (!unownedRelics.length && (c.id === "Gain Relic" || c.id === "Black Market Forgery")) continue;
    if ("subFaction" in c && c.subFaction && c.subFaction !== faction.startswith?.faction) continue;
    if (c.type === "RELIC") { const r = relics[c.id as RelicId]; if (!r || r.owner !== factionId) continue; }
    if (c.type === "TECH") { const t = techs[c.id as TechId]; if (!t || !hasTech(faction, t)) continue; }
    if (c.state === "purged") continue;
    if ("leader" in c && c.leader === "HERO" && leaders[c.id as LeaderId]?.state !== "readied") continue;
    if ("leader" in c && c.leader && leaders[c.id as LeaderId]?.state === "purged") continue;
    if (c.id === "Age of Exploration" && techs["Dark Energy Tap"] && !hasTech(faction, techs["Dark Energy Tap"])) continue;
    if (c.type === "PLANET" && planets[c.id as PlanetId]?.owner !== factionId) continue;
    if (c.type === "EVENT" && "requiresTech" in c && c.requiresTech && !hasTech(faction, techs[c.requiresTech])) continue;
    if (c.type === "BREAKTHROUGH" && c.state === "locked") continue;
    // Twilight's Fall abilities, genomes and paradigms: only the player's own.
    if (c.type === "ABILITY" && c.owner !== factionId && c.faction !== factionId) continue;
    const group = c.type === "TECH" ? "Technology" : c.type === "LEADER" ? "Leaders" : c.type === "PROMISSORY" ? "Promissory notes"
      : c.type === "EXPLORATION" || c.type === "RELIC" ? "Relics and exploration" : "Abilities and other";
    out.push({ id: c.id, name: c.name, description: c.description, group, faded: c.state === "exhausted" });
  }
  for (const r of Object.values(relics)) {
    if (r && r.timing === "COMPONENT_ACTION" && r.owner === factionId && r.state !== "purged" && !out.some((u) => u.id === r.id)) {
      out.push({ id: r.id, name: r.name, description: r.description, group: "Relics and exploration", faded: r.state === "exhausted" });
    }
  }
  for (const a of Object.values(actionCards)) {
    if (a && a.timing === "COMPONENT_ACTION") out.push({ id: a.id, name: a.name, description: a.description, group: "Action cards", faded: a.state === "discarded" });
  }
  return out;
}

// The played component, looked up as upstream does (ComponentAction.tsx): components,
// then action cards, then relics. Not from the usable list: a purged hero or relic
// drops out of that. Older games logged the display name, so those match by name.
function usePlayedInfo(played: Optional<string>): Optional<{ id: string; name: string; description: string }> {
  const components = useComponents();
  const actionCards = useActionCards();
  const relics = useRelics();
  if (!played) return undefined;
  const byId = components[played] ?? actionCards[played as ActionCardId] ?? relics[played as RelicId];
  if (byId) return byId;
  return [...Object.values(components), ...Object.values(actionCards), ...Object.values(relics)]
    .find((c) => !!c && normalise(c.name) === played);
}

// The component played this turn, if any (upstream reads the first).
export function usePlayedComponent() {
  const currentTurn = useCurrentTurn();
  return getLogEntries<{ action: "PLAY_COMPONENT"; event: { name: string; factionId: FactionId } }>(currentTurn, "PLAY_COMPONENT")
    .map((e) => e.data.event.name).reverse()[0];
}

export function ComponentControls({ active, ctx }: { active: FactionId; ctx: Ctx }) {
  const { short, w, open } = ctx;
  const played = usePlayedComponent();
  const info = usePlayedInfo(played);
  if (!played) {
    return (
      <Button kind="primary" block disabled={w.pending} onClick={() => open({ kind: "component", faction: active })} detail="Ability, tech, leader, relic, promissory note or card">
        Which component?
      </Button>
    );
  }
  const id = info ? normalise(info.id) : played;
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div className={kit.line}>
        <span className={kit.grow}><b>{info?.name ?? played}</b></span>
        <Button size="small" disabled={w.pending}
          onClick={() => w.write([{ action: "UNPLAY_COMPONENT", event: { name: played, factionId: active } } as unknown as GameUpdateData], `${short(active)} took back ${info?.name ?? played}`, active)}>Take it back</Button>
      </div>
      {info?.description ? <p className={kit.sub} style={{ whiteSpace: "pre-line", margin: 0 }}>{info.description}</p> : null}
      {RESEARCH.has(id) && ctx.tracks("TECHS") ? <Button block disabled={w.pending} onClick={() => open({ kind: "research", faction: active })}>Record the technology</Button> : null}
      {RELIC.has(id) && ctx.tracks("RELICS") ? <Button block disabled={w.pending} onClick={() => open({ kind: "relic", faction: active })}>Record the relic</Button> : null}
      {FRONTIER_COMPONENTS.has(id) ? <Rows><FrontierRow active={active} ctx={ctx} /></Rows> : null}
      {FOLLOW_UPS.has(id) ? <ComponentFollowUp played={id} active={active} ctx={ctx} /> : null}
    </div>
  );
}

export function ComponentSheet({ faction, close, ctx }: { faction: FactionId; close: () => void; ctx: Ctx }) {
  const { short, w, factions } = ctx;
  const usable = useUsableComponents(faction, factions);
  const [q, setQ] = useState("");
  const shown = usable.filter((u) => !q || u.name.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name));
  const play = async (u: Usable) => {
    if (await w.write([{ action: "PLAY_COMPONENT", event: { name: normalise(u.id), factionId: faction } } as unknown as GameUpdateData], `${short(faction)} used ${u.name}`, faction)) close();
  };
  return (
    <KitSheet title={`${short(faction)}'s component action`} close={close}>
      <input className={kit.search} type="search" placeholder="Find a component" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a component" />
      {GROUPS.map((g) => {
        const list = shown.filter((u) => u.group === g);
        if (!list.length) return null;
        return (
          <div key={g} style={{ display: "grid", gap: 6 }}>
            <p className={kit.eyebrow}><span>{g}</span></p>
            <Rows>
              {list.map((u) => (
                <RowAction key={u.id} verb="Use" disabled={w.pending} onClick={() => play(u)} title={u.name}
                  detail={u.faded ? (g === "Action cards" ? "Discarded earlier" : "Exhausted") : undefined} />
              ))}
            </Rows>
          </div>
        );
      })}
      {!shown.length ? <p className={kit.sub}>Nothing matches.</p> : null}
    </KitSheet>
  );
}

export function RelicSheet({ faction, close, ctx }: { faction: FactionId; close: () => void; ctx: Ctx }) {
  const { short, w } = ctx;
  const relics = useRelics();
  const list = Object.values(relics).filter((r): r is Relic => !!r && !r.owner).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <KitSheet title={`${short(faction)} gains a relic`} close={close}>
      <p className={kit.sub}>Draw the top relic, then find it here.</p>
      {list.length ? (
        <Rows>
          {list.map((r) => (
            <RowAction key={r.id} verb="Gain" disabled={w.pending} title={r.name} detail={r.description}
              onClick={async () => {
                if (await w.write([Events.GainRelicEvent(faction, r.id)], `${short(faction)} gained ${r.name}`, faction)) close();
              }} />
          ))}
        </Rows>
      ) : <p className={kit.sub}>Every relic has an owner.</p>}
    </KitSheet>
  );
}
