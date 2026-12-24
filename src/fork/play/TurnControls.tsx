"use client";
// The rest of upstream's turn controls (ActionPhase.tsx NextPlayerButtons,
// UnpassSection, the Pass section's Faunus and Prove Endurance): skip a turn,
// change the chosen action, take another action, Puppets on a String, Ral Nel's
// unpass, and the extras recorded when passing.
import { useState } from "react";
import { reaches } from "../actions/target";
import { useActionCard, useActionLog, useCurrentTurn, useLeader, usePlanets, useRelics, useStrategyCards } from "../../context/dataHooks";
import { getSelectedActionFromLog } from "../../util/api/data";
import { useObjectives } from "../../context/objectiveDataHooks";
import { useNewSpeaker } from "../../context/actionLogDataHooks";
import { useOrderedFactionIds } from "../../context/gameDataHooks";
import { usePassedFactionIds } from "../../context/factionDataHooks";
import { Events } from "../../util/api/events";
import { Optional } from "../../util/types/types";
import { useOpenCombat } from "./Combat";
import { secretsWarning } from "./logic";
import type { Ctx } from "./ui";
import { SecondariesCard } from "./NowCards";
import { useSpliceGuard } from "../tfplay/NowSplice";
import { Button, Chip, Choices, kit, RowAction, RowLink, Rows, Sheet as KitSheet, Switch } from "../ui/kit";

// Ending a turn can need the speaker first: Politics' primary picks a new one
// (upstream hides End Turn until then).
export function useEndTurnBlock(selected: Optional<string>) {
  const newSpeaker = useNewSpeaker();
  return selected === "Politics" && !newSpeaker ? "Choose the new speaker first (Politics)." : undefined;
}

// What every way of ending a turn (End turn, Go again, Puppets on a String) checks first: the open
// combat's result, the secondaries still unanswered, and an unfinished splice (tfall). `block` is what
// must be done before; `check(verb, before, go)` runs `go` now or after the question it asks; draw `node`.
export type TurnEnd = { block: Optional<string>; check: (verb: string, before: string, go: () => void) => void; node: React.ReactNode };
export function useTurnEnd(active: Optional<FactionId>, ctx: Ctx): TurnEnd {
  const { w, short, factions, open } = ctx;
  const selected = getSelectedActionFromLog(useCurrentTurn());
  const card = useStrategyCards()[selected as StrategyCardId];
  const block = useEndTurnBlock(selected);
  const combat = useOpenCombat();
  const spliceGuard = useSpliceGuard(active, selected, ctx);
  const log = useActionLog();
  const order = useOrderedFactionIds("SPEAKER");
  const [ask, setAsk] = useState<{ verb: string; before: string; go: () => void; turn: string }>();
  const turn = `${active}:${log.find((e) => e.data.action === "END_TURN" || e.data.action === "ADVANCE_PHASE")?.timestampMillis ?? ""}`; // this turn, not a later one
  // Who hasn't answered this turn's strategy card secondary (row 45).
  const unanswered = active && card ? order.filter((id) => id !== active && (factions[id]?.secondary ?? "PENDING") === "PENDING") : [];
  const line = unanswered.length === 1 ? `${short(unanswered[0])} hasn't answered the secondary`
    : `${new Intl.ListFormat("en", { type: "conjunction" }).format(unanswered.map((id) => short(id)))} haven't answered the secondary`;
  const last = (verb: string, before: string, go: () => void) => {
    if (combat) { open({ kind: "endCombat", before }); return; } // one opened while the ask was up
    if (!spliceGuard.check(verb, go)) go();
  };
  const check = (verb: string, before: string, go: () => void) => {
    // Soft: say who hasn't answered the secondary while it can still be marked for this card.
    if (!combat && unanswered.length) setAsk({ verb, before, go, turn });
    else last(verb, before, go);
  };
  const node = (
    <>
      {ask?.turn === turn && active && card ? (
        <KitSheet title={unanswered.length ? "Not everyone has answered" : "Everyone has answered"} close={() => setAsk(undefined)}>
          <p className={kit.confirm}>{unanswered.length ? `${line}. Mark them now, or carry on: an answer for ${card.name} can't be marked once the turn ends (only Undo brings it back).` : "Everyone has answered."}</p>
          <SecondariesCard card={card} active={active} ctx={ctx} />
          <Button kind="primary" size="tall" block disabled={w.pending || !!block} onClick={() => { setAsk(undefined); last(ask.verb, ask.before, ask.go); }}>{ask.verb}{unanswered.length ? " anyway" : ""}</Button>
          <Button block disabled={w.pending} onClick={() => setAsk(undefined)}>Cancel</Button>
        </KitSheet>
      ) : null}
      {spliceGuard.node}
    </>
  );
  return { block, check, node };
}

