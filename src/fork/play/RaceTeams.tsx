// The score race in an alliance game (play-test row 75): each pair of partners
// together under one line saying how far the team is from the alliance rule
// (allianceTeams in rules.ts). Normal games keep the flat list in PlayApp's Race.
import type { useOptions } from "../../context/dataHooks";
import { Rows, kit } from "../ui/kit";
import { allianceTeams, type RaceTeam } from "./rules";
import type { Ctx, useRace } from "./ui";

type RaceRow = ReturnType<typeof useRace>[number];

// The teams, or undefined outside an alliance game.
export function raceTeams(options: ReturnType<typeof useOptions>, rows: RaceRow[], factions: Ctx["factions"], short: Ctx["short"]): RaceTeam[] | undefined {
  const points = Object.fromEntries(rows.map((r) => [r.id, r.total]));
  const partners: Record<string, string | undefined> = Object.fromEntries(rows.map((r) => [r.id, factions[r.id]?.alliancePartner]));
  return allianceTeams(options["game-variant"], rows.map((r) => r.id), points, partners,
    options["victory-points"] ?? 10, options["secondary-victory-points"] ?? 0, (id) => short(id));
}

export function RaceTeams({ teams, rows, row, short }: { teams: RaceTeam[]; rows: RaceRow[]; row: (r: RaceRow) => React.ReactNode; short: Ctx["short"] }) {
  const byId = new Map(rows.map((r) => [r.id as string, r]));
  return (
    <div style={{ display: "grid", gap: 10 }}>
      {teams.map((t) => (
        <div key={t.members.join("+")} role="group" aria-label={`Team ${t.members.map((id) => short(id)).join(" + ")}`} data-reached={t.reached ? "yes" : "no"}>
          <p className={kit.sub} style={{ margin: "0 0 2px", fontWeight: t.reached ? 600 : undefined }}>{t.progress}</p>
          <Rows flush>{t.members.map((id) => byId.get(id)).filter((r): r is RaceRow => !!r).map(row)}</Rows>
        </div>
      ))}
    </div>
  );
}
