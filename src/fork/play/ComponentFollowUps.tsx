"use client";
// What a component does after it's played, as upstream's component screen
// records it (main/phase/action/ComponentAction.tsx ComponentDetails and
// ComponentActions/*.tsx). Each records with upstream's own events; some only
// show what the card gives (trade goods aren't tracked).
import { useEffect, useState } from "react";
import { useActionCards, useActionLog, useAgendas, useAttachments, useComponents, useCurrentTurn, useOptions, usePlanets, useStrategyCards, useTechs } from "../../context/dataHooks";
import { getLogEntries, getResearchedTechs } from "../../util/actionLog";
import { Events } from "../../util/api/events";
import { hasTech } from "../../util/api/techs";
import { getFactionSystemId } from "../../util/map";
import { applyAllPlanetAttachments } from "../../util/planets";
import { Optional } from "../../util/types/types";
import { Dannel, PlanetaryRigs, Transpose, Unravel } from "./ComponentMore";
import ExecutiveOrder from "./ExecutiveOrder";
import { MapTileFollowUp, MAP_TILE_COMPONENTS } from "./MapTiles";
import { CardControls, PeaceAccords, researchableTechs } from "./NowCards";
import { flayeshTechs, plagiarizeTechs, purgeTargets, visionariaCopies } from "./componentRules";
import { TfComponentFollowUp, TF_COMPONENTS } from "../tfplay/TfComponents";
import type { Ctx } from "./ui";
import { Button, CardTag, Chip, Choices, kit, RowAction, RowLink, Rows } from "../ui/kit";

export const FOLLOW_UPS = new Set([
  "Dynamis Core", "Industrial Initiative", "Mining Initiative", "Total War", "Book of Latvinia",
  "Share Knowledge", "Divert Funding", "Visionaria Select", "Vaults of the Heir", "Ta Zern (Deepwrought)",
  "Stellar Converter", "Conventions of War Abandoned", "Nano-Forge", "Terraform", "Z'eu",
  "Overrule", "Mathis Mathinus", "Sins of the Father", "Strategize", "The Silver Flame", "Executive Order",
  "Planetary Rigs", "Dannel of the Tenth", "Blessing of the Yin", "Unravel", "Transpose", "Riftwalker Meian", "Changing the Ways",
  "Plagiarize", "UNITDSGNFLAYESH", "Repeal Law",
  ...MAP_TILE_COMPONENTS,
  ...TF_COMPONENTS,
]);

// Follow-ups upstream hides when the game doesn't track their section
// (ComponentAction.tsx's Conditional).
const NEEDS: Record<string, AppSection> = {
  "Industrial Initiative": "PLANETS", "Mining Initiative": "PLANETS",
  "Share Knowledge": "TECHS", "Divert Funding": "TECHS", "Visionaria Select": "TECHS", "Ta Zern (Deepwrought)": "TECHS",
  "Planetary Rigs": "PLANETS", "Plagiarize": "TECHS", "UNITDSGNFLAYESH": "TECHS",
  "Stellar Converter": "PLANETS", "Conventions of War Abandoned": "PLANETS", "Nano-Forge": "PLANETS", "Terraform": "PLANETS",
};

