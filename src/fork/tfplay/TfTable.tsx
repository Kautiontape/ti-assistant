"use client";
// Twilight's Fall pieces of /play's other screens: the tyrant on the Table
// tab, the end of the status phase (into the edict phase, or straight to the
// next round without a tyrant), and the inaugural splice during setup.
import { useState } from "react";
import { useOptions, useTechs } from "../../context/dataHooks";
import { useOrderedFactionIds } from "../../context/gameDataHooks";
import { useGameState, useSpeaker, useTyrant } from "../../context/stateDataHooks";
import { Events } from "../../util/api/events";
import { getAntimatterForFaction, getWavelengthForFaction } from "../../util/techs";
import { Optional } from "../../util/types/types";
import type { Ctx } from "../play/ui";
import { Button, Chip, Choices, kit, RowAction, RowLink, Rows, Section, Swatch } from "../ui/kit";
import { ownedBy, TfCardsSheet } from "./TfCards";
import { INAUGURAL_KEEP, inauguralProgress, isTwilightsFall, TYPE_NAMES, type SpliceType } from "./tf";
import { useTfCards } from "./TfThings";

// With a tyrant, the token can be handed on at any time, as upstream's footer
// allows (Footer.tsx): to anyone but the speaker and the tyrant. A transfer, so it confirms.
export function TyrantCard({ ctx }: { ctx: Ctx }) {
  const options = useOptions();
  const tyrant = useTyrant();
  const speaker = useSpeaker();
  const order = useOrderedFactionIds("MAP");
  const [changing, setChanging] = useState(false);
  const [pick, setPick] = useState<Optional<FactionId>>();
  if (!isTwilightsFall(options)) return null;
  const { factions, short, w } = ctx;
  const stop = () => { setChanging(false); setPick(undefined); };
  return (
    <section className={kit.card} aria-label="Tyrant">
      <p className={kit.eyebrow}><span>Tyrant</span><span>Benediction token</span></p>
      {tyrant ? (
        <div className={kit.line}>
          <span className={kit.grow}><Chip faction={tyrant} factions={factions} short={short} /></span>
          <Button kind="quiet" disabled={w.pending} aria-label={changing ? "Keep the tyrant" : "Change the tyrant"} onClick={() => changing ? stop() : setChanging(true)}>{changing ? "Cancel" : "Change"}</Button>
        </div>
      ) : <p className={kit.sub}>Nobody holds the benediction token. Tyrannus&apos; primary gives it out.</p>}
      {tyrant && changing ? (
        <>
          <Choices label="Who gets the benediction token?" value={pick} onChange={(v) => setPick(v as FactionId)}
            options={order.map((id) => ({ value: id as string, disabled: id === speaker || id === tyrant, note: id === tyrant ? "tyrant" : id === speaker ? "speaker" : undefined, label: <Chip faction={id} factions={factions} short={short} small player={false} /> }))} />
          {pick ? (
            <>
              <p className={kit.confirm}>{short(tyrant)} gives {short(pick)} the benediction token, making them the tyrant?</p>
              <Button kind="primary" block disabled={w.pending} onClick={async () => { if (await w.write([Events.SetTyrantEvent(pick)], `${short(pick)} is the tyrant`, tyrant)) stop(); }}>Make {short(pick)} the tyrant</Button>
            </>
          ) : null}
        </>
      ) : null}
      <p className={kit.sub}>{tyrant ? "The tyrant resolves an edict in the edict phase." : "Without a tyrant, the round skips the edict phase."}</p>
    </section>
  );
}

// The status phase's last step. Upstream's StatusPhase.tsx: with a tyrant the
// edict phase follows; without one the next round starts, or the edict phase
// anyway. Locked like NowStatus's own buttons until an objective is revealed.
export function TfStatusFinish({ ctx, locked }: { ctx: Ctx; locked?: boolean }) {
  const { w, short } = ctx;
  const tyrant = useTyrant();
  const { round } = useGameState();
  if (tyrant) {
    return (
      <>
        <Button kind="primary" size="tall" block disabled={w.pending || locked} onClick={() => w.write([Events.AdvancePhaseEvent()], "The edict phase started")}>Start the edict phase</Button>
        <p className={kit.sub}>{short(tyrant)} is the tyrant and resolves an edict.</p>
      </>
    );
  }
  return (
    <>
      <p className={kit.sub}>Nobody is the tyrant, so there&apos;s no edict phase this round.</p>
      <Button kind="primary" size="tall" block disabled={w.pending || locked} onClick={() => w.write([Events.AdvancePhaseEvent(true)], `Round ${round + 1} started`)}>Start round {round + 1}</Button>
      <Button block disabled={w.pending || locked} onClick={() => w.write([Events.AdvancePhaseEvent()], "The edict phase started")}>Start the edict phase anyway</Button>
    </>
  );
}

