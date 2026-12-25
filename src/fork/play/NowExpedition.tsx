"use client";
// Thunder's Edge expedition (Shawn's list: "Thunder's Edge extras"): six slots,
// each committed to once on a player's turn; the first commit readies that
// player's breakthrough, and when all six are taken whoever committed most
// gets Thunder's Edge. Upstream's handler (src/util/model/commitToExpedition.ts)
// does all of that; this records who committed where, as upstream's
// ExpeditionSelector (src/components/Expedition/) does.
import { Fragment, useEffect, useRef, useState } from "react";
import { useCurrentTurn, useExpedition, useOptions, usePlanet } from "../../context/dataHooks";
import { useOrderedFactionIds } from "../../context/gameDataHooks";
import { getLatestExpedition, getNewOwner } from "../../util/actionLog";
import { Events } from "../../util/api/events";
import { Optional } from "../../util/types/types";
import type { Ctx } from "./ui";
import { Button, Chip, Choices, kit, RowAction, RowLink, Rows, Sheet as KitSheet } from "../ui/kit";

export const EXPEDITIONS: [ExpeditionId, string][] = [
  ["resources", "Resources"], ["influence", "Influence"], ["tradeGoods", "Trade goods"],
  ["actionCards", "Action cards"], ["secrets", "Secret objective"], ["techSkip", "Technology skip"],
];
const nameOf = (id: ExpeditionId) => EXPEDITIONS.find(([k]) => k === id)?.[1] ?? id;

export function useExpeditionOn() {
  const options = useOptions();
  return options.expansions.includes("THUNDERS EDGE") && !options.expansions.includes("TWILIGHTS FALL" as Expansion);
}

// Upstream's tie rule: the players with the most commits.
export function leaders(expedition: Expedition): FactionId[] {
  const count: Partial<Record<FactionId, number>> = {};
  for (const f of Object.values(expedition)) if (f) count[f] = (count[f] ?? 0) + 1;
  const max = Math.max(0, ...Object.values(count).map((n) => n ?? 0));
  return (Object.keys(count) as FactionId[]).filter((f) => count[f] === max);
}

// Every slot is taken, nobody is ahead and Thunder's Edge has no owner: the table still has to say who gets it.
const tieIn = (expedition: Expedition) => Object.keys(expedition).length >= 6 && leaders(expedition).length > 1;
export function useExpeditionTie() {
  const on = useExpeditionOn();
  const expedition = useExpedition();
  const owner = usePlanet("Thunder's Edge")?.owner;
  return on && !owner && tieIn(expedition);
}

export function ExpeditionButton({ active, ctx }: { active: FactionId; ctx: Ctx }) {
  const on = useExpeditionOn();
  const expedition = useExpedition();
  const currentTurn = useCurrentTurn();
  const tie = useExpeditionTie();
  if (!on) return null;
  if (tie) return <RowLink onClick={() => ctx.open({ kind: "expedition", faction: active })} title="Thunder's Edge expedition" detail="All 6 slots are taken and it's a tie: choose who gets Thunder's Edge" />;
  const taken = Object.keys(expedition).length;
  const latest = getLatestExpedition(currentTurn, active);
  const mine = latest && expedition[latest.expedition] === active ? latest : undefined;
  if (taken >= 6 && !mine) return null;
  return <RowLink onClick={() => ctx.open({ kind: "expedition", faction: active })} title="Thunder's Edge expedition" detail={mine ? `${ctx.short(active)} committed: ${nameOf(mine.expedition)}` : `${taken} of 6 slots taken`} />;
}