export function ComponentFollowUp({ played, active, ctx }: { played: string; active: FactionId; ctx: Ctx }) {
  const needs = NEEDS[played];
  if (needs && !ctx.tracks(needs)) return null;
  switch (played) {
    case "Dynamis Core": case "Industrial Initiative": case "Mining Initiative": case "Total War": case "Book of Latvinia":
      return <Gains played={played} active={active} ctx={ctx} />;
    case "Share Knowledge": case "Divert Funding": case "Visionaria Select": case "Vaults of the Heir": case "Ta Zern (Deepwrought)":
      return <TechFollowUp played={played} active={active} ctx={ctx} />;
    case "Plagiarize": case "UNITDSGNFLAYESH":
      return <TechGain played={played} active={active} ctx={ctx} />;
    case "Stellar Converter": case "Conventions of War Abandoned": case "Nano-Forge": case "Terraform":
      return <PlanetFollowUp played={played} active={active} ctx={ctx} />;
    case "Z'eu":
      return <Zeu active={active} ctx={ctx} />;
    case "Overrule": case "Mathis Mathinus": case "Sins of the Father": case "Strategize":
      return <CardFollowUp played={played} active={active} ctx={ctx} />;
    case "Executive Order":
      return <ExecutiveOrder active={active} ctx={ctx} />;
    case "Planetary Rigs":
      return <PlanetaryRigs active={active} ctx={ctx} />;
    case "Dannel of the Tenth": case "Blessing of the Yin":
      return <Dannel played={played} active={active} ctx={ctx} />;
    case "Unravel":
      return <Unravel active={active} ctx={ctx} />;
    case "Transpose":
      return <Transpose active={active} ctx={ctx} />;
    case "The Silver Flame":
      return <SilverFlame active={active} ctx={ctx} />;
    case "Repeal Law":
      return <RepealLaw active={active} ctx={ctx} />;
    case "Star Chart": case "Azdel's Key": case "Age of Exploration": case "Riftwalker Meian": case "Changing the Ways":
      return <MapTileFollowUp played={played} active={active} ctx={ctx} />;
  }
  if (TF_COMPONENTS.has(played)) return <TfComponentFollowUp played={played} active={active} ctx={ctx} />;
  return null;
}

// What the card gives that isn't tracked, worked out as upstream does.
function Gains({ played, active, ctx }: { played: string; active: FactionId; ctx: Ctx }) {
  const planets = usePlanets();
  const attachments = useAttachments();
  const log = useActionLog();
  const f = ctx.factions[active];
  const mine = applyAllPlanetAttachments(Object.values(planets).filter((p): p is Planet => !!p && p.owner === active), attachments);
  let text = "";
  if (played === "Dynamis Core") text = `Gain ${(f?.commodities ?? 0) + 2 + mine.filter((p) => p.attributes.includes("space-station")).length} trade goods (commodities + 2 + space stations).`;
  if (played === "Industrial Initiative") text = `Gain ${mine.filter((p) => p.types.includes("INDUSTRIAL")).length} trade goods (one per industrial planet).`;
  if (played === "Mining Initiative") { const best = [...mine].sort((a, b) => b.resources - a.resources)[0]; text = best ? `Gain ${best.resources} trade goods (${best.name}).` : "No planet to count."; }
  if (played === "Total War") text = "Scored Total War: +1 point (recorded with the component).";
  if (played === "Book of Latvinia") {
    // The entry says which of the two it gave; neither: used before the app did this, or planets aren't tracked (actions/latvinia.ts).
    const e = getLogEntries<PlayComponentData>(log, "PLAY_COMPONENT").find((x) => x.data.event.name === "Book of Latvinia")?.data.event;
    text = e?.scored ? "Scored Book of Latvinia: +1 point (4 technology specialties)."
      : e?.prevFaction ? `Not all 4 technology specialties, so ${ctx.short(e.factionId)} ${e.prevFaction === e.factionId ? "keeps" : "now has"} the speaker token.`
      : "Purged Book of Latvinia. Add its point, or set the speaker in Game settings, by hand.";
  }
  return <p className={kit.sub} style={{ margin: 0 }}>{text}</p>;
}

