"use client";
// A faction's details while picking it (New game's seat sheet, the Milty
// draft's faction sheet): abilities, faction techs, leaders, promissory note,
// units and breakthrough, from upstream's base data as upstream's
// SetupFactionPanel shows them. There's no game yet, so no game data hooks.
import { use } from "react";
import { DatabaseFnsContext } from "../../context/contexts";
import { buildMergeFunction } from "../../util/expansions";
import { sortTechsByPreReqAndExpansion } from "../../util/techs";
import { adjustForExpansions } from "../../util/util";
import { kit, PopoutProvider, type Thing } from "../ui/kit";
import { abilityText, statText, unitRows } from "../play/units";

export const EXPANSION_NAMES: Partial<Record<Expansion, string>> = { POK: "Prophecy of Kings", "CODEX ONE": "Codex I", "CODEX TWO": "Codex II", "CODEX THREE": "Codex III", "CODEX FOUR": "Codex IV", "THUNDERS EDGE": "Thunder's Edge", "TWILIGHTS FALL": "Twilight's Fall", "DISCORDANT STARS": "Discordant Stars" };

const cap = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
const LEADER_ORDER: Record<string, number> = { AGENT: 0, COMMANDER: 1, HERO: 2 };

const Text = ({ children }: { children: React.ReactNode }) => <p className={kit.popText}>{children}</p>;
const Head = ({ children }: { children: React.ReactNode }) => <p className={kit.eyebrow}><span>{children}</span></p>;
// One named thing in a section: its name, then its text.
const Entry = ({ name, lines }: { name: React.ReactNode; lines: (string | false | undefined)[] }) => <Text><b>{name}</b>{lines.filter(Boolean).map((l, i) => <span key={i}>{"\n"}{l}</span>)}</Text>;
const stats = (s: UnitStats) => [`Cost ${statText(s.cost)}`, `Combat ${statText(s.combat)}`, s.move ? `Move ${s.move}` : undefined, s.capacity ? `Capacity ${s.capacity}` : undefined].filter(Boolean).join(" · ");

// `expansions`, when given, applies them as upstream does (Codex omegas, POK leaders, Thunder's Edge breakthroughs).
export function FactionPopouts({ expansions, children }: { expansions?: Expansion[]; children: React.ReactNode }) {
  const db = use(DatabaseFnsContext);
  const render = (t: Thing) => {
    if (t.kind !== "faction") return;
    const rawFactions = db.getBaseValue("factions");
    const factions = expansions ? adjustForExpansions(rawFactions, expansions) : (rawFactions ?? {});
    const found = factions[t.id as FactionId] ?? rawFactions?.[t.id as FactionId];
    if (!found) return;
    // Omegas nested on abilities, promissories and units, merged as upstream's setup page does.
    const merge = expansions ? buildMergeFunction(expansions) : undefined;
    const f: BaseFaction = merge ? { ...found, abilities: found.abilities?.map(merge), promissories: found.promissories?.map(merge), units: found.units.map(merge) } : found;
    const rawTechs = db.getBaseValue("techs"), rawLeaders = db.getBaseValue("leaders");
    const techs = Object.values(expansions ? adjustForExpansions(rawTechs, expansions) : (rawTechs ?? {})).filter((x): x is BaseTech => !!x && x.faction === f.id);
    sortTechsByPreReqAndExpansion(techs as Tech[]);
    const showLeaders = !expansions || expansions.includes("POK");
    const leaders = showLeaders ? Object.values(expansions ? adjustForExpansions(rawLeaders, expansions) : (rawLeaders ?? {})).filter((x): x is BaseLeader => !!x && x.faction === f.id)
      .filter((x) => (f.startswith?.faction && x.subFaction ? x.subFaction === f.startswith.faction : true))
      .sort((a, b) => (LEADER_ORDER[a.type] ?? 0) - (LEADER_ORDER[b.type] ?? 0) || a.name.localeCompare(b.name)) : [];
    const units = unitRows({ id: f.id, techs: {}, units: f.units.filter((u) => !expansions || u.expansion === "BASE" || expansions.includes(u.expansion)) }, {});
    const breakthrough = !expansions || expansions.includes("THUNDERS EDGE") ? f.breakthrough : undefined;
    const facts = [`${f.commodities} commodit${f.commodities === 1 ? "y" : "ies"}`, f.expansion === "BASE" ? "Base game" : EXPANSION_NAMES[f.expansion] ?? f.expansion];
    return {
      kind: "Faction", title: f.name,
      body: <>
        <p className={kit.sub}>{facts.join(" · ")}</p>
        {f.abilities?.length ? <><Head>Abilities</Head>{f.abilities.map((a) => <Entry key={a.name} name={a.name} lines={[a.description]} />)}</> : null}
        {techs.length ? <><Head>Faction technologies</Head>{techs.map((x) => x.type === "UPGRADE"
          ? <Entry key={x.id} name={`${x.name} (${x.unitType})`} lines={[stats(x.stats), x.abilities.map(abilityText).join("\n"), x.description]} />
          : <Entry key={x.id} name={x.name} lines={[x.description]} />)}</> : null}
        {leaders.length ? <><Head>Leaders</Head>{leaders.map((x) => <Entry key={x.id} name={`${cap(x.type)}: ${x.name}${x.subFaction ? ` (${factions[x.subFaction]?.name ?? x.subFaction})` : ""}`}
          lines={[x.type !== "AGENT" ? `Unlock: ${x.unlock ?? "Have 3 scored objectives."}` : undefined, x.description]} />)}</> : null}
        {f.promissories?.length ? <><Head>{f.promissories.length === 1 ? "Promissory note" : "Promissory notes"}</Head>{f.promissories.map((n) => <Entry key={n.name} name={n.name} lines={[n.description]} />)}</> : null}
        {units.length ? <><Head>Unique units</Head>{units.map((u) => <Entry key={u.key} name={`${u.name} (${u.type})`} lines={[stats(u.stats), u.abilities.map(abilityText).join("\n"), u.text]} />)}</> : null}
        {breakthrough?.name ? <><Head>Breakthrough</Head><Entry name={breakthrough.name} lines={[breakthrough.description]} /></> : null}
      </>,
    };
  };
  return <PopoutProvider render={render}>{children}</PopoutProvider>;
}
