"use client";
// Now, setup phase: starting choices (technologies, Council Keleres' home
// system), Rapid Mobilization when that event is on, the speaker reveals two
// stage I objectives, then the game starts. Each player's starting units and
// technologies are listed, as upstream's StartingComponents shows them.
// When the game can start comes from upstream's setupPhaseComplete; the rest of
// setup happens on the board. Twilight's Fall home systems and starting units are TfSetupFactions'.
import { useEffect, useState } from "react";
import { setupPhaseComplete } from "../../../app/[locale]/game/[gameId]/main/phase/setup/SetupPhase";
import { useCurrentTurn, useLogEntries, useOptions, usePlanets, useTechs, useViewOnly } from "../../context/dataHooks";
import { useNumFactions } from "../../context/factionDataHooks";
import { useOrderedFactionIds } from "../../context/gameDataHooks";
import { useObjectives } from "../../context/objectiveDataHooks";
import { useSpeaker } from "../../context/stateDataHooks";
import { getClaimedPlanets, getResearchedTechs } from "../../util/actionLog";
import { useChangeOption } from "../../util/api/changeOption";
import { Events } from "../../util/api/events";
import { processMapString } from "../../util/map";
import { Optional } from "../../util/types/types";
import { rapidMobilizationPlanets, rapidMobilizationTechs, startingTechChoices } from "./logic";
import { ResearchList } from "./NowCards";
import { saved as isSaved } from "./saved";
import type { Ctx } from "./ui";
import { Button, Chip, Choices, kit, More, RowAction, RowLink, Rows, Sheet as KitSheet, Tag } from "../ui/kit";
import { TfSetupFactions } from "../tfplay/TfSetupFactions";

const TECH_TYPE: Record<string, string> = { GREEN: "Biotic", BLUE: "Propulsion", YELLOW: "Cybernetic", RED: "Warfare", UPGRADE: "Unit upgrade" };
// Upstream's unitOrder (StartingComponents.tsx) and its unit names (Strings.Units), lower-cased: [one, many].
// The fork adds Mech, which upstream's order lacks (it would sort first), after the infantry.
const UNIT_ORDER = ["Carrier", "Cruiser", "Destroyer", "Dreadnought", "Flagship", "War Sun", "Fighter", "Infantry", "Mech", "Space Dock", "PDS"];
const UNIT_NAME: Record<string, [string, string]> = {
  Carrier: ["carrier", "carriers"], Cruiser: ["cruiser", "cruisers"], Destroyer: ["destroyer", "destroyers"], Dreadnought: ["dreadnought", "dreadnoughts"],
  Fighter: ["fighter", "fighters"], Flagship: ["flagship", "flagships"], Infantry: ["infantry", "infantry"], Mech: ["mech", "mechs"],
  PDS: ["PDS", "PDS"], "Space Dock": ["space dock", "space docks"], "War Sun": ["war sun", "war suns"],
};
const unitName = (u: string, n: number) => (UNIT_NAME[u] ?? [u, u])[n === 1 ? 0 : 1];
// A faction's starting units in upstream's order, as [unit, count].
const startingUnits = (f: Optional<Faction>) => Object.entries(f?.startswith?.units ?? {})
  .filter((e): e is [string, number] => !!e[1]).sort((a, b) => UNIT_ORDER.indexOf(a[0]) - UNIT_ORDER.indexOf(b[0]));

function useRevealed() {
  return useLogEntries<RevealObjectiveData>("REVEAL_OBJECTIVE").map((e) => e.data.event.objective);
}

// What a faction still has to choose, or undefined when it has no choice.
function useChoice() {
  const techs = useTechs();
  const options = useOptions();
  const hideTechs = !!options.hide?.includes("TECHS");
  return (f: Optional<Faction>) => {
    if (!f) return undefined;
    const home = !!f.startswith?.planetchoice;
    const homeLeft = home && !(f.startswith?.planets ?? []).length;
    const tech = !hideTechs && !!f.startswith?.choice;
    if (!home && !tech) return undefined;
    const t = startingTechChoices(f, techs, options);
    return { home, homeLeft, tech, ...t, done: !homeLeft && (!tech || t.left === 0) };
  };
}