function TechFollowUp({ played, active, ctx }: { played: string; active: FactionId; ctx: Ctx }) {
  const { factions, short, w, open } = ctx;
  const techs = useTechs();
  const currentTurn = useCurrentTurn();
  const [tech, setTech] = useState<Optional<TechId>>();
  const f = factions[active];
  if (!f) return null;
  const owns = (id: FactionId, t: Tech) => hasTech(factions[id], t);
  const all = Object.values(techs).filter((t): t is Tech => !!t);
  const researched = getResearchedTechs(currentTurn, active) as TechId[];
  const removed = getLogEntries<RemoveTechData>(currentTurn, "REMOVE_TECH").filter((e) => e.data.event.faction === active).map((e) => e.data.event.tech);
  const purged = getLogEntries<PurgeTechData>(currentTurn, "PURGE_TECH").map((e) => e.data.event.techId);
  const name = (t: TechId) => techs[t]?.name ?? t;

  if (played === "Share Knowledge") {
    // A Deepwrought technology the player lacks (not a faction tech or unit upgrade).
    const list = all.filter((t) => !t.faction && t.type !== "UPGRADE" && owns("Deepwrought Scholarate", t) && !owns(active, t));
    return (
      <Rows label="Share Knowledge">
        {researched.map((t) => <RowAction key={t} verb="Take back" disabled={w.pending} title={`Gained ${name(t)}`} onClick={() => w.write([Events.RemoveTechEvent(active, t)], `${short(active)} took back ${name(t)}`, active)} />)}
        {!researched.length ? list.map((t) => <RowAction key={t.id} verb="Gain" disabled={w.pending} title={t.name} detail="Deepwrought's"
          onClick={() => w.choose("share-knowledge", [Events.AddTechEvent(active, t.id, undefined, false, true)], `${short(active)} gained ${t.name} (Share Knowledge)`, active)} />) : null}
      </Rows>
    );
  }
  if (played === "Divert Funding") {
    // Return a technology (not a faction tech or upgrade), then research another.
    const returnable = all.filter((t) => !t.faction && t.type !== "UPGRADE" && owns(active, t));
    return removed.length ? (
      <Rows label="Divert Funding">
        <RowAction verb="Take back" disabled={w.pending} title={`Returned ${name(removed[0]!)}`} detail={researched.length ? `Researched ${researched.map(name).join(", ")}` : "Now research a technology"}
          onClick={() => w.write([...researched.map((t) => Events.RemoveTechEvent(active, t)), Events.AddTechEvent(active, removed[0]!)], `${short(active)} took back Divert Funding`, active)} />
        {!researched.length ? <RowLink onClick={() => open({ kind: "research", faction: active })} title="Research a technology" /> : null}
      </Rows>
    ) : (
      <Rows label="Divert Funding: return a technology">
        {returnable.map((t) => <RowAction key={t.id} verb="Return" disabled={w.pending} title={t.name} onClick={() => w.choose("divert-return", [Events.RemoveTechEvent(active, t.id)], `${short(active)} returned ${t.name} (Divert Funding)`, active)} />)}
      </Rows>
    );
  }
  if (played === "Visionaria Select") {
    // Each other player may take a non-faction technology; Deepwrought gains it too
    // unless it already has it (then Undo would take away its own copy).
    const others = Object.values(factions).filter((x): x is Faction => !!x && x.id !== "Deepwrought Scholarate").map((x) => x.id);
    return (
      <div style={{ display: "grid", gap: 8 }}>
        <Choices list label="Which technology?" value={tech} onChange={(v) => setTech(v as TechId)}
          options={all.filter((t) => !t.faction && t.type !== "UPGRADE").sort((a, b) => a.name.localeCompare(b.name)).map((t) => ({ value: t.id as string, label: t.name }))} />
        {tech ? (
          <Rows label="Who takes it">
            {others.map((id) => {
              const has = owns(id, techs[tech]!);
              return <RowAction key={id} verb={has ? "Has it" : "Gains it"} disabled={w.pending || has} title={<Chip faction={id} factions={factions} short={short} small />} label={`${short(id)} gains ${name(tech)}`}
                onClick={() => w.write([Events.AddTechEvent(id, tech, visionariaCopies(factions, techs[tech]))], `${short(id)} gained ${name(tech)} (Visionaria Select)`, active)} />;
            })}
          </Rows>
        ) : null}
      </div>
    );
  }
  if (played === "Vaults of the Heir") {
    // Purge one of your technologies, then gain a relic; with technologies
    // untracked, only the relic (VaultsOfTheHeir.tsx).
    const relic = ctx.tracks("RELICS") ? <RowLink onClick={() => open({ kind: "relic", faction: active })} title="Gain a relic" /> : null;
    if (!ctx.tracks("TECHS")) return relic ? <Rows label="Vaults of the Heir">{relic}</Rows> : null;
    return (
      <Rows label="Vaults of the Heir">
        {purged.length ? <RowAction verb="Take back" disabled={w.pending} title={`Purged ${name(purged[0]!)}`} onClick={() => w.write([Events.UnpurgeTechEvent(purged[0]!, active)], `${short(active)} took back purging ${name(purged[0]!)}`, active)} />
          : all.filter((t) => owns(active, t)).map((t) => <RowAction key={t.id} verb="Purge" disabled={w.pending} title={t.name} onClick={() => w.choose("vaults-purge", [Events.PurgeTechEvent(t.id, active)], `${short(active)} purged ${t.name} (Vaults of the Heir)`, active)} />)}
        {purged.length ? relic : null}
      </Rows>
    );
  }
  // Ta Zern: purge a technology for everyone; each player who had it researches another.
  const purgeable = all.filter((t) => t.type !== "UPGRADE" && (!t.faction || t.faction === "Deepwrought Scholarate"));
  const gone = purged[0];
  const losers = gone ? Object.values(factions).filter((x): x is Faction => !!x && !!x.techs?.[gone]).map((x) => x.id) : [];
  return gone ? (
    <Rows label="Ta Zern">
      <RowAction verb="Take back" disabled={w.pending} title={`Purged ${name(gone)}`} onClick={() => w.write([Events.UnpurgeTechEvent(gone)], `Took back purging ${name(gone)}`, active)} />
      {losers.map((id) => <RowLink key={id} onClick={() => open({ kind: "research", faction: id })} title={`${short(id)} researches a replacement`} />)}
    </Rows>
  ) : (
    <Rows label="Ta Zern: purge a technology">
      {purgeable.filter((t) => Object.values(factions).some((x) => !!x?.techs?.[t.id])).map((t) => (
        <RowAction key={t.id} verb="Purge" disabled={w.pending} title={t.name} onClick={() => w.choose("ta-zern", [Events.PurgeTechEvent(t.id)], `${t.name} was purged (Ta Zern)`, active)} />
      ))}
    </Rows>
  );
}

