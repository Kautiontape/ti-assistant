// Small game rules as pure functions, so they can be checked without React.

// Who wins a points tie at the end of the game. Upstream's SummaryColumn.tsx
// (app/[locale]/game/[gameId]/main/summary-column) breaks it with initiative
// order when the game ended in the action or status phase, and with speaker
// order otherwise (in the agenda phase strategy cards are back, so there is no
// initiative to go by).
export function endTieBreak(phase: string): "INITIATIVE" | "SPEAKER" {
  return phase === "ACTION" || phase === "STATUS" ? "INITIATIVE" : "SPEAKER";
}
