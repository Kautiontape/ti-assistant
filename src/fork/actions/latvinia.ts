// Book of Latvinia as a component action (seam S23): "Purge this card; if you control planets that have all 4 types of
// technology specialties, gain 1 victory point. Otherwise, gain the speaker token." Upstream's PlayComponentHandler
// purges a relic and returns before the code for this, so it gave neither.
//
// What the card gives is worked out once, when it is used, and written into its log entry: `scored` for the point,
// upstream's own `prevFaction` (the speaker before) for the token. Everything after that (the save, Undo, "Take it
// back", a replay of the log) does what the entry says and never works it out again. So an entry from before this,
// which says neither, still only purges the card: no finished or running game changes.
import { createIntl, createIntlCache } from "react-intl";
import { buildAttachments, buildPlanets } from "../../data/GameData";
import { SetSpeakerHandler } from "../../util/model/setSpeaker";
import { applyAllPlanetAttachments } from "../../util/planets";
import type { ActionLog } from "../../util/types/types";

const BOOK = "Book of Latvinia";

// Called where a use is saved: by the server (the dataUpdate route), and by /play for its own screen until the
// answer is in. Whatever the request says it gives is replaced.
export function markLatvinia(gameData: StoredGameData, data: GameUpdateData) {
  if (data.action !== "PLAY_COMPONENT" || data.event.name !== BOOK) return;
  const event = data.event;
  delete event.scored;
  delete event.prevFaction;
  // A game that doesn't track planets can't tell which of the two it is; the turn card says to add it by hand.
  if (gameData.options.hide?.includes("PLANETS")) return;
  // Used already (upstream's pages don't say what they showed, so the server takes the same use from two of them), or for a player who isn't in this game.
  if (gameData.relics?.[BOOK]?.state === "purged" || !gameData.factions[event.factionId]) return;
  const intl = createIntl({ locale: "en" }, createIntlCache());
  const mine = Object.values(buildPlanets(gameData, intl)).filter((p) => p.owner === event.factionId);
  const skips = applyAllPlanetAttachments(mine, buildAttachments(gameData, intl)).flatMap((p) => p.attributes.filter((a) => a.endsWith("-skip")));
  if (new Set(skips).size === 4) event.scored = true;
  else event.prevFaction = gameData.state.speaker;
}

// The point is the "Book of Latvinia" objective's, as upstream has it.
const scorers = (gameData: StoredGameData) => gameData.objectives?.[BOOK]?.scorers ?? [];
const speaker = (gameData: StoredGameData, newSpeaker: FactionId) => new SetSpeakerHandler(gameData, { action: "SET_SPEAKER", event: { newSpeaker } }).getUpdates();

export function latviniaGives(gameData: StoredGameData, event: PlayComponentEvent): Record<string, any> {
  if (event.name !== BOOK) return {};
  if (event.scored) return { [`objectives.${BOOK}.scorers`]: [...scorers(gameData), event.factionId] };
  return event.prevFaction ? speaker(gameData, event.factionId) : {};
}

// Undo sends the entry itself. "Take it back" names only the card: what it gave is in this turn's newest use of it.
export function latviniaTakesBack(gameData: StoredGameData, event: PlayComponentEvent): Record<string, any> {
  if (event.name !== BOOK) return {};
  const use = (gameData.actionLog as ActionLog | undefined)?.find(({ data: d }) => d.action === "PLAY_COMPONENT" && d.event.name === BOOK)?.data as PlayComponentData | undefined;
  const { factionId, scored, prevFaction } = event.scored || event.prevFaction ? event : use?.event ?? event;
  if (scored) {
    const left = [...scorers(gameData)];
    const at = left.lastIndexOf(factionId);
    if (at >= 0) left.splice(at, 1);
    return { [`objectives.${BOOK}.scorers`]: left };
  }
  return prevFaction ? speaker(gameData, prevFaction) : {};
}