// Plagiarize / UNIT.DSGN.FLAYESH: gain 1 technology, ignoring prerequisites
// (TechResearchSection with gain, numTechs 1): this turn's gain can be taken
// back; until then, the technologies the card allows.
function TechGain({ played, active, ctx }: { played: string; active: FactionId; ctx: Ctx }) {
  const { factions, short, w } = ctx;
  const techs = useTechs();
  const components = useComponents();
  const actionCards = useActionCards();
  const currentTurn = useCurrentTurn();
  const [q, setQ] = useState("");
  const title = components[played]?.name ?? actionCards[played as ActionCardId]?.name ?? played;
  const researched = getResearchedTechs(currentTurn, active);
  const researchable = researchableTechs(currentTurn, techs, factions[active], factions);
  const list = played === "Plagiarize" ? plagiarizeTechs(researchable, factions, techs, active, researched) : flayeshTechs(researchable);
  const shown = list.filter((t) => !q || t.name.toLowerCase().includes(q.toLowerCase()));
  const name = (t: TechId) => techs[t]?.name ?? t;
  return (
    <div style={{ display: "grid", gap: 8 }}>
      {!researched.length && list.length > 8 ? <input className={kit.search} type="search" placeholder="Find a technology" value={q} onChange={(e) => setQ(e.target.value)} aria-label={`Find a technology for ${title}`} /> : null}
      <Rows label={researched.length ? title : `${title}: gain a technology`}>
        {researched.map((t) => <RowAction key={t} verb="Take back" disabled={w.pending} title={`Gained ${name(t)}`}
          onClick={() => w.write([Events.RemoveTechEvent(active, t)], `${short(active)} took back ${name(t)}`, active)} />)}
        {!researched.length ? shown.map((t) => <RowAction key={t.id} verb="Gain" disabled={w.pending} title={t.name}
          onClick={() => w.choose("component-tech", [Events.AddTechEvent(active, t.id)], `${short(active)} gained ${t.name} (${title})`, active)} />) : null}
      </Rows>
      {!researched.length && !list.length ? <p className={kit.sub} style={{ margin: 0 }}>No technology to gain.</p> : null}
    </div>
  );
}

