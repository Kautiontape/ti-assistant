// Planet totals for a player's sheet, ported from upstream's PlanetSummary
// (src/components/PlanetSummary/PlanetSummary.tsx). Pure: no React.
// Not counted: Last Bastion's space dock bonus, because structures aren't tracked.
import { applyAllPlanetAttachments } from "../../util/planets";

export type PlanetTotals = {
  count: number;
  resources: number;
  influence: number;
  cultural: number;
  hazardous: number;
  industrial: number;
  legendary: number;
  skips: number;
  attached: number;
};

export function planetTotals(
  planets: Planet[],
  attachments: Partial<Record<AttachmentId, Attachment>>,
  opts: { xxchaHero: boolean; expansions: Expansion[] },
): PlanetTotals {
  const t: PlanetTotals = { count: 0, resources: 0, influence: 0, cultural: 0, hazardous: 0, industrial: 0, legendary: 0, skips: 0, attached: 0 };
  // Xxcha hero (Codex III version): each planet counts its resources plus influence for both.
  const xxcha = opts.xxchaHero && opts.expansions.includes("CODEX THREE") && !opts.expansions.includes("THUNDERS EDGE");
  for (const planet of applyAllPlanetAttachments(planets, attachments)) {
    if (!planet.attributes.includes("space-station") && !planet.attributes.includes("ocean") && !planet.attributes.includes("synthetic")) t.count++;
    if (xxcha) {
      t.resources += planet.resources + planet.influence;
      t.influence += planet.resources + planet.influence;
    } else {
      t.resources += planet.resources;
      t.influence += planet.influence;
    }
    if (planet.attributes.some((a) => a.endsWith("skip"))) t.skips++;
    t.legendary += planet.attributes.filter((a) => a === "legendary").length;
    for (const type of planet.types) {
      if (type === "CULTURAL") t.cultural++;
      else if (type === "INDUSTRIAL") t.industrial++;
      else if (type === "HAZARDOUS") t.hazardous++;
    }
    if ((planet.attachments ?? []).length > 0) t.attached++;
  }
  return t;
}
