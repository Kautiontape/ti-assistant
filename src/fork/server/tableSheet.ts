import "server-only";
// The table sheet: one plain page with what a table needs to carry on on paper
// when the app can't be used. Made from a copy in the bucket (saves.ts), never
// from the database, so it still comes when the database is down. Everything is
// in the page itself (no scripts, styles or pictures to load), so it can be
// saved, printed or screenshotted as it is. docs/ktn/emergency.md sends Shawn here.
import { getBaseData } from "../../data/baseData";
import { buildCompleteGameData } from "../../data/gameDataBuilder";
import { getIntl } from "../../util/server";
import { sortStrategyCards } from "../../util/strategyCards";
import { pointsBySource } from "../play/logic";
import { fromCopy, type SaveCopy } from "./saves";

let baseDataCache: Promise<BaseData> | undefined;
const baseData = () =>
  (baseDataCache ??= getIntl("en").then((intl) => getBaseData(intl)).catch((e) => { baseDataCache = undefined; throw e; }));

const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const PHASES: Record<string, string> = { SETUP: "Setup", STRATEGY: "Strategy phase", ACTION: "Action phase", STATUS: "Status phase", AGENDA: "Agenda phase", EDICT: "Edict phase", END: "Game over" };

const CSS = `
*{box-sizing:border-box}body{font:14px/1.35 system-ui,-apple-system,"Segoe UI",sans-serif;color:#111;background:#fff;margin:0;padding:12px;max-width:1000px}
h1{font-size:20px;margin:0 0 2px}h2{font-size:15px;margin:14px 0 4px;border-bottom:2px solid #111}
p{margin:2px 0}.sub{color:#444}table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:3px 6px;text-align:left;vertical-align:top}
th{background:#eee}.n{text-align:right;font-weight:700;font-size:16px}.tag{border:1px solid #111;border-radius:3px;padding:0 4px;font-size:12px;white-space:nowrap}
.cols{columns:2;column-gap:18px}.player{break-inside:avoid;margin:0 0 8px}.player h3{font-size:14px;margin:0;background:#eee;padding:2px 6px;border:1px solid #999}
.player p{padding:1px 6px}.how{border:2px solid #111;padding:6px 8px;margin-top:12px}
@media (max-width:640px){.cols{columns:1}}@media print{body{padding:0;font-size:11px}h2{margin-top:8px}}`;