// Stellar Converter / Conventions of War Abandoned purge a planet; Nano-Forge and
// Terraform attach to one of the player's (targets as PurgePlanet / AttachToPlanet).
function PlanetFollowUp({ played, active, ctx }: { played: string; active: FactionId; ctx: Ctx }) {
  const { short, w } = ctx;
  const planets = usePlanets();
  const attachments = useAttachments();
  const [q, setQ] = useState("");
  // Nano-Forge and Terraform judge planets with their attachments, as upstream's
  // AttachToPlanet.tsx does (a Nano-Forged planet is legendary); the purge cards
  // get the raw planets, which purgeTargets judges with attachments itself.
  const list = applyAllPlanetAttachments(Object.values(planets).filter((p): p is Planet => !!p), attachments);
  const ocean = (p: Planet) => p.attributes.includes("ocean"), station = (p: Planet) => p.attributes.includes("space-station");
  const purge = played === "Stellar Converter" || played === "Conventions of War Abandoned";
  const targets = purge
    ? purgeTargets(planets, attachments, played)
    : list.filter((p) => p.owner === active && !p.home && !ocean(p) && !station(p) && !p.attributes.includes("synthetic")
      && (played === "Nano-Forge" ? !p.attributes.includes("legendary") : p.id !== "Mecatol Rex"));
  // Upstream's planet list leaves purged planets out, so this turn's purges come from the log.
  const currentTurn = useCurrentTurn();
  const purgedNow = getLogEntries<UpdatePlanetStateData>(currentTurn, "UPDATE_PLANET_STATE").filter((e) => e.data.event.state === "PURGED").map((e) => e.data.event.planet);
  const done = purge ? purgedNow.map((id) => planets[id] ?? ({ id, name: id } as Planet)) : list.filter((p) => p.attachments?.includes(played as AttachmentId));
  const shown = targets.filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div style={{ display: "grid", gap: 8 }}>
      {done.length ? (
        <Rows label="Done">
          {done.map((p) => <RowAction key={p.id} verb="Take back" disabled={w.pending} title={purge ? `Purged ${p.name}` : `${played} on ${p.name}`}
            onClick={() => w.write([purge ? Events.UpdatePlanetStateEvent(p.id, "READIED") : Events.RemoveAttachmentEvent(p.id, played as AttachmentId)], `Took back ${played} on ${p.name}`, active)} />)}
        </Rows>
      ) : (
        <>
          <input className={kit.search} type="search" placeholder="Find a planet" value={q} onChange={(e) => setQ(e.target.value)} aria-label={`Find a planet for ${played}`} />
          <Rows label={purge ? "Planet to purge" : `Planet for ${played}`}>
            {shown.slice(0, 40).map((p) => <RowAction key={p.id} verb={purge ? "Purge" : "Attach"} disabled={w.pending} title={p.name} detail={p.owner ? `${short(p.owner)}'s` : undefined}
              onClick={() => w.choose("component-planet", [purge ? Events.UpdatePlanetStateEvent(p.id, "PURGED") : Events.AddAttachmentEvent(p.id, played as AttachmentId)], `${played}: ${p.name}`, active)} />)}
          </Rows>
        </>
      )}
    </div>
  );
}