// Under the chosen action: change it, or end the turn differently.
export function OtherEndings({ active, selected, end, ctx }: { active: FactionId; selected: string; end: TurnEnd; ctx: Ctx }) {
  const { w, short, open } = ctx;
  const passed = usePassedFactionIds().filter((id) => id !== active);
  const puppets = useActionCard("Puppets on a String");
  const change = reaches(useActionLog(), "SELECT_ACTION") && selected !== "Pass"; // not once an Executive Order's agenda is resolved
  return (
    <Rows label="Other ways to end the turn">
      {change ? (
        <RowAction verb="Change" disabled={w.pending} title="Change the action" detail={`Undo choosing ${selected === "Tactical" || selected === "Component" ? `a ${selected.toLowerCase()} action` : selected}`}
          onClick={() => w.write([Events.UnselectActionEvent(selected as Action)], `${short(active)} changed their mind about ${selected}`, active)} />
      ) : null}
      {selected !== "Pass" ? (
        <RowAction verb="Go again" disabled={w.pending || !!end.block} title="Take another action" detail="This action is done; they take another before the next player"
          onClick={() => end.check("Go again", "they go again", () => w.write([Events.EndTurnEvent({ samePlayer: true })], `${short(active)} took another action`, active))} />
      ) : null}
      {puppets && passed.length ? <RowLink disabled={w.pending || !!end.block} onClick={() => end.check("End the turn", "the turn ends", () => open({ kind: "puppets", faction: active }))} title="Puppets on a String" detail="A passed player takes the next turn" /> : null}
    </Rows>
  );
}

export function SkipTurnSheet({ faction: id, close, ctx }: { faction: FactionId; close: () => void; ctx: Ctx }) {
  const { w, short } = ctx;
  return (
    <KitSheet title="Skip this turn?" close={close}>
      <p className={kit.confirm}>{short(id)} takes no action this turn, and play moves to the next player.</p>
      <Button kind="primary" block disabled={w.pending} onClick={async () => {
        if (await w.write([Events.EndTurnEvent({ skipTurn: true })], `${short(id)} skipped their turn`, id)) close();
      }}>Skip the turn</Button>
    </KitSheet>
  );
}

export function PuppetsSheet({ faction: id, close, ctx }: { faction: FactionId; close: () => void; ctx: Ctx }) {
  const { w, short, factions } = ctx;
  const passed = usePassedFactionIds().filter((p) => p !== id);
  // Checked when the sheet opened; another phone may have started a combat or undone the speaker since.
  const block = useEndTurnBlock(getSelectedActionFromLog(useCurrentTurn()));
  const combat = useOpenCombat();
  const end = async (p: FactionId) => {
    if (combat) { ctx.open({ kind: "endCombat", before: "the turn ends" }); return; }
    if (await w.write([Events.EndTurnEvent({ jumpToPlayer: p })], `${short(id)} ended their turn; ${short(p)} is next (Puppets on a String)`, id)) close();
  };
  return (
    <KitSheet title="Puppets on a String" close={close}>
      <p className={kit.sub}>{short(id)} ends their turn, and a player who has passed takes the next one.</p>
      {block ? <p className={kit.sub}>{block}</p> : null}
      <Rows>
        {passed.map((p) => (
          <RowAction key={p} verb="Their turn" disabled={w.pending || !!block} title={<Chip faction={p} factions={factions} short={short} small />} label={`${short(p)} takes the next turn`} onClick={() => end(p)} />
        ))}
      </Rows>
    </KitSheet>
  );
}

