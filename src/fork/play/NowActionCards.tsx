"use client";
// Action cards played (Shawn's list: "action cards played", a new feature).
// Upstream's PLAY_ACTION_CARD handler logs any card and changes nothing
// (src/util/model/playActionCard.ts); the fork's actor field says who played it.
import { useState } from "react";
import { useActionCards, useActionLog } from "../../context/dataHooks";
import { getLogEntries } from "../../util/actionLog";
import { Events } from "../../util/api/events";
import { ActionLog, Optional } from "../../util/types/types";
import type { AgendaCardKind } from "./AgendaCards";
import { useAgendaData } from "./agendaData";
import { actorOf, RIDERS, TARGET_IS_PLAYER } from "./logic";
import type { Ctx } from "./ui";
import { Chip, Choices, kit, RowAction, RowLink, Rows, Sheet as KitSheet, Switch } from "../ui/kit";

// TARGET_IS_PLAYER (logic.ts): cards whose target is the player who played them.
// These need another player or a choice as the target. Assassinate Representative
// and Ancient Burial Sites are recorded on the agenda screen (AgendaCards.tsx); the
// rest stay on the table screen.
const NEEDS_TARGET = new Set(["Assassinate Representative", "Ancient Burial Sites", "Engineer", "Reverse", "Thieve"]);

// Riders, Sanction and Veto are recorded with upstream's own events (PLAY_RIDER,
// HIDE_AGENDA) by the agenda screen's sheets (AgendaCards.tsx); a plain
// PLAY_ACTION_CARD would change nothing. RIDERS' non-card entries match no card id.
const ownSheet = (id: string): Optional<AgendaCardKind> => (RIDERS.includes(id) ? "Riders" : id === "Veto" ? "Veto" : undefined);

const TIMING_GROUPS: [string, string[]][] = [
  ["During a tactical action", ["TACTICAL_ACTION"]],
  ["Agenda phase", ["AGENDA_PHASE", "AGENDA_PHASE_START"]],
  ["Other times", ["OTHER", "MULTIPLE", "PASSIVE", "STATUS_PHASE_END"]],
];

// Cards a player has played this game (ids): recorded plays, and action cards used as
// component actions. Plays carry the card's id; older games logged its display name.
export function playedActionCards(log: ActionLog, factionId: FactionId, cards: Partial<Record<ActionCardId, ActionCard>>) {
  const byName = new Map(Object.values(cards).filter((c): c is ActionCard => !!c).map((c) => [c.name, c.id]));
  const idOf = (s: string) => (cards[s as ActionCardId] ? (s as ActionCardId) : byName.get(s));
  const out: string[] = [];
  for (const e of [...log].reverse()) {
    const d = e.data as unknown as { action: string; event: { card?: string; target?: string; name?: string; factionId?: string } };
    if (d.action === "PLAY_ACTION_CARD" && d.event.card) {
      const actor = actorOf(e);
      const who = actor ? actor.as ?? actor.seat : TARGET_IS_PLAYER.has(idOf(d.event.card) ?? d.event.card) ? d.event.target : undefined;
      if (who === factionId) out.push(idOf(d.event.card) ?? d.event.card);
    }
    if (d.action === "PLAY_COMPONENT" && d.event.factionId === factionId && d.event.name && idOf(d.event.name)) out.push(idOf(d.event.name)!);
  }
  return out;
}

export function ActionCardButton({ ctx }: { ctx: Ctx }) {
  return <RowLink onClick={() => ctx.open({ kind: "actionCard" })} title="Played an action card?" detail="Record who played which card" />;
}