// Z'eu: another player takes a tactical action; record their planets and secrets.
function Zeu({ active, ctx }: { active: FactionId; ctx: Ctx }) {
  const { factions, short, w, open } = ctx;
  const currentTurn = useCurrentTurn();
  const chosen = getLogEntries<SelectFactionData>(currentTurn, "SELECT_FACTION").map((e) => e.data.event.faction)[0];
  const who = chosen && chosen !== "None" ? (chosen as FactionId) : undefined;
  const [pick, setPick] = useState<Optional<FactionId>>(who);
  // Another phone's choice replaces a pick not confirmed here: the screen shows what is saved, and Confirm isn't left offering the old pick.
  useEffect(() => setPick(who), [who]);
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <Choices label="Who takes the tactical action?" value={pick} onChange={(v) => setPick(v as FactionId)}
        options={Object.values(factions).filter((x): x is Faction => !!x).map((x) => ({ value: x.id as string, label: <Chip faction={x.id} factions={factions} short={short} small /> }))} />
      {pick && pick !== who ? <Button block disabled={w.pending} onClick={() => w.choose("zeu", [Events.SelectFactionEvent(pick)], `${short(pick)} takes the tactical action (Z'eu)`, active)}>Confirm: {short(pick)}</Button> : null}
      {who ? (
        <Rows>
          {ctx.tracks("PLANETS") ? <RowLink onClick={() => open({ kind: "claim", faction: who })} title={`${short(who)} takes a planet`} /> : null}
          {ctx.tracks("OBJECTIVES") ? <RowLink onClick={() => open({ kind: "score", faction: who, which: "secret", phase: "ACTION", tactical: true })} title={`${short(who)} scored a secret?`} /> : null}
        </Rows>
      ) : null}
    </div>
  );
}

// Overrule / Mathis Mathinus / Sins of the Father (the last two take any card): play another strategy card's primary; Strategize:
// its secondary (upstream: SELECT_SUB_COMPONENT, then that card's controls).
function CardFollowUp({ played, active, ctx }: { played: string; active: FactionId; ctx: Ctx }) {
  const { short, w, open } = ctx;
  const strategyCards = useStrategyCards();
  const currentTurn = useCurrentTurn();
  const options = useOptions();
  const sub = getLogEntries<SelectSubComponentData>(currentTurn, "SELECT_SUB_COMPONENT").map((e) => e.data.event.subComponent)[0];
  const card = sub && sub !== "None" ? (sub as StrategyCardId) : undefined;
  const any = played === "Mathis Mathinus" || played === "Sins of the Father";
  const cards = Object.values(strategyCards).filter((c): c is StrategyCard => !!c && (any || !c.used)).sort((a, b) => a.order - b.order);
  const secondary = played === "Strategize";
  if (!card) {
    return (
      <Rows label={secondary ? "Which card's secondary?" : "Which card's primary?"}>
        {cards.map((c) => <RowAction key={c.id} verb="Use" disabled={w.pending} title={<CardTag card={c} still />} label={`Use ${c.name}`}
          onClick={() => w.choose("card-choice", [Events.SelectSubComponentEvent(c.id)], `${short(active)} used ${c.name}'s ${secondary ? "secondary" : "primary"} (${played})`, active)} />)}
      </Rows>
    );
  }
  const c = strategyCards[card];
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <Rows><RowAction verb="Change" disabled={w.pending} title={c ? <CardTag card={c} still /> : card} label={`Change from ${card}`} detail={secondary ? c?.secondary : c?.primary}
        onClick={() => w.write([Events.SelectSubComponentEvent("None")], `${short(active)} changed the card (${played})`, active)} /></Rows>
      {!secondary ? <CardControls card={card} active={active} ctx={ctx} />
        : card === "Technology" && ctx.tracks("TECHS") ? <Rows><RowLink onClick={() => open({ kind: "research", faction: active })} title="Research a technology" /></Rows>
        : card === "Diplomacy" ? <PeaceAccords xxcha={active} ctx={ctx} /> : null}
      {!secondary && card === "Warfare" && options.expansions.includes("THUNDERS EDGE") ? (
        <Rows>
          {ctx.tracks("PLANETS") ? <RowLink onClick={() => open({ kind: "claim", faction: active })} title="Take a planet" /> : null}
          {ctx.tracks("OBJECTIVES") ? <RowLink onClick={() => open({ kind: "score", faction: active, which: "secret", phase: "ACTION", tactical: true })} title="Scored a secret?" /> : null}
        </Rows>
      ) : null}
    </div>
  );
}

