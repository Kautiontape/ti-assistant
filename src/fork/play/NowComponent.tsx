"use client";
// Component actions: pick the component, then any follow-up the group needs
// (gain a relic, research a tech); everything else happens on the board.
// Upstream's picker and follow-ups are in main/phase/action/ComponentAction.tsx.
import { useEffect, useState } from "react";
import { reaches } from "../actions/target";
import { useActionCards, useActionLog, useComponents, useCurrentTurn, useLeaders, usePlanets, useRelics, useTechs } from "../../context/dataHooks";
import { getGainedRelic, getLogEntries, getResearchedTechs, getSelectedSubComponent } from "../../util/actionLog";
import { Events } from "../../util/api/events";
import { hasTech } from "../../util/api/techs";
import type { Ctx } from "./ui";
import { FRONTIER_COMPONENTS, FrontierRow } from "./Frontier";
import { ComponentFollowUp, FOLLOW_UPS } from "./ComponentFollowUps";
import { ResearchAgreements, researchableTechs } from "./NowCards";
import { breakthroughUsable, componentFaded, latviniaTechs } from "./componentRules";
import { Optional } from "../../util/types/types";
import { Button, Choices, kit, RowAction, Rows, Sheet as KitSheet } from "../ui/kit";

// Upstream sends the component's id, normalised (ComponentAction.tsx, selectComponent);
// its handler looks the id up with English data, so a display name records nothing
// outside English. RESEARCH, RELIC and the follow-ups are keyed by that id.
const normalise = (name: string) => name.replace(/\./g, "").replace(/,/g, "").replace(/ Ω/g, "");
const RESEARCH = new Set(["Focused Research", "Enigmatic Device"]);
const RELIC = new Set(["Gain Relic", "Black Market Forgery", "Hesh and Prit", "Fabrication", "Create", "Forge Legend"]);

interface Usable { id: string; name: string; description: string; group: string; faded?: "exhausted" | "used" | "discarded" }
const FADED = { exhausted: "Exhausted", used: "Used", discarded: "Discarded earlier" };

// The agents Ssruu can copy: other agents that are component actions
// (upstream's agentsForSsruu in ComponentAction.tsx).
const isSsruuAgent = (c: Optional<Component>): c is Component =>
  !!c && c.type === "LEADER" && "leader" in c && c.leader === "AGENT" && c.id !== "Ssruu";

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
  const ssruuCanCopy = Object.values(components).some(isSsruuAgent);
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
    if (c.id === "Ssruu" && !ssruuCanCopy) continue;
    if ("leader" in c && c.leader === "HERO" && leaders[c.id as LeaderId]?.state !== "readied") continue;
    if ("leader" in c && c.leader && leaders[c.id as LeaderId]?.state === "purged") continue;
    if (c.id === "Age of Exploration" && techs["Dark Energy Tap"] && !hasTech(faction, techs["Dark Energy Tap"])) continue;
    if (c.type === "PLANET" && planets[c.id as PlanetId]?.owner !== factionId) continue;
    if (c.type === "EVENT" && "requiresTech" in c && c.requiresTech && !hasTech(faction, techs[c.requiresTech])) continue;
    if (c.type === "BREAKTHROUGH" && !breakthroughUsable(faction)) continue;
    // Twilight's Fall abilities, genomes and paradigms: only the player's own.
    if (c.type === "ABILITY" && c.owner !== factionId && c.faction !== factionId) continue;
    const group = c.type === "TECH" ? "Technology" : c.type === "LEADER" ? "Leaders" : c.type === "PROMISSORY" ? "Promissory notes"
      : c.type === "EXPLORATION" || c.type === "RELIC" ? "Relics and exploration" : "Abilities and other";
    out.push({ id: c.id, name: c.name, description: c.description, group, faded: componentFaded(c, faction, leaders) });
  }
  for (const r of Object.values(relics)) {
    if (r && r.timing === "COMPONENT_ACTION" && r.owner === factionId && r.state !== "purged" && !out.some((u) => u.id === r.id)) {
      out.push({ id: r.id, name: r.name, description: r.description, group: "Relics and exploration", faded: r.state === "exhausted" ? "exhausted" : undefined });
    }
  }
  for (const a of Object.values(actionCards)) {
    if (a && a.timing === "COMPONENT_ACTION") out.push({ id: a.id, name: a.name, description: a.description, group: "Action cards", faded: a.state === "discarded" ? "discarded" : undefined });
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
    .map((e) => e.data.event.name)[0];
}

