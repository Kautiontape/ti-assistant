"use client";
// Twilight's Fall components that record something after they're played, as
// upstream's main/phase/action/ComponentAction.tsx ComponentDetails does.
// Keyed by the played name as upstream sends it (NowComponent.tsx normalise).
import type { Ctx } from "../play/ui";
import { TyrannusPrimary } from "./TfControls";

export const TF_COMPONENTS = new Set<string>(["Witching Hour"]);

export function TfComponentFollowUp({ played, active, ctx }: { played: string; active: FactionId; ctx: Ctx }) {
  switch (played) {
    case "Witching Hour":
      // A new speaker, then the benediction token to anyone but the tyrant
      // (upstream: <StrategicActions.Tyrannus.Primary allowSpeakerToBeTyrant />).
      return <TyrannusPrimary active={active} ctx={ctx} allowSpeakerToBeTyrant />;
  }
  return null;
}