export function ExpeditionSheet({ faction, close, ctx }: { faction: FactionId; close: () => void; ctx: Ctx }) {
  const { factions, short, w } = ctx;
  const expedition = useExpedition();
  const currentTurn = useCurrentTurn();
  const thundersEdge = usePlanet("Thunder's Edge");
  // A Table-tab fix can move the slot to someone else this turn; the commit
  // stays in the log, so it is the player's own only while they still hold it.
  const latest = getLatestExpedition(currentTurn, faction);
  const mine = latest && expedition[latest.expedition] === faction ? latest : undefined;
  const complete = Object.keys(expedition).length >= 6;
  const tied = complete ? leaders(expedition) : [];
  const newOwner = getNewOwner(currentTurn, "Thunder's Edge");
  const asksTie = complete && tied.length > 1 && (!thundersEdge?.owner || !!newOwner);
  const commit = async (id: ExpeditionId) => {
    const events: GameUpdateData[] = [];
    if (mine) events.push(Events.CommitToExpeditionEvent(mine.expedition, undefined));
    events.push(Events.CommitToExpeditionEvent(id, faction));
    // The last slot can leave a tie: the window then stays, with the question who gets Thunder's Edge.
    const after: Expedition = { ...expedition, [id]: faction };
    if (mine) delete after[mine.expedition];
    const asks = tieIn(after) && !thundersEdge?.owner;
    if (await w.choose(["expedition", faction], events, `${short(faction)} committed to the ${nameOf(id)} expedition`, faction) && !asks) close();
  };
  const takeBack = async () => {
    if (!mine) return;
    if (await w.write([Events.CommitToExpeditionEvent(mine.expedition, undefined)], `${short(faction)} took back the ${nameOf(mine.expedition)} expedition`, faction)) close();
  };
  const give = async (to: FactionId) => {
    if (await w.choose("expedition-tie", [Events.ClaimPlanetEvent(to, "Thunder's Edge")], `${short(to)} took control of Thunder's Edge`, to)) close();
  };
  return (
    <KitSheet title="Thunder's Edge expedition" close={close}>
      <p className={kit.sub}>Pay the cost on the board; this records who committed where. A player's first commit readies their breakthrough. When all six are taken, whoever committed most gets Thunder's Edge.</p>
      {mine ? (
        <div className={kit.banner}>
          <span className={kit.grow}>{short(faction)} committed to <b>{nameOf(mine.expedition)}</b> this turn.</span>
          <Button size="small" disabled={w.pending} onClick={takeBack}>Take it back</Button>
        </div>
      ) : null}
      {/* Above the slots, which are all taken by then: below them it is off a phone's screen. */}
      {asksTie ? <TieBreak tied={tied} current={thundersEdge?.owner} give={give} ctx={ctx} /> : null}
      <Rows>
        {EXPEDITIONS.map(([id, label]) => {
          const who = expedition[id];
          return (
            <RowAction key={id} disabled={!!who || w.pending} onClick={() => commit(id)} title={label} verb={who ? "" : mine ? "Move here" : "Commit"}
              end={who ? <Chip faction={who} factions={factions} short={short} small player={false} /> : undefined} />
          );
        })}
      </Rows>
      {!asksTie && complete && thundersEdge?.owner ? <p className={kit.sub}>{short(thundersEdge.owner)} controls Thunder's Edge.</p> : null}
    </KitSheet>
  );
}

function TieBreak({ tied, current, give, ctx }: { tied: FactionId[]; current: Optional<FactionId>; give: (id: FactionId) => void; ctx: Ctx }) {
  const { factions, short, w } = ctx;
  // The holder is the planet's owner now, not this turn's first claim: the tie can be settled again.
  const [picked, setPicked] = useState<Optional<FactionId>>();
  const to = picked ?? current;
  // It appears with the last slot tapped, when a small phone has the window scrolled down.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollIntoView({ block: "center" }); }, []); // in braces: a new Chromium returns a promise, which React would call as the cleanup
  return (
    <div className={kit.section} ref={box}>
      <p className={kit.eyebrow}><span>Tied for the most</span></p>
      <Choices label="Who gets Thunder's Edge?" value={to} onChange={(v) => setPicked(v as FactionId)}
        options={tied.map((id) => ({ value: id as string, label: <Chip faction={id} factions={factions} short={short} small player={false} /> }))} />
      {to && to !== current ? (
        <>
          <p className={kit.confirm}>{short(to)} takes control of Thunder's Edge?</p>
          <Button kind="primary" block disabled={w.pending} onClick={() => give(to)}>Confirm</Button>
        </>
      ) : null}
    </div>
  );
}

// For the Table tab: who holds each slot. A slot recorded wrongly on an earlier
// turn can be fixed here on any turn (gap G10), as upstream's OtherPanel allows:
// tap it, choose who holds it or Open, confirm. Upstream's handler readies or
// locks breakthroughs. The planet goes to whoever is ahead only while nobody has it
// (seam S20); once it has an owner, the question says that it stays with them.
export function ExpeditionCard({ ctx }: { ctx: Ctx }) {
  const on = useExpeditionOn();
  const expedition = useExpedition();
  const [editing, setEditing] = useState<Optional<ExpeditionId>>();
  if (!on) return null;
  const taken = Object.keys(expedition).length;
  return (
    <section className={kit.card} aria-label="Expedition">
      <p className={kit.eyebrow}><span>Thunder's Edge expedition</span><span className={kit.num}>{taken} of 6</span></p>
      <Rows flush>
        {EXPEDITIONS.map(([id, label]) => {
          const who: Optional<FactionId> = expedition[id];
          return (
            <Fragment key={id}>
              <RowLink onClick={() => setEditing(editing === id ? undefined : id)} title={label}
                end={who ? <Chip faction={who} factions={ctx.factions} short={ctx.short} small player={false} /> : <span className={kit.sub}>Open</span>} />
              {editing === id ? <SlotFix key={`${id}:${who ?? OPEN}`} id={id} label={label} who={who} done={() => setEditing(undefined)} ctx={ctx} /> : null}
            </Fragment>
          );
        })}
      </Rows>
    </section>
  );
}

const OPEN = "open";

function SlotFix({ id, label, who, done, ctx }: { id: ExpeditionId; label: string; who: Optional<FactionId>; done: () => void; ctx: Ctx }) {
  const { factions, short, w } = ctx;
  const order = useOrderedFactionIds("MAP");
  const [to, setTo] = useState<string>(who ?? OPEN);
  const next = to === OPEN ? undefined : (to as FactionId);
  const changed = next !== who;
  const owner = usePlanet("Thunder's Edge")?.owner;
  const after: Expedition = { ...useExpedition(), [id]: next };
  const ahead = next && Object.keys(after).length >= 6 ? leaders(after) : [];
  const stays = owner && ahead.length === 1 && ahead[0] !== owner ? ` Thunder's Edge stays with ${short(owner)}. If it should be ${short(ahead[0]!)}'s, change it on their player sheet.` : "";
  const sentence = next
    ? who ? `Put ${short(next)} on the ${label} slot instead of ${short(who)}?` : `Put ${short(next)} on the open ${label} slot?`
    : `Clear the ${label} slot (${short(who)}'s)?`;
  const fix = async () => {
    const text = next ? `Fixed the expedition: ${short(next)} holds ${label}` : `Fixed the expedition: ${label} is open`;
    if (await w.write([Events.CommitToExpeditionEvent(id, next)], text, next ?? who)) done();
  };
  return (
    <div style={{ display: "grid", gap: 10, padding: "10px 6px 12px" }}>
      <Choices label={`Who holds ${label}?`} value={to} onChange={setTo}
        options={[
          ...order.map((f) => ({ value: f as string, name: short(f), label: <Chip faction={f} factions={factions} short={short} small player={false} /> })),
          { value: OPEN, name: "Open", label: "Open" },
        ]} />
      {changed ? (
        <>
          <p className={kit.confirm}>{sentence}{stays}</p>
          <Button kind="primary" block forOther={(next ?? who) !== ctx.seat} disabled={w.pending} onClick={fix}>Confirm</Button>
        </>
      ) : null}
    </div>
  );
}
