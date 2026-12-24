import type { ActionLog, Optional } from "../../util/types/types";

// How many cards had been taken in the splice when this one was, or undefined if it isn't a splice pick. The
// app knows whose pick it is by counting, so the same pick from two phones gives one player two cards and
// skips the next. A pick is a card turned up this turn, or a king's own technology taken instead of one.
export function splicePicks(turn: ActionLog, data: GameUpdateData): Optional<number> {
  const up = turn.flatMap((e) => (e.data.action === "REVEAL_TF_CARD" ? [e.data.event] : []));
  if (!up.length) return undefined;
  const id = (c: object) => { const { type, ability, genome, paradigm, upgrade } = c as Record<string, string>; return `${type}:${ability ?? genome ?? paradigm ?? upgrade}`; };
  const king = data.action === "ADD_TECH" && /^(Antimatter|Wavelength) /.test(data.event.tech);
  const card = data.action === "GAIN_TF_CARD" && up.some((c) => id(c) === id(data.event));
  if (!king && !card) return undefined;
  const type = data.action === "GAIN_TF_CARD" ? data.event.type : up[0]!.type;
  return turn.filter((e) => (e.data.action === "GAIN_TF_CARD" && e.data.event.type === type) || e.data.action === "ADD_TECH").length;
}