export function ActionCardSheet({ faction, close, ctx }: { faction?: FactionId; close: () => void; ctx: Ctx }) {
  const { factions, short, w, seat, helping } = ctx;
  const actionCards = useActionCards();
  const log = useActionLog();
  const d = useAgendaData();
  // When NowAgenda and ExecutiveOrder show BeforeVotingRows, whose Riders and Veto rows open the same sheets.
  // An Executive Order resolved this turn keeps its agenda in the turn with voting reset, as ExecutiveOrder.tsx checks.
  const beforeVoting = !!d.agenda && !d.state.votingStarted && !getLogEntries(d.currentTurn, "RESOLVE_AGENDA").length;
  const [who, setWho] = useState<Optional<FactionId>>(faction ?? helping ?? seat);
  // The player a card like Sabotage or Direct Hit was aimed at, kept in the event's target.
  const [aiming, setAiming] = useState(false);
  const [aimed, setAimed] = useState<Optional<FactionId>>();
  const [q, setQ] = useState("");
  const order = Object.values(factions).filter((f): f is Faction => !!f).sort((a, b) => a.order - b.order).map((f) => f.id);
  const cards = Object.values(actionCards).filter((c): c is ActionCard => !!c && c.timing !== "COMPONENT_ACTION" && !NEEDS_TARGET.has(c.id))
    .filter((c) => beforeVoting || !ownSheet(c.id))
    .filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));
  const record = async (card: ActionCard) => {
    if (!who) return;
    const on = TARGET_IS_PLAYER.has(card.id) ? undefined : aimed;
    const target = TARGET_IS_PLAYER.has(card.id) ? who : on ?? "None";
    if (await w.write([Events.PlayActionCardEvent(card.id, target)], `${short(who)} played ${card.name}${on ? ` on ${short(on)}` : ""}`, who)) close();
  };
  const recent = who ? playedActionCards(log, who, actionCards).slice(-3).reverse().map((id) => actionCards[id as ActionCardId]?.name ?? id) : [];
  return (
    <KitSheet title="Record an action card" close={close}>
      <Choices label="Who played it?" value={who} onChange={(v) => { setWho(v as FactionId); if (v === aimed) setAimed(undefined); }}
        options={order.map((id) => ({ value: id as string, label: <Chip faction={id} factions={factions} short={short} small player={false} /> }))} />
      <Switch label="Aimed at another player?" detail="So the log says who it hit" checked={aiming} onChange={(b) => { setAiming(b); if (!b) setAimed(undefined); }} />
      {aiming ? (
        <Choices label="Aimed at" value={aimed} onChange={(v) => setAimed(v === aimed ? undefined : (v as FactionId))}
          options={order.filter((id) => id !== who).map((id) => ({ value: id as string, label: <Chip faction={id} factions={factions} short={short} small player={false} /> }))} />
      ) : null}
      {who && recent.length ? <p className={kit.sub}>{short(who)} played earlier: {recent.join(", ")}</p> : null}
      <input className={kit.search} type="search" placeholder="Find the card" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find the card" />
      {TIMING_GROUPS.map(([label, timings]) => {
        const group = cards.filter((c) => timings.includes(c.timing));
        if (!group.length) return null;
        return (
          <div key={label} style={{ display: "grid", gap: 6 }}>
            <p className={kit.eyebrow}><span>{label}</span></p>
            <Rows>
              {group.map((c) => {
                const kind = ownSheet(c.id);
                return kind ? <RowLink key={c.id} onClick={() => ctx.open({ kind: "agendaCard", card: kind, faction: who, rider: kind === "Riders" ? c.id : undefined })} title={c.name} detail={c.description} />
                  : <RowAction key={c.id} verb="Record" disabled={w.pending || !who} onClick={() => record(c)} title={c.name} detail={c.description} />;
              })}
            </Rows>
          </div>
        );
      })}
      <p className={kit.sub}>
        Cards that are an ACTION are recorded as a component action. Assassinate Representative and Ancient Burial Sites name another player: record them on the agenda screen.
        {beforeVoting ? null : " Riders, Sanction and Veto are recorded on the agenda screen once an agenda is revealed, before voting starts."}
      </p>
    </KitSheet>
  );
}
