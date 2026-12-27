"use client";
// Changing a player's components by hand, as upstream's faction panel and
// promissory menu allow: leaders (ready, exhaust, unlock, purge), the
// breakthrough, technologies, planets, relics and alliances. Opened from a
// player's sheet. Each change is one write with upstream's own event.
import { useState } from "react";
import { useIntl } from "react-intl";
import { getFactions } from "../../../server/data/factions";
import { useCurrentTurn, useLeaders, useOptions, usePlanets, useRelics, useTechs } from "../../context/dataHooks";
import { useAllFactionAlliances } from "../../context/factionDataHooks";
import { Events } from "../../util/api/events";
import { buildMergeFunction } from "../../util/expansions";
import { Optional } from "../../util/types/types";
import type { Ctx } from "./ui";
import { Button, Chip, Choices, kit, RowAction, RowLink, Rows, Sheet as KitSheet } from "../ui/kit";

type Part = "leaders" | "techs" | "planets" | "relics" | "alliance";
const LEADER_ORDER = ["AGENT", "COMMANDER", "HERO"];
const cap = (s: string) => s[0] + s.slice(1).toLowerCase();
const PAST: Record<string, string> = { Ready: "readied", Exhaust: "exhausted", Unlock: "unlocked", Lock: "locked", Purge: "purged", Unpurge: "unpurged" };

// The changes a leader can take, from its type and state (FactionPanel.tsx).
function leaderMoves(l: Leader): { verb: string; to: LeaderState }[] {
  const state = l.state ?? (l.type === "AGENT" ? "readied" : "locked");
  if (state === "purged") return [{ verb: "Unpurge", to: "readied" }];
  if (l.type === "AGENT") return state === "exhausted" ? [{ verb: "Ready", to: "readied" }] : [{ verb: "Exhaust", to: "exhausted" }];
  if (state === "locked") return [{ verb: "Unlock", to: "readied" }];
  if (l.type === "HERO") return [{ verb: "Purge", to: "purged" }, { verb: "Lock", to: "locked" }];
  return [{ verb: "Lock", to: "locked" }];
}