// Rapid Mobilization, read from this phase's log as upstream's
// RapidMobilization.tsx does: the planets each player took and the
// technologies they researched (n of them; the Nekro Virus gains command tokens instead).
function useRapid(ctx: Ctx) {
  const currentTurn = useCurrentTurn();
  const planets = usePlanets();
  const techs = useTechs();
  const trackPlanets = ctx.tracks("PLANETS");
  const trackTechs = ctx.tracks("TECHS");
  return (id: FactionId) => {
    const taken = getClaimedPlanets(currentTurn, id).map((c) => planets[c.planet]).filter((p): p is Planet => !!p);
    const researched = getResearchedTechs(currentTurn, id).map((t) => techs[t]).filter((t): t is Tech => !!t);
    const nekro = id === "Nekro Virus";
    const n = rapidMobilizationTechs(id);
    const left = !trackTechs || nekro ? 0 : Math.max(0, n - researched.length);
    return { taken, researched, nekro, n, left, trackPlanets, trackTechs, done: left === 0 && (!trackPlanets || taken.length > 0) };
  };
}

export default function NowSetup(ctx: Ctx) {
  const { factions, short, seat, w, open, gameId } = ctx;
  const options = useOptions();
  const order = useOrderedFactionIds("SPEAKER");
  const speaker = useSpeaker();
  const objectives = useObjectives();
  const revealed = useRevealed();
  const choiceOf = useChoice();
  const rapidOf = useRapid(ctx);
  const hideObjectives = !!options.hide?.includes("OBJECTIVES");
  const tf = options.expansions.includes("TWILIGHTS FALL");
  const seatFirst = [...order].sort((a, b) => Number(b === seat) - Number(a === seat));
  const choosers = seatFirst.filter((id) => choiceOf(factions[id]));
  // Shown only when the game tracks something the event records: planets or technologies.
  const rapid = !!options.events?.includes("Rapid Mobilization") && (ctx.tracks("PLANETS") || ctx.tracks("TECHS"));
  const rapidLeft = rapid ? seatFirst.filter((id) => !rapidOf(id).done) : [];
  const choicesLeft = choosers.filter((id) => !choiceOf(factions[id])?.done);
  const ready = setupPhaseComplete(factions, revealed, options);
  const speakerJob = speaker === seat ? "Your job as speaker" : `${short(speaker)}'s job as speaker`;
  const startNotes = [
    !ready && choicesLeft.length ? `Waiting on starting choices: ${choicesLeft.map(short).join(", ")}.` : null,
    !ready && !hideObjectives && revealed.length < 2 ? `Reveal ${2 - revealed.length} more stage I objective${revealed.length === 1 ? "" : "s"}.` : null,
    !ready && !hideObjectives && revealed.length > 2 ? `${revealed.length} stage I objectives are revealed; setup has 2, so take one back.` : null,
    rapidLeft.length ? `Rapid Mobilization not recorded yet for ${rapidLeft.map(short).join(", ")}.` : null,
  ].filter(Boolean);

  return (
    <>
      <section className={kit.card} aria-label="Setup">
        <p className={kit.eyebrow}><span>Setup</span></p>
        <h2 className={kit.title}>Set up the game</h2>
        <More title="On the board (not tracked)">
          <p className={kit.sub}>
            Build the galaxy and shuffle the decks. {tf ? "Everyone takes their starting units, planets and technologies." : "Everyone takes the starting units listed below, their home planets and starting technologies."}{" "}
            Each player draws 2 secret objectives and keeps 1, then the secret deck is reshuffled. Draw 5 stage I and 5 stage II objectives.
          </p>
        </More>
        <MapString ctx={ctx} />
      </section>

      {tf ? null : (
        <section className={kit.card} aria-label="Starting units">
          <p className={kit.eyebrow}><span>Starting units</span></p>
          <Rows flush>
            {seatFirst.map((id) => (
              <RowLink key={id} onClick={() => open({ kind: "starting", faction: id })} label={`${short(id)}: starting units`}
                title={<Chip faction={id} factions={factions} short={short} small />}
                detail={startingUnits(factions[id]).map(([u, n]) => `${n} ${unitName(u, n)}`).join(", ")} />
            ))}
          </Rows>
        </section>
      )}

      {choosers.length ? (
        <section className={kit.card} aria-label="Starting choices">
          <p className={kit.eyebrow}><span>Starting choices</span><span className={kit.num}>{choosers.length - choicesLeft.length} of {choosers.length}</span></p>
          <Rows flush>
            {choosers.map((id) => {
              const c = choiceOf(factions[id])!;
              const parts = [
                c.home ? (factions[id]?.startswith?.faction ? `${short(factions[id]?.startswith?.faction)} home system` : "Home system to choose") : null,
                c.tech ? (c.chosen.length ? c.chosen.map((t) => t.name).join(", ") : null) : null,
                c.tech && c.left ? `${c.left} technolog${c.left === 1 ? "y" : "ies"} to choose` : null,
              ].filter(Boolean);
              return (
                <RowLink key={id} onClick={() => open({ kind: "setupChoice", faction: id })} label={`${short(id)}: starting choices`}
                  title={<Chip faction={id} factions={factions} short={short} small />} detail={parts.join(" · ")}
                  end={c.done ? <Tag tone="done">Done</Tag> : <Tag tone="now">To choose</Tag>} />
              );
            })}
          </Rows>
        </section>
      ) : null}

      {rapid ? (
        <section className={kit.card} aria-label="Rapid Mobilization">
          <p className={kit.eyebrow}><span>Rapid Mobilization</span><span className={kit.num}>{seatFirst.length - rapidLeft.length} of {seatFirst.length}</span></p>
          <More title="On the board (not tracked)">
            <p className={kit.sub}>
              Put The Fracture into play. Each player places 1 infantry on each planet next to their home system, then a space dock on a planet they control,
              with their flagship and 3 fighters in its system. Each player's breakthrough is already readied.
            </p>
          </More>
          <Rows flush>
            {seatFirst.map((id) => {
              const r = rapidOf(id);
              const parts = [
                r.trackPlanets && r.taken.length ? r.taken.map((p) => p.name).join(", ") : null,
                r.trackTechs && r.nekro ? "Gains 3 command tokens (on the board)" : null,
                r.trackTechs && !r.nekro && r.researched.length ? r.researched.map((t) => t.name).join(", ") : null,
                r.left ? `${r.left} technolog${r.left === 1 ? "y" : "ies"} to research` : null,
              ].filter(Boolean);
              return (
                <RowLink key={id} onClick={() => open({ kind: "rapid", faction: id })} label={`${short(id)}: Rapid Mobilization`}
                  title={<Chip faction={id} factions={factions} short={short} small />} detail={parts.join(" · ")}
                  end={r.done ? <Tag tone="done">Done</Tag> : <Tag tone="now">To do</Tag>} />
              );
            })}
          </Rows>
        </section>
      ) : null}

      {hideObjectives ? null : (
        <section className={kit.card} aria-label="Stage I objectives">
          <p className={kit.eyebrow}><span>Stage I objectives</span><span className={kit.num}>{revealed.length} of 2</span></p>
          <p className={kit.sub}>{speakerJob}: reveal two stage I objectives.</p>
          {revealed.length ? (
            <Rows>
              {revealed.map((id) => (
                <RowAction key={id} verb="Take back" disabled={w.pending} title={objectives[id]?.name ?? id} detail={objectives[id]?.description}
                  onClick={() => w.write([Events.HideObjectiveEvent(id)], `Took back ${objectives[id]?.name ?? id}`, speaker)} />
              ))}
            </Rows>
          ) : null}
          {revealed.length < 2 ? (
            <Button block forOther={speaker !== seat} disabled={w.pending} onClick={() => open({ kind: "reveal", as: speaker })}>
              {speaker === seat ? "Reveal an objective" : `Reveal for ${short(speaker)}`}
            </Button>
          ) : null}
        </section>
      )}

      <TfSetupFactions ctx={ctx} />

      <section className={kit.card} aria-label="Start the game">
        {startNotes.length ? <p className={kit.sub}>{startNotes.join(" ")}</p> : null}
        <Button kind="primary" size="tall" block disabled={w.pending || !ready}
          onClick={() => w.write([Events.AdvancePhaseEvent()], "The game started")}>Start the game</Button>
      </section>
    </>
  );
}