// The Silver Flame: +1 point, or purge your home system (SilverFlame.tsx).
function SilverFlame({ active, ctx }: { active: FactionId; ctx: Ctx }) {
  const { short, w, factions } = ctx;
  const currentTurn = useCurrentTurn();
  const scored = getLogEntries<ScoreObjectiveData>(currentTurn, "SCORE_OBJECTIVE").some((e) => e.data.event.objective === "The Silver Flame");
  const home = factions[active] ? getFactionSystemId(factions[active]!) : undefined;
  const purged = getLogEntries<PurgeSystemData>(currentTurn, "PURGE_SYSTEM").some((e) => e.data.event.systemId === home);
  return (
    <Rows label="The Silver Flame">
      {!purged ? <RowAction verb={scored ? "Take back" : "Score"} disabled={w.pending} title="Roll 10 or more: +1 point"
        onClick={() => (scored ? w.write([Events.UnscoreObjectiveEvent(active, "The Silver Flame")], `${short(active)} took back The Silver Flame's point`, active)
          : w.choose("silver-flame", [Events.ScoreObjectiveEvent(active, "The Silver Flame")], `${short(active)} scored The Silver Flame`, active))} /> : null}
      {!scored && home ? <RowAction verb={purged ? "Take back" : "Purge"} disabled={w.pending} title="Otherwise: purge your home system"
        onClick={() => (purged ? w.write([Events.UnpurgeSystemEvent(home)], `${short(active)} took back purging their home system`, active)
          : w.choose("silver-flame", [Events.PurgeSystemEvent(home)], `${short(active)}'s home system was purged (The Silver Flame)`, active))} /> : null}
    </Rows>
  );
}

// Repeal Law: discard 1 law from play, with the same REPEAL_AGENDA the Table
// tab's law sheet sends (Laws.tsx "Repeal it"); this turn's repeal shows as done.
function RepealLaw({ active, ctx }: { active: FactionId; ctx: Ctx }) {
  const { w } = ctx;
  const agendas = useAgendas();
  const currentTurn = useCurrentTurn();
  const repealed = getLogEntries<RepealAgendaData>(currentTurn, "REPEAL_AGENDA").map((e) => e.data.event.agenda);
  const name = (id: AgendaId) => agendas[id]?.name ?? id;
  if (repealed.length) {
    return <p className={kit.sub} style={{ margin: 0 }}><b>{repealed.map((id) => `${name(id)} repealed`).join(", ")}.</b></p>;
  }
  const laws = Object.values(agendas).filter((a): a is Agenda => !!a && !!a.passed && a.type === "LAW" && !!a.target).sort((a, b) => a.name.localeCompare(b.name));
  if (!laws.length) return <p className={kit.sub} style={{ margin: 0 }}>No law is in effect.</p>;
  return (
    <Rows label="Which law is repealed?">
      {laws.map((a) => <RowAction key={a.id} verb="Repeal" disabled={w.pending} title={a.name} label={`Repeal ${a.name}`}
        onClick={() => w.choose("repeal-law", [Events.RepealAgendaEvent(a.id, a.target!)], `Law repealed: ${a.name}`, active)} />)}
    </Rows>
  );
}