// When everyone has passed: Ral Nel's hero lets them take turns again.
export function UnpassButton({ ctx }: { ctx: Ctx }) {
  const hero = useLeader("Director Nel");
  if (!ctx.factions["Ral Nel Consortium"] || hero?.state !== "readied") return null;
  return (
    <Button block disabled={ctx.w.pending} onClick={() => ctx.w.write([Events.UnpassEvent("Ral Nel Consortium")], "Ral Nel unpassed (Director Nel)", "Ral Nel Consortium")}>
      Ral Nel unpasses (Director Nel)
    </Button>
  );
}

// Passing: the extras upstream records with it, then SELECT_ACTION Pass and END_TURN in one write.
export function PassSheet({ faction: id, close, ctx }: { faction: FactionId; close: () => void; ctx: Ctx }) {
  const { w, short } = ctx;
  const planets = usePlanets();
  const objectives = useObjectives();
  const passed = usePassedFactionIds();
  const all = useOrderedFactionIds("SPEAKER");
  const [prove, setProve] = useState(false);
  const [faunus, setFaunus] = useState<Optional<string>>();
  const [q, setQ] = useState("");
  // Prove Endurance: the last player to pass (upstream's canProveEndurance).
  const pe = objectives["Prove Endurance"];
  const last = all.length - 1 === passed.filter((p) => p !== id).length;
  const canProve = ctx.tracks("OBJECTIVES") && !!pe && last && !(pe.scorers ?? []).includes(id) && !(pe.type === "SECRET" && (pe.scorers ?? []).length > 0);
  const full = secretsWarning(objectives, useRelics(), id, short(id));
  // Faunus: when passing, take a non-home, non-legendary planet with no attachments (Faunus.tsx).
  const hasFaunus = ctx.tracks("PLANETS") && planets["Faunus"]?.owner === id;
  const faunusTargets = hasFaunus ? Object.values(planets).filter((p): p is Planet => !!p && !p.home && !p.attributes.includes("legendary") && !(p.attachments ?? []).length && p.owner !== id)
    .filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const combat = useOpenCombat();
  const spliceGuard = useSpliceGuard(id, getSelectedActionFromLog(useCurrentTurn()), ctx); // a splice they started (tfall)
  const pass = async (skipGuard?: boolean) => {
    if (combat) { ctx.open({ kind: "endCombat", before: "they pass" }); return; }
    if (!skipGuard && spliceGuard.check("Pass", () => pass(true))) return;
    const events: GameUpdateData[] = [Events.SelectActionEvent("Pass")];
    if (faunus) events.push(Events.ClaimPlanetEvent(id, faunus as PlanetId));
    if (prove && canProve) events.push(Events.ScoreObjectiveEvent(id, "Prove Endurance"));
    events.push(Events.EndTurnEvent({}));
    const extras = [faunus ? `took ${planets[faunus as PlanetId]?.name ?? faunus} with Faunus` : null, prove ? "scored Prove Endurance" : null].filter(Boolean);
    if (await w.write(events, `${short(id)} passed${extras.length ? ` and ${extras.join(" and ")}` : ""}`, id)) close();
  };
  return (
    <KitSheet title="Pass for the round?" close={close}>
      <p className={kit.confirm}>{short(id)} passes and takes no more turns this round.</p>
      {canProve ? <Switch label="Score Prove Endurance" detail="They're the last player to pass" checked={prove} onChange={setProve} /> : null}
      {canProve && pe?.type === "SECRET" && full ? <p className={kit.sub} role="note">{full}</p> : null}
      {hasFaunus ? (
        <div className={kit.section}>
          <p className={kit.sub}>Faunus: exhaust it to take control of a non-home, non-legendary planet with no units and no attachments.</p>
          <input className={kit.search} type="search" placeholder="Find a planet" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a planet for Faunus" />
          <Choices list label="Take a planet with Faunus?" value={faunus ?? "none"} onChange={(v) => setFaunus(v === "none" ? undefined : v)}
            options={[{ value: "none", label: "No planet" }, ...faunusTargets.slice(0, 30).map((p) => ({ value: p.id as string, label: p.name, note: p.owner ? `${short(p.owner)}'s` : undefined }))]} />
        </div>
      ) : null}
      <Button kind="primary" size="tall" block disabled={w.pending} onClick={() => pass()}>Pass</Button>
      {spliceGuard.node}
    </KitSheet>
  );
}