export async function sheetHtml(copy: SaveCopy): Promise<string> {
  const bd = await baseData();
  const stored = fromCopy(copy.game) as unknown as StoredGameData;
  const gd = buildCompleteGameData({ ...stored, actionLog: [] } as StoredGameData, bd);
  const state = gd.state;
  const factions = Object.values(gd.factions).filter((f): f is Faction => !!f);
  const short = (id?: string) => (id && (bd.factions[id as FactionId]?.shortname ?? id)) || "nobody";
  const who = (id?: string) => { const f = id ? gd.factions[id as FactionId] : undefined; return f?.playerName ? `${short(id)} (${f.playerName})` : short(id); };
  const cards = Object.values(gd.strategycards ?? {}).filter((c): c is StrategyCard => !!c);
  const held = (id: FactionId) => sortStrategyCards(cards.filter((c) => c.faction === id));
  const initiative = (id: FactionId) => held(id)[0]?.order ?? 99;
  // The order of play: by initiative once cards are held, otherwise round the table from the speaker.
  const anyCard = cards.some((c) => c.faction);
  const speakerOrder = gd.factions[state.speaker as FactionId]?.order ?? 0;
  const seat = (f: Faction) => (f.order - speakerOrder + factions.length) % factions.length;
  const order = [...factions].sort((a, b) => (anyCard ? initiative(a.id) - initiative(b.id) : 0) || seat(a) - seat(b));
  const objectives = Object.values(gd.objectives ?? {}).filter((o): o is Objective => !!o);
  const points = (id: FactionId) => pointsBySource(gd.objectives ?? {}, id, gd.factions[id]?.vps ?? 0);
  const goal = gd.options["victory-points"] ?? 10;

  const rows = order.map((f, i) => {
    const p = points(f.id);
    const mine = held(f.id).map((c) => `${esc(c.order)} ${esc(c.name)}${c.used ? " (played)" : ""}`).join(", ") || "none";
    const tags = [f.id === state.speaker ? "Speaker" : "", f.id === state.activeplayer && state.phase !== "END" ? "Up now" : "", f.passed ? "Passed" : ""].filter(Boolean).map((t) => `<span class="tag">${t}</span>`).join(" ");
    const from = p.groups.map((g) => `<b>${esc(g.label)} ${esc(g.points)}:</b> ${g.items.map(esc).join("; ")}`).join("<br>") || "nothing yet";
    return `<tr data-faction="${esc(f.id)}" data-vp="${esc(p.total)}" data-passed="${f.passed ? "yes" : "no"}"><td>${i + 1}</td><td><b>${esc(who(f.id))}</b> ${tags}</td><td class="n">${esc(p.total)}</td><td>${mine}</td><td>${from}</td></tr>`;
  }).join("");

  const publics = objectives.filter((o) => o.selected && (o.type === "STAGE ONE" || o.type === "STAGE TWO"));
  const objRows = publics.map((o) => `<tr><td>${o.type === "STAGE ONE" ? "I" : "II"}</td><td><b>${esc(o.name)}</b> (${esc(o.points)}): ${esc(o.description)}</td><td>${(o.scorers ?? []).map((s) => esc(short(s))).join(", ") || "nobody yet"}</td></tr>`).join("");
  const laws = Object.values(gd.agendas ?? {}).filter((a): a is Agenda => !!a && a.type === "LAW" && !!a.passed);
  const lawRows = laws.map((a) => `<p><b>${esc(a.name)}</b>${a.target ? ` (${esc(gd.factions[a.target as FactionId] ? short(a.target) : a.target)})` : ""}: ${esc(a.description)}</p>`).join("");
  const relics = Object.values(gd.relics ?? {}).filter((r): r is Relic => !!r && !!r.owner);

  const players = order.map((f) => {
    const techs = Object.entries(f.techs ?? {}).map(([id, t]) => `${esc(gd.techs?.[id as TechId]?.name ?? id)}${t?.state && t.state !== "ready" ? ` (${esc(t.state)})` : ""}`);
    const planets = Object.values(gd.planets ?? {}).filter((p): p is Planet => !!p && p.owner === f.id);
    const planetText = planets.map((p) => `${esc(p.name)} ${p.resources}/${p.influence}${p.state === "EXHAUSTED" ? " (exhausted)" : ""}${p.attachments?.length ? ` +${p.attachments.map(esc).join(", ")}` : ""}`);
    const res = planets.reduce((n, p) => n + (p.resources ?? 0), 0), inf = planets.reduce((n, p) => n + (p.influence ?? 0), 0);
    const mine = relics.filter((r) => r.owner === f.id).map((r) => esc(r.name));
    const leaders = Object.values(gd.leaders ?? {}).filter((l): l is Leader => !!l && l.faction === f.id && !!l.state && l.state !== "locked").map((l) => `${esc(l.name)} (${esc(l.type.toLowerCase())}, ${esc(l.state)})`);
    return `<div class="player"><h3>${esc(who(f.id))}</h3>`
      + `<p><b>Technologies (${techs.length}):</b> ${techs.join(", ") || "none"}</p>`
      + `<p><b>Planets (${planets.length}; ${res} resources, ${inf} influence):</b> ${planetText.join(", ") || "none"}</p>`
      + (mine.length ? `<p><b>Relics:</b> ${mine.join(", ")}</p>` : "")
      + (leaders.length ? `<p><b>Leaders:</b> ${leaders.join(", ")}</p>` : "")
      + `</div>`;
  }).join("");

  const made = new Date(copy.savedAt).toISOString();
  const phase = PHASES[state.phase] ?? state.phase;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Table sheet ${esc(copy.gameId)}</title><style>${CSS}</style></head>`
    + `<body data-made="${made}"><h1>Twilight Imperium: table sheet for game ${esc(copy.gameId)}</h1>`
    + `<p class="sub">The game as it was saved at <b><span id="at">${made.slice(0, 16).replace("T", " ")} UTC</span></b>. Last change: ${esc(copy.label)}.</p>`
    + `<p><b>Round ${esc(state.round)}, ${esc(phase)}.</b> Speaker: <b>${esc(who(state.speaker))}</b>.${state.phase !== "END" && state.activeplayer && state.activeplayer !== "None" ? ` Up now: <b>${esc(who(state.activeplayer))}</b>.` : ""} Playing to ${esc(goal)} points.</p>`
    + `<p><b>Seats round the table, clockwise from the speaker:</b> ${[...factions].sort((a, b) => seat(a) - seat(b)).map((f) => esc(who(f.id))).join(", ")}.</p>`
    + `<h2>Players, in order of play</h2><table><tr><th>#</th><th>Player</th><th>Points</th><th>Strategy cards</th><th>Where the points come from</th></tr>${rows}</table>`
    + `<h2>Public objectives in play</h2>${objRows ? `<table><tr><th>Stage</th><th>Objective</th><th>Scored by</th></tr>${objRows}</table>` : "<p>None revealed yet.</p>"}`
    + `<h2>Laws in play</h2>${lawRows || "<p>None.</p>"}`
    + `<h2>Each player</h2><div class="cols">${players}</div>`
    + `<div class="how"><b>To carry on on paper:</b> keep this page (screenshot or print it). Write each change under it as it happens, in order: who scored what, strategy cards picked and played, who passed, technologies, planets taken, agendas and their outcome, the new speaker. When the app is back, restore the game if it needs it, then enter those lines in the same order.</div>`
    + `<script>try{var e=document.getElementById("at"),d=new Date(document.body.dataset.made);e.textContent=d.toLocaleString([], {weekday:"short",hour:"numeric",minute:"2-digit",second:"2-digit"})}catch(x){}</script>`
    + `</body></html>`;
}
