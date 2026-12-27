"use client";
// Strategy cards whose abilities change the game, during the action phase:
// Technology (research, for the player and for followers), Politics (the new
// speaker) and Imperial (scoring a public objective). Upstream's controls are in
// main/phase/action/StrategicActions/; the rest of each card happens on the board.
import { useEffect, useState } from "react";
import { useAttachments, useCurrentTurn, useOptions, usePlanets, useRelics, useTechs } from "../../context/dataHooks";
import { useOrderedFactionIds } from "../../context/gameDataHooks";
import { useObjectives } from "../../context/objectiveDataHooks";
import { useSpeaker } from "../../context/stateDataHooks";
import { getResearchAgreementFaction, getResearchedTechs, getSpliceParticipants } from "../../util/actionLog";
import { Events } from "../../util/api/events";
import { hasTech } from "../../util/api/techs";
import { applyAllPlanetAttachments } from "../../util/planets";
import { canResearchTech, getFactionPreReqs, sortTechsByPreReqAndExpansion } from "../../util/techs";
import { ActionLog, Optional } from "../../util/types/types";
import type { StepRef } from "../actions/steps";
import { scoredThisPhase } from "./logic";
import styles from "./play.module.scss";
import type { Ctx } from "./ui";
import { Button, Chip, Choices, Cite, kit, RowAction, RowLink, Rows, Sheet as KitSheet, Tag } from "../ui/kit";
import { TfCardControls, TF_CARDS_WITH_CONTROLS } from "../tfplay/TfControls";
import { followEvents, reopenEvents } from "../tfplay/tf";

const TECH_GROUPS: [TechType | "OTHER", string][] = [
  ["GREEN", "Biotic"], ["BLUE", "Propulsion"], ["YELLOW", "Cybernetic"], ["RED", "Warfare"], ["UPGRADE", "Unit upgrades"], ["OTHER", "Faction"],
];

// Upstream's getResearchableTechs (components/TechResearchSection), which isn't
// exported: not owned, not purged, not another faction's, not already researched
// this turn, and generic upgrades give way to the faction's own.
export function researchableTechs(currentTurn: ActionLog, techs: Partial<Record<TechId, Tech>>, faction: Optional<Faction>, factions: Ctx["factions"]) {
  if (!faction) return [];
  const replaces: TechId[] = [];
  const researched = getResearchedTechs(currentTurn, faction.id);
  const list = Object.values(techs).filter((tech): tech is Tech => {
    if (!tech || hasTech(faction, tech) || tech.state === "purged") return false;
    if ((faction.techs ?? {})[tech.id]?.state === "purged") return false;
    const owner = (tech as { faction?: FactionId }).faction;
    if (owner && !factions[owner]) return false;
    if (faction.id !== "Nekro Virus" && owner && owner !== faction.id) return false;
    if (researched.includes(tech.id)) return false;
    if (tech.type === "UPGRADE" && tech.replaces) replaces.push(tech.replaces);
    return true;
  });
  return faction.id === "Nekro Virus" ? list : list.filter((t) => !replaces.includes(t.id));
}

export const CARDS_WITH_CONTROLS = new Set<string>(["Technology", "Politics", "Imperial", ...TF_CARDS_WITH_CONTROLS]);

export function CardControls({ card, active, ctx }: { card: StrategyCardId; active: FactionId; ctx: Ctx }) {
  if (card === "Technology") return <TechnologyPrimary active={active} ctx={ctx} />;
  if (card === "Politics") return <PoliticsPrimary active={active} ctx={ctx} />;
  if (card === "Imperial") return <ImperialPrimary active={active} ctx={ctx} />;
  if (card === "Diplomacy") return <PeaceAccords xxcha={active} ctx={ctx} />;
  if (TF_CARDS_WITH_CONTROLS.has(card)) return <TfCardControls card={card} active={active} ctx={ctx} />;
  return null;
}

