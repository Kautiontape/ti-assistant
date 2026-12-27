"use client";
// Twilight's Fall components that record something after they're played, as
// upstream's main/phase/action/ComponentAction.tsx ComponentDetails does.
// Keyed by the played component's id, normalised as upstream sends it (NowComponent.tsx).
import { useState } from "react";
import { useCurrentTurn } from "../../context/dataHooks";
import { getLogEntries } from "../../util/actionLog";
import { Events } from "../../util/api/events";
import { Optional } from "../../util/types/types";
import type { Ctx } from "../play/ui";
import { Button, Choices, kit, RowAction, Rows, Swatch } from "../ui/kit";
import { SpliceButton } from "./NowSplice";
import { cardEvent, cardId, gainedIn, TYPE_NAMES, type SpliceType, type TfType } from "./tf";
import { TfCardsSheet } from "./TfCards";
import { TyrannusPrimary } from "./TfControls";
import { useTfCards } from "./TfThings";

type Counts = Partial<Record<TfType, number>>;
const SPLICED: TfType[] = ["ABILITY", "GENOME", "UNIT_UPGRADE"];

// The cards that only gain: what they let the player record, as upstream's
// <GainTFCard numToGain>. `any`: one card of any of the types (upstream's total: 1).
const GAINS: Record<string, { types: TfType[]; limit?: Counts; does: string; thing: string; needs?: AppSection; othersOnly?: boolean; name?: string }> = {
  // Card: "Choose a player. That player must give you 1 of their abilities."
  Coerce: { types: ["ABILITY"], limit: { ABILITY: 1 }, does: "takes 1 ability from another player", thing: "the ability", needs: "TECHS", othersOnly: true },
  Elevate: { types: ["PARADIGM"], limit: { PARADIGM: 1 }, does: "draws 1 paradigm", thing: "the paradigm", needs: "TECHS" },
  // Keyed by id since FIX-MISC (e48ca57): this paradigm's id has no apostrophe.
  "Eternitys End": { name: "Eternity's End", types: SPLICED, does: "searches the ability, genome or unit upgrade deck and gains 1 card", thing: "the card" },
  Evolve: { types: SPLICED, does: "draws 1 card from any splice deck", thing: "the card" },
  Irradiate: { types: ["UNIT_UPGRADE"], limit: { UNIT_UPGRADE: 1 }, does: "gains 1 unit upgrade of the unit type they chose", thing: "the unit upgrade" },
  "Brillance of the Hylar": { types: SPLICED, limit: { ABILITY: 1, GENOME: 1, UNIT_UPGRADE: 1 }, does: "draws 1 ability, 1 genome and 1 unit upgrade", thing: "the cards" },
  "Devour World": { types: ["ABILITY"], limit: { ABILITY: 1 }, does: "draws 1 ability", thing: "the ability" },
};

export const TF_COMPONENTS = new Set<string>(["Witching Hour", "Genophage", "Mutate", "Helix", ...Object.keys(GAINS)]);

export function TfComponentFollowUp({ played, active, ctx }: { played: string; active: FactionId; ctx: Ctx }) {
  const gains = GAINS[played];
  if (gains) return gains.needs && !ctx.tracks(gains.needs) ? null : <Gain played={played} active={active} ctx={ctx} />;
  switch (played) {
    case "Witching Hour":
      // A new speaker, then the benediction token to anyone but the tyrant and
      // the new speaker (upstream: <StrategicActions.Tyrannus.Primary allowSpeakerToBeTyrant />).
      // The card would let the new speaker take both tokens, but upstream's
      // SET_TYRANT refuses the speaker, so the tyrant choice waits for the speaker.
      return <TyrannusPrimary active={active} ctx={ctx} allowSpeakerToBeTyrant />;
    case "Genophage":
      return <Genophage active={active} ctx={ctx} />;
    case "Mutate":
      return <Mutate active={active} ctx={ctx} />;
    case "Helix":
      return <Helix active={active} ctx={ctx} />;
  }
  return null;
}

// What's been gained this turn, of these types, by name.
function useGained(active: FactionId, types: TfType[]) {
  const currentTurn = useCurrentTurn();
  const { name } = useTfCards();
  return gainedIn(currentTurn, active).filter((g) => types.includes(g.type)).map((g) => name(g.type, g.id));
}

// Discards recorded this turn (LOSE_TF_CARD), with who lost each.
function useDiscarded(type: TfType) {
  const currentTurn = useCurrentTurn();
  return getLogEntries<LoseTFCardData>(currentTurn, "LOSE_TF_CARD").map((e) => e.data.event)
    .filter((e) => e.type === type).map((e) => ({ owner: e.faction, id: cardId(e) }));
}

const recorded = (names: string[]) => (names.length ? `Recorded this turn: ${names.join(", ")}.` : "Nothing recorded yet.");

// A line saying what the card lets them record, and a button to the cards sheet.
function Gain({ played, active, ctx }: { played: string; active: FactionId; ctx: Ctx }) {
  const g = GAINS[played]!;
  const got = useGained(active, g.types);
  const [open, setOpen] = useState(false);
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <p className={kit.sub} style={{ margin: 0 }}>{ctx.short(active)} {g.does}. {recorded(got)}</p>
      <Button block onClick={() => setOpen(true)}>{got.length ? "Change" : "Record"} {g.thing}</Button>
      {open ? (
        <TfCardsSheet faction={active} ctx={ctx} close={() => setOpen(false)} types={g.types} limit={g.limit} othersOnly={g.othersOnly}
          title={`${ctx.short(active)}'s ${g.name ?? played}`} note={g.limit ? undefined : "One card of any of these types."} />
      ) : null}
    </div>
  );
}