export function ComponentControls({ active, ctx }: { active: FactionId; ctx: Ctx }) {
  const { short, w, open } = ctx;
  const played = usePlayedComponent();
  const info = usePlayedInfo(played);
  const currentTurn = useCurrentTurn();
  const reachable = reaches(useActionLog(), "PLAY_COMPONENT");
  if (!played) {
    return (
      <Button kind="primary" block disabled={w.pending} onClick={() => open({ kind: "component", faction: active })} detail="Ability, tech, leader, relic, promissory note or card">
        Which component?
      </Button>
    );
  }
  const id = info ? normalise(info.id) : played;
  // Ssruu plays as the agent it copies (upstream swaps the name the same way).
  const selected = id === "Ssruu" ? getSelectedSubComponent(currentTurn) : undefined;
  const copied = selected && selected !== "None" ? selected : undefined;
  const effective = id === "Ssruu" ? copied : id;
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div className={kit.line}>
        <span className={kit.grow}><b>{info?.name ?? played}</b></span>
        {reachable ? <Button size="small" disabled={w.pending}
          onClick={() => w.write([{ action: "UNPLAY_COMPONENT", event: { name: played, factionId: active } } as unknown as GameUpdateData], `${short(active)} took back ${info?.name ?? played}`, active)}>Take it back</Button> : null}
      </div>
      {!reachable ? <p className={kit.sub} style={{ margin: 0 }}>To take it back now, use Undo in the Log: an agenda was resolved after it.</p> : null}
      {info?.description ? <p className={kit.sub} style={{ whiteSpace: "pre-line", margin: 0 }}>{info.description}</p> : null}
      {id === "Ssruu" ? <SsruuAgent active={active} copied={copied} ctx={ctx} /> : null}
      {effective && RESEARCH.has(effective) && ctx.tracks("TECHS") ? <>
        <Button block disabled={w.pending} onClick={() => open({ kind: "research", faction: active, step: "component-tech" })}>Record the technology</Button>
        <ResearchAgreements ctx={ctx} />
      </> : null}
      {effective && RELIC.has(effective) && ctx.tracks("RELICS") ? <Button block disabled={w.pending} onClick={() => open({ kind: "relic", faction: active })}>Record the relic</Button> : null}
      {effective && FRONTIER_COMPONENTS.has(effective) ? <Rows><FrontierRow active={active} ctx={ctx} /></Rows> : null}
      {effective && FOLLOW_UPS.has(effective) ? <ComponentFollowUp played={effective} active={active} ctx={ctx} /> : null}
    </div>
  );
}

// Ssruu: which agent's ability it uses. Picking only sets the pill; the button
// records it (upstream's SelectSubComponentEvent, with its normalised name).
function SsruuAgent({ active, copied, ctx }: { active: FactionId; copied: Optional<string>; ctx: Ctx }) {
  const { short, w } = ctx;
  const components = useComponents();
  const [pick, setPick] = useState<Optional<string>>();
  // After "Change", start the choice afresh rather than on the old agent.
  useEffect(() => setPick(undefined), [copied]);
  const agents = Object.values(components).filter(isSsruuAgent)
    .map((c) => ({ value: normalise(c.id), name: c.name, faction: c.faction }))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (copied) {
    const agent = agents.find((a) => a.value === copied);
    return (
      <div className={kit.line}>
        <span className={kit.grow}>Using <b>{agent?.name ?? copied}</b>{agent?.faction ? <span className={kit.sub}> ({short(agent.faction)})</span> : null}</span>
        <Button size="small" disabled={w.pending}
          onClick={() => w.write([Events.SelectSubComponentEvent("None")], `${short(active)} changed Ssruu's agent`, active)}>Change</Button>
      </div>
    );
  }
  const chosen = agents.find((a) => a.value === pick);
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <Choices list={agents.length > 6} label="Using the ability of" value={pick} onChange={setPick}
        options={agents.map((a) => ({ value: a.value, label: a.name, name: a.faction ? `${a.name} (${short(a.faction)})` : a.name, note: a.faction ? short(a.faction) : undefined }))} />
      {chosen ? <Button block disabled={w.pending}
        onClick={() => w.choose("ssruu", [Events.SelectSubComponentEvent(chosen.value)], `${short(active)} used Ssruu as ${chosen.name}`, active)}>Use {chosen.name}&apos;s ability</Button> : null}
    </div>
  );
}

export function ComponentSheet({ faction, close, ctx }: { faction: FactionId; close: () => void; ctx: Ctx }) {
  const { short, w, factions } = ctx;
  const usable = useUsableComponents(faction, factions);
  const info = usePlayedInfo(usePlayedComponent());
  const [q, setQ] = useState("");
  const shown = usable.filter((u) => !q || u.name.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name));
  const play = async (u: Usable) => {
    if (await w.write([{ action: "PLAY_COMPONENT", event: { name: normalise(u.id), factionId: faction } } as unknown as GameUpdateData], `${short(faction)} used ${u.name}`, faction)) close();
  };
  // Another phone recorded one while this list was open: a turn has one, and a second would use up both.
  if (info && !w.pending) return <KitSheet title={`${short(faction)}'s component action`} close={close}><p className={kit.sub}>{info.name} was just recorded for this turn. If that's wrong, take it back on Now first.</p></KitSheet>;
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
                  detail={u.faded ? FADED[u.faded] : undefined} />
              ))}
            </Rows>
          </div>
        );
      })}
      {!shown.length ? <p className={kit.sub}>Nothing matches.</p> : null}
    </KitSheet>
  );
}