// Xxcha's Peace Accords: after resolving Diplomacy's primary or secondary, take
// control of 1 planet next to one they control (upstream's Diplomacy.tsx).
export function PeaceAccords({ xxcha, ctx }: { xxcha: FactionId; ctx: Ctx }) {
  if (xxcha !== "Xxcha Kingdom" || !ctx.factions[xxcha] || !ctx.tracks("PLANETS")) return null;
  return <Rows><RowLink onClick={() => ctx.open({ kind: "claim", faction: xxcha, peace: true })} title={`${ctx.short(xxcha)}: Peace Accords`} detail="Take control of a planet next to one they control" /></Rows>;
}

function TechnologyPrimary({ active, ctx }: { active: FactionId; ctx: Ctx }) {
  const { short, w, open } = ctx;
  const currentTurn = useCurrentTurn();
  const techs = useTechs();
  const researched = getResearchedTechs(currentTurn, active);
  if (active === "Nekro Virus") return <p className={kit.sub}>Nekro gains command tokens instead of researching.</p>;
  if (!ctx.tracks("TECHS")) return <p className={kit.sub}>This game doesn't track technologies.</p>;
  return (
    <div style={{ display: "grid", gap: 8 }}>
      {researched.map((id) => (
        <div key={id} className={kit.line}>
          <span className={kit.grow}><Cite thing={{ kind: "tech", id }}>{techs[id]?.name ?? id}</Cite> <span className={kit.sub}>researched</span></span>
          <Button size="small" disabled={w.pending} aria-label={`Take it back: ${techs[id]?.name ?? id}`}
            onClick={() => w.write([Events.RemoveTechEvent(active, id)], `${short(active)} took back ${techs[id]?.name ?? id}`, active)}>Take it back</Button>
        </div>
      ))}
      {researched.length < 2 ? (
        <Button kind={researched.length ? "secondary" : "primary"} block disabled={w.pending} onClick={() => open({ kind: "research", faction: active })}
          detail={researched.length ? "Costs 6 resources" : "The first is free"}>
          {researched.length ? "Research a second technology" : "Research a technology"}
        </Button>
      ) : null}
      {active === BRILLIANT ? <ResearchAgreements ctx={ctx} /> : null}
    </div>
  );
}

// Jol-Nar's Research Agreement (promissory): after Jol-Nar researches a
// non-faction technology, whoever holds the note gains it too. Upstream's
// ResearchAgreement in TechRow.tsx: AddTechEvent with researchAgreement, so it
// isn't counted as the holder's own research; taking it back removes it.
export function ResearchAgreements({ ctx }: { ctx: Ctx }) {
  const currentTurn = useCurrentTurn();
  const techs = useTechs();
  const order = useOrderedFactionIds("MAP");
  if (!ctx.factions[BRILLIANT] || !ctx.tracks("TECHS")) return null;
  const ids = getResearchedTechs(currentTurn, BRILLIANT).filter((id) => !(techs[id] as Optional<{ faction?: FactionId }>)?.faction);
  // Only rows with something to show: a holder, or someone who could still gain it.
  const rows = ids.map((id) => ({ id, holder: getResearchAgreementFaction(currentTurn, id), candidates: order.filter((f) => f !== BRILLIANT && !hasTech(ctx.factions[f], techs[id])) }))
    .filter((r) => r.holder || r.candidates.length);
  if (!rows.length) return null;
  return (
    <div style={{ display: "grid", gap: 8 }}>
      {rows.map((r) => <ResearchAgreement key={r.id} id={r.id} holder={r.holder} candidates={r.candidates} tech={techs[r.id]} ctx={ctx} />)}
      <p className={kit.sub}>Only if they hold Jol-Nar's Research Agreement.</p>
    </div>
  );
}