export function PlayerEditSheet({ faction: id, close, ctx }: { faction: FactionId; close: () => void; ctx: Ctx }) {
  const { factions, short, w, open } = ctx;
  const leaders = useLeaders();
  const techs = useTechs();
  const planets = usePlanets();
  const relics = useRelics();
  const alliances = useAllFactionAlliances();
  const intl = useIntl();
  const options = useOptions();
  const [part, setPart] = useState<Optional<Part>>();
  const [holder, setHolder] = useState<Optional<string>>();
  const currentTurn = useCurrentTurn();
  const [giving, setGiving] = useState<Optional<RelicId>>();
  const [recipient, setRecipient] = useState<Optional<FactionId>>();
  const f = factions[id];
  if (!f) return null;
  const s = short(id);
  const write = (e: GameUpdateData, label: string) => w.write([e], label, id);

  const myLeaders = Object.values(leaders).filter((l): l is Leader => !!l && l.faction === id).sort((a, b) => LEADER_ORDER.indexOf(a.type) - LEADER_ORDER.indexOf(b.type));
  const myTechs = Object.keys(f.techs ?? {}).map((t) => techs[t as TechId]).filter((t): t is Tech => !!t).sort((a, b) => a.name.localeCompare(b.name));
  const myPlanets = Object.values(planets).filter((p): p is Planet => p?.owner === id).sort((a, b) => a.name.localeCompare(b.name));
  const myRelics = Object.values(relics).filter((r): r is Relic => !!r && r.owner === id);
  // The relic being given, read live: gone if it has left this player meanwhile.
  const gift = giving && relics[giving]?.owner === id ? relics[giving] : undefined;
  // Upstream's log folds a LOSE_RELIC into the same turn's GAIN_RELIC of that relic by that player (and the reverse),
  // so a give right after one of those couldn't be undone; it waits for the next turn instead.
  const gainedNow = !!gift && currentTurn.some((e) => e.data.action === "GAIN_RELIC" && e.data.event.faction === id && e.data.event.relic === gift.id);
  const lostNow = !!gift && !!recipient && currentTurn.some((e) => e.data.action === "LOSE_RELIC" && e.data.event.faction === recipient && e.data.event.relic === gift.id);
  const others = Object.values(factions).filter((x): x is Faction => !!x && x.id !== id).sort((a, b) => a.order - b.order).map((x) => x.id);
  // Who holds this player's Alliance: the other player whose alliances include it.
  const allianceHolder = others.find((o) => o !== "Mahact Gene-Sorcerers" && (alliances[o] ?? []).includes(id));
  const mahact = id === "Mahact Gene-Sorcerers";
  // Yin Ascendant (Yin's breakthrough, readied) lets Yin hold Alliances of factions not in the game.
  // The same list as upstream's OtherPanel: base or an enabled expansion, not in the game, not Mahact,
  // Firmament and Obsidian exclusive, omega-merged, by name.
  const yinAscendant = part === "alliance" && id === "Yin Brotherhood" && f.breakthrough?.state === "readied";
  const merge = buildMergeFunction(options.expansions);
  const absent = yinAscendant ? Object.values(getFactions(intl)).filter((x) =>
    !(factions.Obsidian && x.id === "Firmament") && !(factions.Firmament && x.id === "Obsidian") &&
    (x.expansion === "BASE" || options.expansions.includes(x.expansion)) && !factions[x.id] && x.id !== "Mahact Gene-Sorcerers",
  ).map((x) => merge(x)).sort((a, b) => (a.name > b.name ? 1 : -1)) : [];

  return (
    <KitSheet title={`${s}: change`} close={close}>
      {/* The sheet stays open for several changes and covers the toast, so the last change and its Undo show here. An error shows over the sheet. */}
      {w.toast && w.toast.tone !== "error" ? (
        <div className={kit.banner} role="note" aria-label="Last change">
          <span className={kit.grow}>{w.toast.text}</span>
          {w.toast.undo ? <Button size="small" disabled={w.pending} onClick={() => w.undoNewest()}>Undo</Button> : null}
        </div>
      ) : null}
      <Choices label={`What changed for ${s}?`} value={part} onChange={(v) => { setPart(v); setGiving(undefined); }}
        options={[
          ...(myLeaders.length ? [{ value: "leaders" as Part, label: "Leaders" }] : []),
          ...(ctx.tracks("TECHS") ? [{ value: "techs" as Part, label: "Technology" }] : []),
          ...(ctx.tracks("PLANETS") ? [{ value: "planets" as Part, label: "Planets" }] : []),
          ...(ctx.tracks("RELICS") ? [{ value: "relics" as Part, label: "Relics" }] : []),
          { value: "alliance", label: mahact ? "Fleet pool tokens" : "Alliance" },
        ]} />

      {part === "leaders" ? (
        <Rows label="Leaders">
          {myLeaders.flatMap((l) => leaderMoves(l).map((m) => (
            <RowAction key={`${l.id}-${m.verb}`} verb={m.verb} disabled={w.pending} title={l.name}
              detail={`${cap(l.type)} · ${cap(l.state ?? (l.type === "AGENT" ? "readied" : "locked"))}`}
              onClick={() => write(Events.UpdateLeaderStateEvent(l.id, m.to), `${s}: ${l.name} ${PAST[m.verb] ?? m.to}`)} />
          )))}
          {f.breakthrough?.name ? (
            <RowAction verb={!f.breakthrough.state || f.breakthrough.state === "locked" ? "Unlock" : "Lock"} disabled={w.pending} title={f.breakthrough.name}
              detail={`Breakthrough · ${cap(f.breakthrough.state ?? "locked")}`}
              onClick={() => {
                const to: ComponentState = !f.breakthrough?.state || f.breakthrough.state === "locked" ? "readied" : "locked";
                return write(Events.UpdateBreakthroughStateEvent(id, to), `${s}: ${f.breakthrough!.name} ${to === "readied" ? "unlocked" : "locked"}`);
              }} />
          ) : null}
        </Rows>
      ) : null}

      {part === "techs" ? (
        <>
          <Rows><RowLink onClick={() => open({ kind: "research", faction: id })} title="Add a technology" detail="Researched or gained" /></Rows>
          <Rows label="Technologies">
            {myTechs.map((t) => (
              <RowAction key={t.id} verb="Remove" disabled={w.pending} title={t.name}
                onClick={() => write(Events.RemoveTechEvent(id, t.id), `${s} lost ${t.name}`)} />
            ))}
          </Rows>
        </>
      ) : null}

      {part === "planets" ? (
        <>
          <Rows><RowLink onClick={() => open({ kind: "claim", faction: id, free: true })} title="Take control of a planet" detail="Any planet, from the board or from another player" /></Rows>
          <Rows label="Planets">
            {myPlanets.map((p) => (
              <RowAction key={p.id} verb="Lose" disabled={w.pending} title={p.name} end={<span className={kit.num}>{p.resources}/{p.influence}</span>}
                onClick={() => write(Events.UnclaimPlanetEvent(id, p.id), `${s} lost ${p.name}`)} />
            ))}
          </Rows>
        </>
      ) : null}

      {part === "relics" && !gift ? (
        <>
          <Rows><RowLink onClick={() => open({ kind: "relic", faction: id, fix: true })} title="Gain a relic" /></Rows>
          {myRelics.length ? (
            <Rows label="Relics">
              {myRelics.flatMap((r) => [
                <RowAction key={`${r.id}-purge`} verb={r.state === "purged" ? "Unpurge" : "Purge"} disabled={w.pending} title={r.name} detail={r.state === "purged" ? "Purged" : undefined}
                  onClick={() => write(r.state === "purged" ? Events.UnpurgeRelicEvent(r.id) : Events.PurgeRelicEvent(r.id), `${s} ${r.state === "purged" ? "unpurged" : "purged"} ${r.name}`)} />,
                <RowAction key={`${r.id}-lose`} verb="Lose" disabled={w.pending} title={r.name} detail="Gives it up"
                  onClick={() => write(Events.LoseRelicEvent(id, r.id), `${s} lost ${r.name}`)} />,
                ...(r.state === "purged" || !others.length ? [] : [
                  <RowAction key={`${r.id}-give`} verb="Give" disabled={w.pending} title={r.name}
                    onClick={() => { setGiving(r.id); setRecipient(undefined); }} />,
                ]),
              ])}
            </Rows>
          ) : <p className={kit.sub}>{s} has no relics.</p>}
        </>
      ) : null}

      {/* Giving a relic to another player is a transfer: one write, after a sentence that says who gains what (docs/ktn/design.md). */}
      {part === "relics" && gift ? (
        <div className={kit.section}>
          {gainedNow ? <p className={kit.confirm}>{s} gained {gift.name} this turn: undo that first, or give it next turn.</p> : (
            <Choices label={`Who gets ${gift.name}?`} value={recipient} onChange={setRecipient}
              options={others.map((o) => ({ value: o, label: <Chip faction={o} factions={factions} short={short} small /> }))} />
          )}
          {gainedNow || !recipient ? null : (
            <p className={kit.confirm}>
              {lostNow ? `${short(recipient)} lost ${gift.name} this turn: undo that first, or give it next turn.`
                : gift.id === "Shard of the Throne"
                ? `${s} gives ${short(recipient)} the Shard of the Throne, granting ${short(recipient)} +1 victory point (${s} loses 1)?`
                : `${s} gives ${short(recipient)} ${gift.name}?`}
            </p>
          )}
          <div className={kit.buttons}>
            {gainedNow || lostNow ? null : (
              <Button kind="primary" disabled={w.pending || !recipient} onClick={async () => {
                // Upstream's GAIN_RELIC only sets the new owner; LOSE_RELIC first takes it (and the Shard's point) from this player.
                if (await w.write([Events.LoseRelicEvent(id, gift.id), Events.GainRelicEvent(recipient!, gift.id)], `${s} gave ${gift.name} to ${short(recipient)}`, id)) setGiving(undefined);
              }}>Confirm</Button>
            )}
            <Button onClick={() => setGiving(undefined)}>Cancel</Button>
          </div>
        </div>
      ) : null}

      {part === "alliance" && !mahact ? (
        <div className={kit.section}>
          <Choices label={`Who holds ${s}'s Alliance?`} value={holder ?? allianceHolder ?? "nobody"} onChange={setHolder}
            options={[...others.filter((o) => o !== "Mahact Gene-Sorcerers").map((o) => ({ value: o as string, label: <Chip faction={o} factions={factions} short={short} small /> })), { value: "nobody", label: `Nobody: ${s} has it` }]} />
          {holder && holder !== (allianceHolder ?? "nobody") ? (
            <>
              <p className={kit.confirm}>{holder === "nobody" ? `${short(allianceHolder)} returns ${s}'s Alliance?` : `${s} gives their Alliance to ${short(holder)}${allianceHolder ? ` (from ${short(allianceHolder)})` : ""}?`}</p>
              <Button kind="primary" block disabled={w.pending} onClick={async () => {
                const e = holder === "nobody" ? Events.LoseAllianceEvent(allianceHolder!, id) : Events.GainAllianceEvent(holder as FactionId, id);
                if (await write(e, holder === "nobody" ? `${short(allianceHolder)} returned ${s}'s Alliance` : `${s} gave their Alliance to ${short(holder)}`)) setHolder(undefined);
              }}>Confirm</Button>
            </>
          ) : null}
          {absent.length ? (
            <Rows label="Yin Ascendant: alliances with factions not in the game">
              {absent.map((x) => {
                const has = (alliances[id] ?? []).includes(x.id);
                return (
                  <RowAction key={x.id} verb={has ? "Remove" : "Add"} disabled={w.pending} title={x.name}
                    label={`${has ? "Remove" : "Add"} ${x.name}'s Alliance`} detail={has ? "Yin has their alliance" : undefined}
                    onClick={() => write(has ? Events.LoseAllianceEvent(id, x.id) : Events.GainAllianceEvent(id, x.id), has ? `${s} returned ${x.name}'s Alliance` : `${s} took ${x.name}'s Alliance (Yin Ascendant)`)} />
                );
              })}
            </Rows>
          ) : null}
        </div>
      ) : null}

      {part === "alliance" && mahact ? (
        <Rows label="Fleet pool tokens">
          {others.map((o) => {
            const has = (alliances[id] ?? []).includes(o);
            return (
              <RowAction key={o} verb={has ? "Remove" : "Add"} disabled={w.pending} title={<Chip faction={o} factions={factions} short={short} small />}
                label={`${has ? "Remove" : "Add"} ${short(o)}'s token`} detail={has ? "Mahact has their commander's ability" : undefined}
                onClick={() => write(has ? Events.LoseAllianceEvent(id, o) : Events.GainAllianceEvent(id, o), has ? `Mahact returned ${short(o)}'s token` : `Mahact took ${short(o)}'s token into its fleet pool`)} />
            );
          })}
        </Rows>
      ) : null}

      <Button block onClick={close}>Done</Button>
    </KitSheet>
  );
}