// Card: "Discard 1 of your neighbors' genomes." Upstream offers any other
// player's genomes (DiscardTFCard other); so does this, as the map isn't read here.
function Genophage({ active, ctx }: { active: FactionId; ctx: Ctx }) {
  const { factions, short, w } = ctx;
  const { byType, name } = useTfCards();
  const [asking, setAsking] = useState<Optional<{ id: string; owner: FactionId }>>();
  const done = useDiscarded("GENOME").filter((d) => d.owner !== active);
  const held = Object.values(byType.GENOME).filter((c): c is NonNullable<typeof c> => !!c && !!c.owner && c.owner !== active)
    .sort((a, b) => short(a.owner).localeCompare(short(b.owner)) || a.name.localeCompare(b.name));
  const discard = async (d: { id: string; owner: FactionId }) => {
    if (await w.choose("genophage", [Events.LoseTFCardEvent(d.owner, cardEvent("GENOME", d.id), true)], `${short(active)} made ${short(d.owner)} discard ${name("GENOME", d.id)}`, active)) setAsking(undefined);
  };
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <p className={kit.sub} style={{ margin: 0 }}>{short(active)} discards 1 genome a neighbour holds. {recorded(done.map((d) => `${short(d.owner)}'s ${name("GENOME", d.id)}`))}</p>
      {done.length ? (
        <Rows>
          {done.map((d) => (
            <RowAction key={d.id} verb="Take it back" disabled={w.pending} lead={<Swatch faction={d.owner} color={factions[d.owner]?.color} />}
              title={name("GENOME", d.id)} detail={`Discarded from ${short(d.owner)}`}
              onClick={() => w.write([Events.GainTFCardEvent(d.owner, cardEvent("GENOME", d.id), true)], `${short(d.owner)} keeps ${name("GENOME", d.id)}`, active)} />
          ))}
        </Rows>
      ) : asking ? (
        <div style={{ display: "grid", gap: 8 }}>
          <p className={kit.confirm}>{short(active)} makes {short(asking.owner)} discard {name("GENOME", asking.id)}?</p>
          <div className={kit.buttons}>
            <Button kind="primary" disabled={w.pending} onClick={() => discard(asking)}>Discard it</Button>
            <Button onClick={() => setAsking(undefined)}>Cancel</Button>
          </div>
        </div>
      ) : held.length ? (
        <Rows label="Genomes other players hold">
          {held.map((c) => (
            <RowAction key={c.id} verb="Discard" disabled={w.pending} lead={<Swatch faction={c.owner!} color={factions[c.owner!]?.color} />}
              title={c.name} detail={`Held by ${short(c.owner)}`} onClick={() => setAsking({ id: c.id, owner: c.owner! })} />
          ))}
        </Rows>
      ) : <p className={kit.sub} style={{ margin: 0 }}>No other player holds a genome.</p>}
    </div>
  );
}

// Card: "Discard 1 of your abilities, then draw 1 ability."
function Mutate({ active, ctx }: { active: FactionId; ctx: Ctx }) {
  const { short, w } = ctx;
  const { byType, name } = useTfCards();
  const [open, setOpen] = useState(false);
  const done = useDiscarded("ABILITY").filter((d) => d.owner === active);
  const got = useGained(active, ["ABILITY"]);
  const mine = Object.values(byType.ABILITY).filter((c): c is NonNullable<typeof c> => !!c && c.owner === active).sort((a, b) => a.name.localeCompare(b.name));
  const ability = (id: string) => cardEvent("ABILITY", id);
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <p className={kit.sub} style={{ margin: 0 }}>
        {short(active)} discards 1 of their abilities, then draws 1 ability. {recorded(got)}
      </p>
      <Rows label={done.length ? "Discarded" : "Discard one of these"}>
        {done.length
          ? done.map((d) => (
            <RowAction key={d.id} verb="Take it back" disabled={w.pending} title={name("ABILITY", d.id)} detail="Discarded"
              onClick={() => w.write([Events.GainTFCardEvent(active, ability(d.id), true)], `${short(active)} keeps ${name("ABILITY", d.id)}`, active)} />
          ))
          : mine.map((c) => (
            <RowAction key={c.id} verb="Discard" disabled={w.pending} title={c.name}
              onClick={() => w.choose("mutate", [Events.LoseTFCardEvent(active, ability(c.id), true)], `${short(active)} discarded ${c.name}`, active)} />
          ))}
      </Rows>
      {done.length || !mine.length ? <Button block kind={got.length ? "secondary" : "primary"} onClick={() => setOpen(true)}>{got.length ? "Change" : "Record"} the ability drawn</Button> : null}
      {open ? <TfCardsSheet faction={active} ctx={ctx} close={() => setOpen(false)} types={["ABILITY"]} limit={{ ABILITY: 1 }} title={`${short(active)}'s Mutate`} /> : null}
    </div>
  );
}

// Card: "Initiate a splice of any type, including all players." As the Splice
// edict (NowEdict.tsx SpliceEdict): choose the type, then everyone takes part.
function Helix({ active, ctx }: { active: FactionId; ctx: Ctx }) {
  const currentTurn = useCurrentTurn();
  const started = getLogEntries<RevealTFCardData>(currentTurn, "REVEAL_TF_CARD")[0]?.data.event.type as Optional<SpliceType>;
  const [type, setType] = useState<SpliceType>(started ?? "ABILITY");
  const t = started ?? type;
  return (
    <div style={{ display: "grid", gap: 8 }}>
      {!started ? <Choices label="Splice type" value={type} onChange={setType} options={(SPLICED as SpliceType[]).map((v) => ({ value: v, label: cap(TYPE_NAMES[v].many) }))} /> : null}
      <SpliceButton type={t} initiator={active} allPlayers ctx={ctx} primary />
    </div>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