// planet: opened after first taking a relic planet (Cocytus, Lethe, Phlegethon, Styx);
// the gain then names the planet, as upstream's GainRelic does.
export function RelicSheet({ faction, planet, fix, close, ctx }: { faction: FactionId; planet?: PlanetId; fix?: boolean; close: () => void; ctx: Ctx }) {
  const { short, w } = ctx;
  const relics = useRelics();
  const planets = usePlanets();
  const techs = useTechs();
  const currentTurn = useCurrentTurn();
  // A second relic this turn (Frontier, Vaults, Gain Relic after another): the list stays one tap away.
  const [another, setAnother] = useState(false);
  const list = Object.values(relics).filter((r): r is Relic => !!r && !r.owner).sort((a, b) => a.name.localeCompare(b.name));
  // The relics gained this turn that are still this player's: with a planet, that
  // planet's (upstream's GainRelic selects it); otherwise each one this turn, so a
  // second relic (and its Book of Latvinia techs) shows too.
  const mine = (id: Optional<RelicId>) => (id && relics[id]?.owner === faction ? relics[id] : undefined);
  const gainedIds = planet ? [getGainedRelic(currentTurn, planet)]
    : getLogEntries<GainRelicData>(currentTurn, "GAIN_RELIC").filter((e) => e.data.event.faction === faction).map((e) => e.data.event.relic);
  const gained = [...new Set(gainedIds)].map(mine).filter((r): r is Relic => !!r);
  const latvinia = gained.some((r) => r.id === "Book of Latvinia") && (ctx.tracks("TECHS") || faction === "Nekro Virus")
    ? latviniaTechs(researchableTechs(currentTurn, techs, ctx.factions[faction], ctx.factions), getResearchedTechs(currentTurn, faction).map((t) => techs[t]), faction)
    : undefined;
  return (
    <KitSheet title={`${short(faction)} gains a relic`} close={close}>
      {gained.length ? (
        <>
          <p className={kit.eyebrow}><span>Gained</span></p>
          <Rows label="Gained">
            {gained.map((r) => <RowAction key={r.id} verb="Take back" disabled={w.pending} title={r.name} detail={r.description}
              onClick={() => w.write([Events.LoseRelicEvent(faction, r.id)], `${short(faction)} took back ${r.name}`, faction)} />)}
          </Rows>
          {!planet && !another ? <Button kind="quiet" onClick={() => setAnother(true)}>Gain another relic</Button> : null}
          {latvinia ? (
            <>
              <p className={kit.eyebrow}><span>Book of Latvinia: research 2 technologies without prerequisites</span></p>
              {latvinia.tokens ? <p className={kit.sub}>Nekro gains {latvinia.tokens} command tokens instead of researching.</p> : null}
              {latvinia.researched.length || latvinia.offered.length ? (
                <Rows label="Book of Latvinia">
                  {latvinia.researched.map((t) => <RowAction key={t.id} verb="Take back" disabled={w.pending} title={`Researched ${t.name}`}
                    onClick={() => w.write([Events.RemoveTechEvent(faction, t.id)], `${short(faction)} took back ${t.name}`, faction)} />)}
                  {latvinia.offered.map((t) => <RowAction key={t.id} verb="Research" disabled={w.pending} title={t.name}
                    onClick={() => w.write([Events.AddTechEvent(faction, t.id)], `${short(faction)} researched ${t.name} (Book of Latvinia)`, faction)} />)}
                </Rows>
              ) : null}
              {!latvinia.tokens && latvinia.researched.length < 2 && !latvinia.offered.length ? <p className={kit.sub}>No technology left without prerequisites.</p> : null}
            </>
          ) : null}
        </>
      ) : null}
      {!gained.length || another ? (
        <>
          <p className={kit.sub}>{planet ? `${planets[planet]?.name ?? planet} gives a relic the first time it's taken. ` : ""}Draw the top relic, then find it here.</p>
          {list.length ? (
            <Rows label="Relics">
              {list.map((r) => (
                <RowAction key={r.id} verb="Gain" disabled={w.pending} title={r.name} detail={r.description}
                  onClick={async () => {
                    const events = [Events.GainRelicEvent(faction, r.id, planet)], label = `${short(faction)} gained ${r.name}`;
                    // From the player's sheet it corrects the record; in play each planet, or else the player, gets one.
                    if (!(await (fix ? w.write(events, label, faction) : w.choose(["gain-relic", planet ?? faction], events, label, faction)))) return;
                    // Book of Latvinia's 2 technologies are researched here, so the sheet stays open.
                    if (r.id !== "Book of Latvinia") close();
                    else setAnother(false);
                  }} />
              ))}
            </Rows>
          ) : <p className={kit.sub}>Every relic has an owner.</p>}
          {planet ? <Button kind="secondary" block onClick={close}>No relic</Button> : null}
        </>
      ) : null}
    </KitSheet>
  );
}