// The galaxy's map string, which the Map tab draws (upstream's MapStringInput).
// It's a game option, saved through changeOption rather than the action log.
function MapString({ ctx }: { ctx: Ctx }) {
  const options = useOptions();
  const numFactions = useNumFactions();
  const changeOption = useChangeOption();
  const viewOnly = useViewOnly();
  const saved = options["map-string"] ?? "";
  // What's typed here. Until then the box shows the game's map, so one saved on another phone can't be
  // wiped from a box that was empty before it.
  const [draft, setDraft] = useState<string>();
  const [from, setFrom] = useState(saved); // the game's map when the typing began
  const changed = draft !== undefined && from !== saved && !!saved;
  const value = draft ?? saved;
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const typed = value.trim().replace(/\s+/g, " ");
  const valid = !typed || /^((([0-9]{1,4}((A|B)[0-5]?)?)|(P[1-8])|(-1))(\s+|$))+$/.test(typed);
  const save = async () => {
    if (viewOnly) return ctx.open({ kind: "unlock" });
    setBusy(true);
    try {
      // The map as drawn first: if only that saves, the box still differs and offers the save again.
      await isSaved(changeOption(ctx.gameId, "processed-map-string", typed ? processMapString(typed, options["map-style"], numFactions, options.expansions.includes("THUNDERS EDGE")) : ""));
      await isSaved(changeOption(ctx.gameId, "map-string", typed));
      setDraft(undefined);
      ctx.w.setToast({ id: Date.now(), text: typed ? "Map saved. The Map tab shows it." : "Map removed." });
    } catch {
      ctx.w.setToast({ id: Date.now(), text: "Map not saved. Check the connection and try again.", tone: "error" });
    }
    setAsking(false);
    setBusy(false);
  };
  return (
    <div className={kit.section}>
      <p className={kit.label}>Map string</p>
      <input className={kit.search} type="text" inputMode="text" autoCapitalize="characters" autoComplete="off" spellCheck={false} aria-label="Map string"
        placeholder="The tile numbers, from a map builder" value={value} onChange={(e) => { if (draft === undefined) setFrom(saved); setDraft(e.target.value); setAsking(false); }} />
      {!valid ? <p className={kit.sub} role="alert">That doesn't look like a map string: tile numbers separated by spaces.</p> : null}
      {typed === saved ? <p className={kit.sub}>{saved ? "The Map tab draws this map." : "Without one, the Map tab has no map to show."}</p>
        : typed ? (
          <>
            {changed && !busy ? <p className={kit.confirm}>Another phone saved a different map while you typed. Replace it with yours?</p> : null}
            <Button block disabled={busy || !valid} onClick={save}>{busy ? "Saving…" : changed ? "Replace the map" : "Save the map"}</Button>
            {changed && !busy ? <Button kind="quiet" block onClick={() => setDraft(undefined)}>Keep the saved map</Button> : null}
          </>
        )
        : asking ? (
          <>
            <p className={kit.confirm}>Remove the map for everyone?</p>
            <div className={kit.buttons}>
              <Button kind="primary" disabled={busy} onClick={save}>Remove it</Button>
              <Button disabled={busy} onClick={() => { setDraft(undefined); setAsking(false); }}>Keep it</Button>
            </div>
          </>
        ) : <Button block onClick={() => setAsking(true)}>Remove the map</Button>}
    </div>
  );
}

export function SetupChoiceSheet({ faction: id, close, ctx }: { faction: FactionId; close: () => void; ctx: Ctx }) {
  const { factions, short, w } = ctx;
  const choiceOf = useChoice();
  const f = factions[id];
  const c = choiceOf(f);
  const current = f?.startswith?.faction;
  const [home, setHome] = useState<Optional<string>>(current);
  // Another phone's choice replaces a pick not confirmed here: the screen shows what is saved, and Confirm isn't left offering the old pick.
  useEffect(() => setHome(current), [current]);
  if (!f || !c) return null;
  const homes = f.startswith?.planetchoice?.options ?? [];
  return (
    <KitSheet title={`${short(id)}: starting choices`} close={close}>
      {c.home ? (
        <div className={kit.section}>
          <Choices label="Which home system?" value={home} onChange={setHome}
            options={homes.map((h) => ({ value: h as string, label: `${short(h)}'s` }))} />
          {home && home !== current ? (
            <>
              <p className={kit.confirm}>{short(id)} takes the {short(home)} home system{current ? ` instead of the ${short(current)} one` : ""}?</p>
              <Button kind="primary" block disabled={w.pending}
                onClick={() => w.choose("keleres-home", [Events.ChooseSubFactionEvent("Council Keleres", home as SubFaction)], `${short(id)} took the ${short(home)} home system`, id)}>Confirm</Button>
            </>
          ) : null}
        </div>
      ) : null}
      {c.tech ? (
        <div className={kit.section}>
          <p className={kit.eyebrow}><span>Starting technologies</span>{c.left ? <span className={kit.num}>{c.left} to choose</span> : null}</p>
          {f.startswith?.choice?.description ? <p className={kit.sub}>{f.startswith.choice.description}</p> : null}
          {c.chosen.length ? (
            <Rows label="Chosen">
              {c.chosen.map((t) => (
                <RowAction key={t.id} verb="Take back" disabled={w.pending} title={t.name} detail={TECH_TYPE[t.type] ?? t.type}
                  onClick={() => w.write([Events.RemoveStartingTechEvent(id, t.id)], `${short(id)} took back ${t.name}`, id)} />
              ))}
            </Rows>
          ) : null}
          {c.left ? (
            <Rows label="Can choose">
              {c.choices.map((t) => (
                <RowAction key={t.id} verb="Choose" disabled={w.pending} title={t.name} detail={TECH_TYPE[t.type] ?? t.type}
                  onClick={() => (c.one ? w.choose(["starting-tech", id], [Events.ChooseStartingTechEvent(id, t.id)], `${short(id)} chose ${t.name}`, id)
                    : w.write([Events.ChooseStartingTechEvent(id, t.id)], `${short(id)} chose ${t.name}`, id))} />
              ))}
            </Rows>
          ) : c.chosen.length ? <p className={kit.sub}>All chosen. Take one back to change it.</p>
            : c.homeLeft ? <p className={kit.sub}>Choose the home system first: the technologies depend on it.</p> : null}
        </div>
      ) : null}
      <Button kind={c.done ? "primary" : "secondary"} block onClick={close}>Done</Button>
    </KitSheet>
  );
}

// One player's Rapid Mobilization: the planets they take (upstream's
// ClaimPlanetsSection with blockExploration: no exploring, no attachments) and
// the technologies they research (TechResearchSection with numTechs).
export function RapidSheet({ faction: id, close, ctx }: { faction: FactionId; close: () => void; ctx: Ctx }) {
  const { short, w } = ctx;
  const planets = usePlanets();
  const rapidOf = useRapid(ctx);
  const [q, setQ] = useState("");
  const r = rapidOf(id);
  const canTake = rapidMobilizationPlanets(planets).filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <KitSheet title={`${short(id)}: Rapid Mobilization`} close={close}>
      {r.trackPlanets ? (
        <div className={kit.section}>
          <p className={kit.eyebrow}><span>Planets</span></p>
          <p className={kit.sub}>The planets next to your home system (or the Creuss Gate / The Sorrow). They aren't explored.</p>
          {r.taken.length ? (
            <Rows label="Taken">
              {r.taken.map((p) => (
                <RowAction key={p.id} verb="Give back" disabled={w.pending} title={p.name}
                  onClick={() => w.write([Events.UnclaimPlanetEvent(id, p.id)], `${short(id)} gave back ${p.name}`, id)} />
              ))}
            </Rows>
          ) : null}
          <input className={kit.search} type="search" placeholder="Find a planet" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a planet" />
          {canTake.length ? (
            <Rows label="Can take">
              {canTake.map((p) => (
                <RowAction key={p.id} verb="Take" disabled={w.pending} title={p.name} end={<span className={kit.num}>{p.resources}/{p.influence}</span>}
                  onClick={() => w.write([Events.ClaimPlanetEvent(id, p.id)], `${short(id)} took control of ${p.name} (Rapid Mobilization)`, id)} />
              ))}
            </Rows>
          ) : <p className={kit.sub}>{q ? `No planet matches “${q}”.` : "No planets left to take."}</p>}
        </div>
      ) : null}
      {r.trackTechs ? (
        <div className={kit.section}>
          <p className={kit.eyebrow}><span>Technology</span>{r.left ? <span className={kit.num}>{r.left} to research</span> : null}</p>
          {r.nekro ? <p className={kit.sub}>Nekro Virus gains 3 command tokens instead (on the board).</p> : (
            <>
              {r.researched.length ? (
                <Rows label="Researched">
                  {r.researched.map((t) => (
                    <RowAction key={t.id} verb="Take back" disabled={w.pending} title={t.name}
                      onClick={() => w.write([Events.RemoveTechEvent(id, t.id)], `${short(id)} took back ${t.name}`, id)} />
                  ))}
                </Rows>
              ) : null}
              {r.left ? <ResearchList faction={id} ctx={ctx}
                research={(t) => w.write([Events.AddTechEvent(id, t.id)], `${short(id)} researched ${t.name} (Rapid Mobilization)`, id)} /> : null}
            </>
          )}
        </div>
      ) : null}
      <Button kind={r.done ? "primary" : "secondary"} block onClick={close}>Done</Button>
    </KitSheet>
  );
}

