import type { ActionLog, Optional } from "../../util/types/types";

// How many cards had been taken in the splice when this one was, or undefined if it isn't a splice pick. The
// app knows whose pick it is by counting, so the same pick from two phones gives one player two cards and
// skips the next. A pick is a card turned up this turn, or a king's own technology taken instead of one.
export function splicePicks(turn: ActionLog, data: GameUpdateData): Optional<number> {
  const up = turn.flatMap((e) => (e.data.action === "REVEAL_TF_CARD" ? [e.data.event] : []));
  if (!up.length) return undefined;
  const king = data.action === "ADD_TECH" && /^(Antimatter|Wavelength) /.test(data.event.tech);
  const card = data.action === "GAIN_TF_CARD" && up.some((c) => tfCard(c).id === tfCard(data.event).id);
  if (!king && !card) return undefined;
  const type = data.action === "GAIN_TF_CARD" ? data.event.type : up[0]!.type;
  return turn.filter((e) => (e.data.action === "GAIN_TF_CARD" && e.data.event.type === type) || e.data.action === "ADD_TECH").length;
}

// The card a Twilight's Fall event names, and who has it. Ids don't repeat across the four kinds.
export function tfCard(event: object, gameData?: StoredGameData): { id: string; owner?: FactionId } {
  const { ability, genome, paradigm, upgrade } = event as Record<string, Optional<string>>;
  const [id, cards] = ability ? [ability, gameData?.abilities] : genome ? [genome, gameData?.genomes] : paradigm ? [paradigm, gameData?.paradigms] : [upgrade ?? "", gameData?.upgrades];
  return { id, owner: (cards as Optional<Record<string, { owner?: FactionId }>>)?.[id]?.owner };
}
