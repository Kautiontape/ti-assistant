"use client";
// The question every phone shows when a card on the table should perhaps go to another player with its point
// (src/fork/actions/handover.ts). The app never moves it: one tap here does, or says it stays.
import { useEffect, useMemo, useState } from "react";
import { useActionLog, useRelics } from "../../context/dataHooks";
import { useObjectives } from "../../context/objectiveDataHooks";
import { Events } from "../../util/api/events";
import { askText, handKey, keepLabel, openHandovers, ruleText, type OpenHandover } from "../actions/handover";
import { Button, kit } from "../ui/kit";
import type { Ctx } from "./ui";

export function HandoverCards({ ctx }: { ctx: Ctx }) {
  const log = useActionLog();
  const objectives = useObjectives();
  const relics = useRelics();
  const asked = useMemo(() => openHandovers(log, { objectives, relics }), [log, objectives, relics]);
  // The log keeps the name a player had (the Firmament once it is the Obsidian): nothing can be saved for one who isn't in the game.
  return <>{asked.filter((h) => ctx.factions[h.from] && ctx.factions[h.to]).map((h) => <HandoverCard key={handKey(h)} h={h} ctx={ctx} />)}</>;
}

// What moving the card saves, as the table's own ways to do it by hand do (NowStatus.tsx, PlayerEdit.tsx, Objectives.tsx).
function move(h: OpenHandover, from: FactionId, to: FactionId): GameUpdateData[] {
  if (h.card === "Support for the Throne") return [from === h.from ? Events.UnscoreObjectiveEvent(from, h.card, h.to) : Events.ScoreObjectiveEvent(to, h.card, h.to)];
  if (h.law) return [Events.UnscoreObjectiveEvent(from, h.card), Events.ScoreObjectiveEvent(to, h.card)];
  return [Events.LoseRelicEvent(from, "Shard of the Throne"), Events.GainRelicEvent(to, "Shard of the Throne")];
}

// A give is two saves, and between them every other phone shows that nobody has the card. "Not this time" there would
// stop the second one, so it waits until this phone has shown that for longer than a save can still be under way (SAVE_MS in useWrite.ts, twice).
const ON_ITS_WAY_MS = 45_000;

function HandoverCard({ h, ctx }: { h: OpenHandover; ctx: Ctx }) {
  const { short, line, w } = ctx;
  const from = short(h.from), to = short(h.to), support = h.card === "Support for the Throne";
  const step = ["hand-over", handKey(h)] as const;
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    setStuck(false);
    if (!h.half) return;
    const t = setTimeout(() => setStuck(true), ON_ITS_WAY_MS);
    return () => clearTimeout(t);
  }, [h.half]);
  const subject = ctx.subject(h.entry);
  const answer = async () => {
    const label = support ? `${from} returned Support for the Throne to ${to}` : `${from} gave ${h.card} to ${to}`;
    if (!(await w.choose(step, h.half ? move(h, h.from, h.to).slice(1) : move(h, h.from, h.to), label))) return;
    // Upstream drops a card's coming and its going in one turn from the log together, so then this has no line of its own
    // for Undo to take back: Undo in the message gives the card back to the player who had it.
    w.undoWith(move(h, h.to, h.from), `${from} has ${support ? `${to}'s Support for the Throne` : h.card} again`, undefined, undefined, undefined, step);
  };
  const keep = () => {
    const event: KeepCardEvent = { faction: h.from, card: h.card, to: h.to, ...(h.law ? { law: true } : {}), ...(h.half ? { nobody: true } : {}) };
    return w.choose(step, [{ action: "KEEP_CARD", event }], keepLabel(event, short));
  };
  return (
    <section className={kit.card} aria-label="Does a card change hands?">
      <p className={kit.eyebrow}><span>{subject ? `${short(subject)} ` : ""}{line(h.entry)}</span></p>
      <h2 className={kit.title}>{askText(h, short)}</h2>
      <p className={kit.sub}>{h.half ? `${from} gave it away, but it hasn't reached ${to} yet: nobody has it now.` : ruleText(h, short)}</p>
      <div className={kit.buttons}>
        <Button kind="primary" disabled={w.pending} onClick={answer}>{support ? "Give it back" : `Give it to ${to}`}</Button>
        {h.half && !stuck ? null : <Button disabled={w.pending} onClick={keep}>Not this time</Button>}
      </div>
    </section>
  );
}