// Setup step 13, the inaugural splice: after drafting, each player keeps 2
// abilities, 1 unit upgrade and 1 genome, or a King technology instead of any
// card (INAUGURAL_KEEP and inauguralProgress in tf.ts).
export function TfSetupCard({ ctx }: { ctx: Ctx }) {
  const options = useOptions();
  const techs = useTechs();
  const { byType } = useTfCards();
  const order = useOrderedFactionIds("SPEAKER");
  const [editing, setEditing] = useState<Optional<FactionId>>();
  if (!isTwilightsFall(options)) return null;
  const { factions, short, w } = ctx;
  const counts = (id: FactionId) => Object.fromEntries(ownedBy(byType, id).map((g) => [g.type, g.cards.length])) as Partial<Record<SpliceType, number>>;
  const kings = (id: FactionId) => [getAntimatterForFaction(id), getWavelengthForFaction(id)];
  const held = (id: FactionId) => kings(id).filter((t) => factions[id]?.techs?.[t]);
  const techName = (t: TechId) => techs[t]?.name ?? t;
  const progress = (id: FactionId) => inauguralProgress(counts(id), held(id).length);
  const done = order.filter((id) => progress(id).done).length;
  const types: SpliceType[] = ["ABILITY", "UNIT_UPGRADE", "GENOME"];
  const kingSection = (id: FactionId) => {
    const offered = kings(id).filter((t) => factions[id]?.techs?.[t] || !progress(id).done);
    return offered.length ? (
      <Section title="Or a King technology instead">
        <Rows>
          {offered.map((t) => factions[id]?.techs?.[t] ? (
            <RowAction key={t} verb="Take back" disabled={w.pending} title={techName(t)} detail="Taken instead of a card"
              onClick={() => w.write([Events.RemoveTechEvent(id, t)], `${short(id)} took back ${techName(t)}`, id)} />
          ) : (
            <RowAction key={t} verb="Take it" disabled={w.pending} title={techName(t)}
              onClick={() => w.write([Events.AddTechEvent(id, t)], `${short(id)} took ${techName(t)} instead of a card`, id)} />
          ))}
        </Rows>
      </Section>
    ) : null;
  };
  return (
    <section className={kit.card} aria-label="Inaugural splice">
      <p className={kit.eyebrow}><span>Inaugural splice</span><span className={kit.num}>{done} of {order.length}</span></p>
      <h2 className={kit.title}>Record each player&apos;s starting cards</h2>
      <p className={kit.sub}>Deal each player 3 abilities, 2 unit upgrades and 2 genomes. Each keeps one face down and passes the rest right until they have 3, 2 and 2. Then each keeps 2 abilities, 1 unit upgrade and 1 genome: record those. A player may take one of their King technologies instead of a card.</p>
      <Rows>
        {order.map((id) => {
          const c = counts(id);
          const detail = [...types.map((t) => `${c[t] ?? 0} of ${INAUGURAL_KEEP[t]} ${TYPE_NAMES[t][INAUGURAL_KEEP[t] === 1 ? "one" : "many"]}`), ...held(id).map((t) => `${techName(t)} instead`)].join(" · ");
          return (
            <RowLink key={id} onClick={() => setEditing(id)} lead={<Swatch faction={id} color={factions[id]?.color} />} title={short(id)} detail={detail} />
          );
        })}
      </Rows>
      {editing ? <TfCardsSheet faction={editing} ctx={ctx} close={() => setEditing(undefined)} types={types} limit={INAUGURAL_KEEP} discard title={`${short(editing)}'s starting cards`} extra={kingSection(editing)} /> : null}
    </section>
  );
}