function ResearchAgreement({ id, holder, candidates, tech, ctx }: { id: TechId; holder: Optional<FactionId>; candidates: FactionId[]; tech: Optional<Tech>; ctx: Ctx }) {
  const { factions, short, w } = ctx;
  const name = tech?.name ?? id;
  const [pick, setPick] = useState<Optional<FactionId>>();
  useEffect(() => setPick(undefined), [holder]);
  if (holder) {
    return (
      <div className={kit.line}>
        <span className={kit.grow}>{short(holder)} gained <Cite thing={{ kind: "tech", id }}>{name}</Cite> <span className={kit.sub}>(Research Agreement)</span></span>
        <Button size="small" disabled={w.pending} aria-label={`${short(holder)} gives back ${name}`}
          onClick={() => w.write([Events.RemoveTechEvent(holder, id)], `${short(holder)} gave back ${name} (Research Agreement)`, holder)}>Take it back</Button>
      </div>
    );
  }
  return (
    <>
      <Choices label={`Research Agreement: who gains ${name}?`} value={pick} onChange={(v) => setPick(v as FactionId)}
        options={candidates.map((f) => ({ value: f as string, name: short(f), label: <Chip faction={f} factions={factions} short={short} small player={false} /> }))} />
      {pick ? (
        <Button kind="primary" block disabled={w.pending}
          onClick={() => w.choose(["research-agreement", id], [Events.AddTechEvent(pick, id, undefined, true)], `${short(pick)} gained ${name} (Research Agreement)`, pick)}>
          {short(pick)} gains {name}
        </Button>
      ) : null}
    </>
  );
}

// Politics: choose the new speaker, then confirm (it changes the turn order).
function PoliticsPrimary({ active, ctx }: { active: FactionId; ctx: Ctx }) {
  const { factions, short, w } = ctx;
  const currentTurn = useCurrentTurn();
  const speaker = useSpeaker();
  const order = useOrderedFactionIds("MAP");
  const change = currentTurn.find((e) => e.data.action === "SET_SPEAKER")?.data as Optional<{ event: { newSpeaker: FactionId; prevSpeaker?: FactionId } }>;
  const before = change?.event.prevSpeaker ?? speaker;
  const chosen = change?.event.newSpeaker;
  const [pick, setPick] = useState<Optional<FactionId>>(chosen);
  useEffect(() => setPick(chosen), [chosen]);
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <Choices label={chosen ? `New speaker: ${short(chosen)}` : "Who is the new speaker?"} value={pick} onChange={(v) => setPick(v as FactionId)}
        options={order.map((id) => ({ value: id as string, disabled: id === before, note: id === before ? "speaker" : undefined, label: <Chip faction={id} factions={factions} short={short} small player={false} /> }))} />
      {pick && pick !== chosen ? (
        <Button kind="primary" block disabled={w.pending} onClick={() => w.choose("politics-speaker", [Events.SetSpeakerEvent(pick)], `${short(pick)} is the new speaker`, active)}>
          Make {short(pick)} the speaker
        </Button>
      ) : null}
      {!chosen ? <p className={kit.sub}>Politics makes someone other than the current speaker the new speaker.</p> : <p className={kit.sub}>At the table: draw 2 action cards, then look at the top 2 agendas and put each on the top or bottom of the deck.</p>}
    </div>
  );
}

function ImperialPrimary({ active, ctx }: { active: FactionId; ctx: Ctx }) {
  const { short, open, w } = ctx;
  const currentTurn = useCurrentTurn();
  const objectives = useObjectives();
  const planets = usePlanets();
  const scored = scoredThisPhase(currentTurn, objectives, active).publics;
  const mecatol = planets["Mecatol Rex"]?.owner === active;
  return (
    <div style={{ display: "grid", gap: 8 }}>
      {ctx.tracks("OBJECTIVES") ? (
        <Button kind={scored.length ? "secondary" : "primary"} block disabled={w.pending} onClick={() => open({ kind: "score", faction: active, which: "public", anyPhase: true, step: "imperial" })}
          detail={scored.length ? "Change it" : "If they meet its requirements"}>
          {scored.length ? `Scored ${scored.map((id) => objectives[id]?.name ?? id).join(", ")}` : "Score a public objective"}
        </Button>
      ) : null}
      <p className={kit.sub}>
        {mecatol ? `${short(active)} controls Mecatol Rex, so the Imperial point was added when they played Imperial.` : `${short(active)} doesn't control Mecatol Rex, so they draw a secret objective instead of the Imperial point.`}
      </p>
    </div>
  );
}

