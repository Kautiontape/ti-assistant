"use client";
// Setup in Twilight's Fall: each King plays from another faction's home system
// and with another's starting units (upstream's TFFactionSelect on the table
// screen). Writes upstream's ChooseTFFactionEvent; choosing again replaces the
// earlier choice, and choosing nothing clears it.
import { use, useState } from "react";
import { DatabaseFnsContext } from "../../context/contexts";
import { useOptions } from "../../context/dataHooks";
import { useNumFactions } from "../../context/factionDataHooks";
import { useOrderedFactionIds } from "../../context/gameDataHooks";
import { Events } from "../../util/api/events";
import { getMapString } from "../../util/options";
import { Optional } from "../../util/types/types";
import type { Ctx } from "../play/ui";
import { Chip, kit, RowAction, RowLink, Rows, Section, Sheet, Tag } from "../ui/kit";
import { isTwilightsFall } from "./tf";

type Kind = "Planet" | "Unit";
const FIELD = { Planet: "planetFaction", Unit: "unitFaction" } as const;
const WHAT: Record<Kind, string> = { Planet: "home system", Unit: "starting units" };

function useBaseFactions() {
  const db = use(DatabaseFnsContext);
  return (db.getBaseValue("factions") ?? {}) as Partial<Record<FactionId, BaseFaction>>;
}

// For NowSetup; nothing outside Twilight's Fall.
export function TfSetupFactions({ ctx }: { ctx: Ctx }) {
  const { factions, short, seat } = ctx;
  const options = useOptions();
  const numFactions = useNumFactions();
  const order = useOrderedFactionIds("SPEAKER");
  const base = useBaseFactions();
  const [editing, setEditing] = useState<Optional<{ faction: FactionId; kind: Kind }>>();
  if (!isTwilightsFall(options)) return null;
  // Upstream hides the home system choice when planets aren't tracked and there's no map.
  const kinds: Kind[] = options.hide?.includes("PLANETS") && !getMapString(options, numFactions) ? ["Unit"] : ["Planet", "Unit"];
  const kings = [...order].sort((a, b) => Number(b === seat) - Number(a === seat));
  const chosen = kings.reduce((n, id) => n + kinds.filter((k) => factions[id]?.startswith?.[FIELD[k]]).length, 0);
  const nameOf = (id: Optional<FactionId>) => (id ? base[id]?.name ?? id : undefined);
  return (
    <section className={kit.card} aria-label="Home systems and starting units">
      <p className={kit.eyebrow}><span>Home systems and starting units</span><span className={kit.num}>{chosen} of {kings.length * kinds.length}</span></p>
      <p className={kit.sub}>Each King plays from another faction&apos;s {kinds.length === 2 ? "home system and with its starting units" : "starting units"}. A Twilight&apos;s Fall draft sets them for you.</p>
      {kings.map((id) => (
        <div key={id} className={kit.section}>
          <Chip faction={id} factions={factions} short={short} small />
          <Rows label={short(id)}>
            {kinds.map((k) => {
              const picked = factions[id]?.startswith?.[FIELD[k]];
              return (
                <RowLink key={k} onClick={() => setEditing({ faction: id, kind: k })} label={`${short(id)}: ${WHAT[k]}${picked ? `, ${nameOf(picked)}` : ""}`}
                  title={k === "Planet" ? "Home system" : "Starting units"} detail={nameOf(picked)}
                  end={picked ? null : <Tag tone="now">To choose</Tag>} />
              );
            })}
          </Rows>
        </div>
      ))}
      {editing ? <TfSetupFactionSheet {...editing} ctx={ctx} close={() => setEditing(undefined)} /> : null}
    </section>
  );
}

// One King's home system or starting units: the current one (with Clear) and
// the factions still free to choose, by upstream's filter.
function TfSetupFactionSheet({ faction, kind, ctx, close }: { faction: FactionId; kind: Kind; ctx: Ctx; close: () => void }) {
  const { factions, short, w } = ctx;
  const options = useOptions();
  const base = useBaseFactions();
  const [q, setQ] = useState("");
  const current = factions[faction]?.startswith?.[FIELD[kind]];
  const taken = new Set<FactionId>();
  for (const f of Object.values(factions)) {
    if (f?.startswith?.planetFaction) taken.add(f.startswith.planetFaction);
    if (f?.startswith?.unitFaction) taken.add(f.startswith.unitFaction);
  }
  const pool = Object.values(base)
    .filter((f): f is BaseFaction => !!f && !f.locked && !taken.has(f.id) && f.expansion !== "TWILIGHTS FALL"
      && !(f.id === "Council Keleres" && kind === "Planet")
      && (!f.expansion || f.expansion === "BASE" || options.expansions.includes(f.expansion))
      && (!q || f.name.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => a.name.localeCompare(b.name));
  const name = (id: FactionId) => base[id]?.name ?? id;
  // A choice over an earlier one clears it first: upstream's handler deletes the
  // earlier log entry instead of replacing it, so the new choice gets its own.
  const choose = async (id: FactionId) => {
    const events = [...(current ? [Events.ChooseTFFactionEvent(faction, undefined, kind)] : []), Events.ChooseTFFactionEvent(faction, id, kind)];
    // Undo removes only the new choice (the clear already deleted the old one).
    const text = current ? `${short(faction)} now uses the ${name(id)} ${WHAT[kind]}` : `${short(faction)} uses the ${name(id)} ${WHAT[kind]}`;
    if (await w.choose(["tf-setup-choice", `${faction}:${kind}`], events, text, faction)) close();
  };
  return (
    <Sheet title={`${short(faction)}'s ${WHAT[kind]}`} close={close}>
      {current ? (
        <Section title="Chosen">
          <Rows>
            <RowAction verb="Clear" disabled={w.pending} title={name(current)}
              onClick={() => w.write([Events.ChooseTFFactionEvent(faction, undefined, kind)], `${short(faction)}'s ${WHAT[kind]} cleared`, faction)} />
          </Rows>
        </Section>
      ) : null}
      <Section title={current ? "Change to" : "Choose a faction"}>
        <input className={kit.search} type="search" placeholder="Find a faction" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a faction" />
        <Rows>
          {pool.map((f) => (
            <RowAction key={f.id} verb="Choose" disabled={w.pending} onClick={() => choose(f.id)} title={f.name} />
          ))}
        </Rows>
        {pool.length ? null : <p className={kit.sub}>{q ? "No free faction by that name." : "Every faction is taken."}</p>}
      </Section>
    </Sheet>
  );
}