// One player's starting components, as upstream's StartingComponents lists
// them: units, technologies (the ones still to choose are under Starting
// choices), Crimson Rebellion's breakthrough and the home planets. Nothing here writes.
export function StartingSheet({ faction: id, close, ctx }: { faction: FactionId; close: () => void; ctx: Ctx }) {
  const { factions, short } = ctx;
  const techs = useTechs();
  const planets = usePlanets();
  const options = useOptions();
  const f = factions[id];
  if (!f) return null;
  const units = startingUnits(f);
  const t = startingTechChoices(f, techs, options);
  const homes = (f.startswith?.planets ?? []).map((p) => planets[p]?.name ?? p);
  const line = (k: string, name: React.ReactNode, end?: React.ReactNode) => (
    <p key={k} className={kit.line} style={{ justifyContent: "space-between", margin: 0, minHeight: 32 }}><span>{name}</span>{end}</p>
  );
  return (
    <KitSheet title={`${short(id)}: starting units`} close={close}>
      <div className={kit.section}>
        <p className={kit.eyebrow}><span>Units</span></p>
        {units.length ? units.map(([u, n]) => line(u, unitName(u, n).replace(/^./, (c) => c.toUpperCase()), <span className={kit.num}>{n}</span>))
          : <p className={kit.sub}>No starting units.</p>}
      </div>
      {ctx.tracks("TECHS") ? (
        <div className={kit.section}>
          <p className={kit.eyebrow}><span>Technologies</span></p>
          {t.chosen.map((x) => line(x.id, x.name, <span className={kit.sub}>{TECH_TYPE[x.type] ?? x.type}</span>))}
          {!t.chosen.length && !f.startswith?.choice ? <p className={kit.sub}>No starting technology.</p> : null}
          {t.left ? <p className={kit.sub}>Plus {t.left} to choose under Starting choices.</p> : null}
        </div>
      ) : null}
      {id === "Crimson Rebellion" && f.breakthrough?.name ? (
        <div className={kit.section}>
          <p className={kit.eyebrow}><span>Breakthrough</span></p>
          {line("breakthrough", f.breakthrough.name)}
        </div>
      ) : null}
      {homes.length && ctx.tracks("PLANETS") ? (
        <div className={kit.section}>
          <p className={kit.eyebrow}><span>Home planets</span></p>
          <p className={kit.sub}>{homes.join(", ")}</p>
        </div>
      ) : null}
      <Button kind="primary" block onClick={close}>Done</Button>
    </KitSheet>
  );
}