// ---------- secondaries ----------

const BRILLIANT = "Universities of Jol-Nar" as FactionId;

// Everyone but the active player may follow the card's secondary. Anyone can
// record it for anyone (upstream's SecondaryCheck in main/phase/action/ActionPhase.tsx).
export function SecondariesCard({ card, active, ctx }: { card: StrategyCard; active: FactionId; ctx: Ctx }) {
  const { factions, short, w, open, seat } = ctx;
  const currentTurn = useCurrentTurn();
  const order = useOrderedFactionIds("SPEAKER", undefined, active).filter((id) => id !== active); // from the active player's left (rule 82.1)
  // Following a Twilight's Fall splice card also joins the splice (followEvents).
  const mark = (id: FactionId, state: "DONE" | "SKIPPED" | "PENDING") => w.write(state === "DONE" ? followEvents(card.id, id) : state === "PENDING" ? reopenEvents(card.id, id, getSpliceParticipants(currentTurn).includes(id)) : [Events.MarkSecondaryEvent(id, state)],
    state === "PENDING" ? `${short(id)}'s secondary is open again` : `${short(id)} ${state === "DONE" ? "followed" : "skipped"} ${card.name}`, id);
  const done = order.filter((id) => (factions[id]?.secondary ?? "PENDING") !== "PENDING").length;
  return (
    <section className={kit.card} aria-label="Secondaries">
      <p className={kit.eyebrow}><span>{card.name} secondary</span><span className={kit.num}>{done} of {order.length}</span></p>
      <ul className={styles.list}>
        {order.map((id) => {
          const state = factions[id]?.secondary ?? "PENDING";
          return (
            <li key={id}>
              <Chip faction={id} factions={factions} short={short} small player={false} />
              <span className={kit.grow} />
              {state === "PENDING" ? (
                <>
                  <Button size="small" forOther={id !== seat} disabled={w.pending}
                    onClick={() => (card.id === "Technology" && id !== "Nekro Virus" && ctx.tracks("TECHS") ? open({ kind: "research", faction: id, follow: true }) : mark(id, "DONE"))}>Follow</Button>
                  <Button size="small" disabled={w.pending} onClick={() => mark(id, "SKIPPED")}>Skip</Button>
                </>
              ) : (
                <>
                  {/* Jol-Nar's Brilliant: following Technology may resolve the primary, so a second technology. */}
                  {card.id === "Technology" && id === BRILLIANT && state === "DONE" && ctx.tracks("TECHS") && getResearchedTechs(currentTurn, id).length === 1 ? (
                    <Button size="small" forOther={id !== seat} disabled={w.pending} onClick={() => open({ kind: "research", faction: id })}>2nd tech</Button>
                  ) : null}
                  <Tag tone="done">{state === "DONE" ? "Followed" : "Skipped"}</Tag>
                  <Button kind="quiet" disabled={w.pending} aria-label={`${short(id)} ${state === "DONE" ? "followed" : "skipped"}; reopen`} onClick={() => mark(id, "PENDING")}>Change</Button>
                </>
              )}
            </li>
          );
        })}
      </ul>
      {card.id === "Technology" && active !== BRILLIANT && factions[BRILLIANT]?.secondary === "DONE" ? <ResearchAgreements ctx={ctx} /> : null}
      {card.id === "Diplomacy" && active !== "Xxcha Kingdom" ? <PeaceAccords xxcha="Xxcha Kingdom" ctx={ctx} /> : null}
      <p className={kit.sub}>Each player usually marks their own. Change opens one again.</p>
    </section>
  );
}

// ---------- research sheet ----------

// What a faction can research: a search box, then the technologies by colour,
// prerequisites at the end. Shared by ResearchSheet and setup's Rapid Mobilization sheet.
export function ResearchList({ faction: factionId, research, ctx }: { faction: FactionId; research: (tech: Tech) => void; ctx: Ctx }) {
  const { factions, w } = ctx;
  const currentTurn = useCurrentTurn();
  const techs = useTechs();
  const options = useOptions();
  const planets = usePlanets();
  const attachments = useAttachments();
  const relics = useRelics();
  const [q, setQ] = useState("");
  const faction = factions[factionId];
  const prereqs = getFactionPreReqs(faction, techs, options, applyAllPlanetAttachments(Object.values(planets).filter((p): p is Planet => !!p), attachments), relics);
  const owned = (id: TechId) => Object.values(factions).some((f) => !!f?.techs?.[id]);
  const list = researchableTechs(currentTurn, techs, faction, factions).filter((t) => !q || t.name.toLowerCase().includes(q.toLowerCase()));
  sortTechsByPreReqAndExpansion(list);
  return (
    <>
      <input className={kit.search} type="search" placeholder="Find a technology" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a technology" />
      {TECH_GROUPS.map(([type, label]) => {
        const group = list.filter((t) => t.type === type);
        if (!group.length) return null;
        return (
          <div key={type} style={{ display: "grid", gap: 6 }}>
            <p className={kit.eyebrow}><span>{label}</span></p>
            <Rows>
              {group.map((t) => {
                const ok = canResearchTech(t, options, prereqs, faction, owned(t.id), techs);
                return (
                  <RowAction key={t.id} verb="Research" disabled={w.pending} onClick={() => research(t)} title={t.name}
                    detail={!ok ? "Missing prerequisites" : undefined} end={<span className={kit.num}>{t.prereqs.map((p) => p[0]).join("") || "—"}</span>} />
                );
              })}
            </Rows>
          </div>
        );
      })}
      {!list.length ? <p className={kit.sub}>{q ? `No technology matches “${q}”.` : "Nothing left to research."}</p> : null}
    </>
  );
}

export function ResearchSheet({ faction: factionId, follow, step, close, ctx }: { faction: FactionId; follow?: boolean; step?: StepRef; close: () => void; ctx: Ctx }) {
  const { short, w } = ctx;
  // A follow says whose turn and card it answers as the sheet showed them when it opened, so a sheet
  // left open across End turn can't follow the next player's card (src/fork/server/guard.ts).
  const [opened] = useState(() => ({ ...w.seen(), follow: follow ? factionId : undefined }));
  // The follow goes first: if only it saves, the technology is still on the list to tap again. Once it's
  // saved, a tap records only the technology. (While a save runs the sheet stays as it was.)
  const done = !!follow && ctx.factions[factionId]?.secondary === "DONE";
  const [followed, setFollowed] = useState(done);
  if (!w.pending && done !== followed) setFollowed(done);
  const research = async (tech: Tech) => {
    const events: GameUpdateData[] = [Events.AddTechEvent(factionId, tech.id)];
    if (follow && !followed) events.unshift(Events.MarkSecondaryEvent(factionId, "DONE"));
    const label = follow && !followed ? `${short(factionId)} followed Technology and researched ${tech.name}` : `${short(factionId)} researched ${tech.name}`;
    if (await (step ? w.choose(step, events, label, factionId) : w.write(events, label, factionId, follow ? opened : undefined))) close();
  };
  return (
    <KitSheet title={follow ? `${short(factionId)} follows Technology` : `${short(factionId)} researches`} close={close}>
      {followed ? <p className={kit.sub}>{short(factionId)} is already marked as following. Pick the technology if it isn&apos;t recorded yet.</p>
        : follow ? <p className={kit.sub}>Following costs a strategy token and 4 resources on the board. Pick the technology, or follow without recording one.</p> : null}
      {follow && factionId === BRILLIANT ? <p className={kit.sub}>Brilliant: Jol-Nar may resolve the primary instead. After this one, "2nd tech" on their row records a second technology (6 resources on the board).</p> : null}
      <ResearchList faction={factionId} research={research} ctx={ctx} />
      {follow && !followed ? (
        <Button block disabled={w.pending}
          onClick={async () => { if (await w.write([Events.MarkSecondaryEvent(factionId, "DONE")], `${short(factionId)} followed Technology`, factionId, opened)) close(); }}>
          Follow without recording a technology
        </Button>
      ) : null}
    </KitSheet>
  );
}
