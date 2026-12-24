import "server-only";
// Server side of the draft: the forkDrafts documents, every change to them in
// a transaction, and creating the game when the draft is done. Browsers only
// read a draft (deploy/ktn/firebase/firestore.rules); all writes come here.
import { FieldValue, Timestamp, type DocumentReference } from "firebase-admin/firestore";
import { POST as createGame } from "../../../app/api/create-game/route";
import { BASE_OPTIONS } from "../../../server/data/options";
import { getFactions } from "../../../server/data/factions";
import { getSystems } from "../../../server/data/systems";
import { getFirestoreAdmin, getIntl } from "../../util/server";
import { changeDiscord, validWebhook } from "../server/discord";
import { DISCORD_EVENTS, type DiscordEvent } from "../server/private";
import { isTfDraft } from "../tfdraft/draft";
import { layoutFor, needsPok } from "./layout";
import { buildMapString, DEFAULT_LIMITS, fromStored, holdings, MAX_SLICES, pickProblem, PLAYER_COUNTS, slicesProblems, toStored, type Draft, type DraftLimits, type DraftSystem, type Pick, type PickKind, type StoredDraft } from "./milty";

export const DRAFTS = "forkDrafts";

export class DraftError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// The game's Discord choice, made with a Milty or Twilight's Fall draft. It
// waits in forkDrafts/<id>/private/discord, which no rule lets a browser read,
// because it can hold a webhook address; the public draft never has it.
export type DraftDiscord = { on: boolean; events: DiscordEvent[]; webhook?: string };
export function checkDiscord(x: unknown, fail: (message: string) => Error): DraftDiscord | undefined {
  if (x === undefined || x === null) return undefined;
  const r = x as Record<string, unknown>;
  if (typeof r.on !== "boolean" || !Array.isArray(r.events) || !(r.webhook === undefined || typeof r.webhook === "string")) throw fail("The Discord settings aren't valid.");
  const webhook = (r.webhook as string | undefined)?.trim();
  // The same check and words as a game's own settings (/api/fork/discord).
  if (webhook && !validWebhook(webhook)) throw fail("That isn't a Discord webhook address (https://discord.com/api/webhooks/…).");
  return { on: r.on, events: DISCORD_EVENTS.filter((e) => (r.events as unknown[]).includes(e)), ...(webhook ? { webhook } : {}) };
}
export const discordDoc = (draft: DocumentReference) => draft.collection("private").doc("discord");

// Gives the new game the draft's Discord choice, if it made one. False when
// it couldn't be saved: the game is made either way, and its settings can
// change it.
export async function applyDiscord(draft: DocumentReference, gameId: string) {
  try {
    const snap = await discordDoc(draft).get();
    if (!snap.exists) return true;
    const { on, events, webhook } = snap.data() as DraftDiscord;
    await changeDiscord(gameId, { on, events, ...(webhook ? { webhook } : {}) });
    return true;
  } catch (e) {
    console.error(`draft: game ${gameId}'s Discord settings not saved`, e);
    return false;
  }
}
// Once the game is made, saved or not: the webhook isn't kept with the draft any longer.
export const dropDiscord = (draft: DocumentReference) => discordDoc(draft).delete().catch((e) => console.error(`draft: ${draft.id}'s Discord choice not deleted`, e));

const ID_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
const makeId = () => Array.from({ length: 6 }, () => ID_CHARS[Math.floor(Math.random() * ID_CHARS.length)]).join("");

function isSlices(x: unknown, players: number): x is string[][] {
  return Array.isArray(x) && x.length >= players && x.length <= MAX_SLICES && x.every((s) => Array.isArray(s) && s.length === 5 && s.every((t) => typeof t === "string" && /^\d{1,4}$/.test(t)));
}
function isOrder(x: unknown, players: number): x is number[] {
  return Array.isArray(x) && x.length === players && [...x].sort((a, b) => a - b).every((v, i) => v === i);
}

// The faction ids upstream knows, for checking the factions a phone sends.
// Fetched before a transaction: checkSetup runs inside one and stays sync.
async function knownFactions() {
  return new Set(Object.keys(getFactions(await getIntl("en"))));
}

// The slice limits a draft keeps: Milty's keys only, each a number from 0 to
// 25 or a yes/no as the default has it; anything else gets the default.
function checkLimits(x: unknown): DraftLimits {
  const sent = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const out: Record<string, number | boolean> = { ...DEFAULT_LIMITS };
  for (const [k, def] of Object.entries(DEFAULT_LIMITS)) {
    const v = sent[k];
    if (typeof def === "number" && typeof v === "number" && Number.isFinite(v)) out[k] = Math.min(25, Math.max(0, v));
    else if (typeof def === "boolean" && typeof v === "boolean") out[k] = v;
  }
  return out as unknown as DraftLimits;
}

// What a phone sends to make or reroll a draft. The phone generates the slices
// from upstream's base data; the server checks their shape and every tile
// against upstream's systems, and the factions against upstream's.
export function checkSetup(body: Record<string, unknown>, expansions: string[], factionIds: Set<string>) {
  const players = body.players;
  if (!Array.isArray(players) || !PLAYER_COUNTS.includes(players.length) || !players.every((p) => typeof p === "string" && p.length <= 40)) throw new DraftError(400, "A draft needs 3 to 8 player names (they can be blank).");
  const n = players.length;
  if (needsPok(n) && !expansions.includes("POK")) throw new DraftError(400, `${n} players need Prophecy of Kings: the map uses its hyperlanes.`);
  if (!isSlices(body.slices, n)) throw new DraftError(400, "The slices aren't valid.");
  const problems = slicesProblems(body.slices, getSystems() as unknown as Record<string, DraftSystem>, expansions, n);
  if (problems.length) throw new DraftError(400, problems.slice(0, 3).join(" "));
  if (!isOrder(body.order, n)) throw new DraftError(400, "The draft order isn't valid.");
  const known = (f: unknown) => typeof f === "string" && f.length <= 60 && factionIds.has(f);
  const factions = body.factions;
  if (!Array.isArray(factions) || factions.length < n || factions.length > 60 || !factions.every(known)) throw new DraftError(400, "The factions aren't valid.");
  if (new Set(factions).size !== factions.length || new Set((body.slices as string[][]).flat()).size !== (body.slices as string[][]).flat().length) throw new DraftError(400, "Something is listed twice.");
  const pool = body.factionPool;
  if (pool !== undefined && !(Array.isArray(pool) && pool.length <= 60 && pool.every(known))) throw new DraftError(400, "The chosen factions aren't valid.");
  // Firestore refuses undefined, so the optional fields are only added when set.
  return {
    players: players as string[], slices: body.slices, order: body.order, factions: factions as string[],
    ...(body.customSlices ? { customSlices: true } : {}),
    ...(Array.isArray(pool) && pool.length ? { factionPool: pool as string[] } : {}),
  };
}

export async function createDraft(body: Record<string, unknown>) {
  const expansions = (Array.isArray(body.expansions) ? (body.expansions as string[]).filter((e) => (BASE_OPTIONS.expansions as string[]).includes(e)) : BASE_OPTIONS.expansions) as string[];
  const setup = checkSetup(body, expansions, await knownFactions());
  const discord = checkDiscord(body.discord, (m) => new DraftError(400, m));
  const db = await getFirestoreAdmin();
  let id = makeId();
  while ((await db.collection(DRAFTS).doc(id).get()).exists) id = makeId();
  const deleteAt = new Date();
  deleteAt.setDate(deleteAt.getDate() + 30);
  const draft: Draft = {
    id,
    name: typeof body.name === "string" ? body.name.slice(0, 60) : "",
    createdAt: Date.now(),
    ...setup,
    seed: String(body.seed ?? "").slice(0, 40),
    limits: checkLimits(body.limits),
    expansions,
    victoryPoints: body.victoryPoints === 14 ? 14 : 10,
    picks: [],
  };
  const ref = db.collection(DRAFTS).doc(id);
  const batch = db.batch();
  batch.set(ref, { ...toStored(draft), deleteAt: Timestamp.fromDate(deleteAt) });
  if (discord) batch.set(discordDoc(ref), { ...discord, deleteAt: Timestamp.fromDate(deleteAt) });
  await batch.commit();
  return id;
}

// A pick's fields as the phone sent them, each checked for its type before
// anything else: a player number, a known kind, and a slice or position number
// or a faction name. The stored pick is built from these alone, so a value of
// another type (["Arborec"]) never reaches the "already taken" check or the draft.
function checkPick(body: Record<string, unknown>): { player: number; kind: PickKind; value: number | string } {
  const { player, kind, value } = body;
  if (!(typeof player === "number" && Number.isInteger(player) && player >= 0)) throw new DraftError(400, "No such player.");
  if (kind !== "slice" && kind !== "faction" && kind !== "position") throw new DraftError(400, "Unknown pick.");
  const ok = kind === "faction" ? typeof value === "string" && value.length <= 60 : typeof value === "number" && Number.isInteger(value);
  if (!ok) throw new DraftError(400, `That ${kind} isn't valid.`);
  return { player, kind, value: value as number | string };
}

// Twilight's Fall drafts share the collection; this route answers for Milty ones only.
const isMiltyDraft = (snap: FirebaseFirestore.DocumentSnapshot) => snap.exists && !isTfDraft(snap.data() as { format?: string });

// Picks, undo and reroll each carry how many picks the phone had seen, so a
// phone that's behind can't pick out of turn or undo someone else's pick.
export async function changeDraft(id: string, body: Record<string, unknown>) {
  const db = await getFirestoreAdmin();
  const ref = db.collection(DRAFTS).doc(id);
  const factionIds = body.action === "reroll" ? await knownFactions() : new Set<string>();
  const pick = body.action === "pick" ? checkPick(body) : undefined;
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!isMiltyDraft(snap)) throw new DraftError(404, "No draft with that code.");
    const d = fromStored(snap.data() as StoredDraft);
    if (body.seen !== d.picks.length) throw new DraftError(409, "Someone picked since. The draft has been updated; check it and try again.");
    if (d.gameId) throw new DraftError(409, "The game has already been created.");
    switch (body.action) {
      case "pick": {
        if (!pick || pick.player >= d.players.length) throw new DraftError(400, "No such player.");
        const problem = pickProblem(d, pick);
        if (problem) throw new DraftError(409, problem);
        // `by` (whose phone made a pick for another player) is only the phone's
        // word: a Milty draft has no seat keys to check it against. It is kept
        // only when it names another player of this draft.
        const by = body.by;
        const byOk = typeof by === "number" && Number.isInteger(by) && by >= 0 && by < d.players.length && by !== pick.player;
        const entry: Pick = { player: pick.player, kind: pick.kind, value: pick.value, at: Date.now(), ...(byOk ? { by } : {}) };
        tx.update(ref, { picks: [...d.picks, entry] });
        return { picks: d.picks.length + 1 };
      }
      case "undo": {
        if (!d.picks.length) throw new DraftError(409, "Nothing to undo.");
        // Past CLAIM_MS nobody is creating it any more (a restart cut it off), as startGame has it.
        if (d.creating && Date.now() - d.creating < CLAIM_MS) throw new DraftError(409, "The game is being created.");
        tx.update(ref, { picks: d.picks.slice(0, -1), ...(d.creating ? { creating: FieldValue.delete() } : {}) });
        return { picks: d.picks.length - 1 };
      }
      case "reroll": {
        if (d.picks.length) throw new DraftError(409, "Slices can only change before the first pick.");
        const setup = checkSetup({ ...body, players: d.players, customSlices: d.customSlices, factionPool: d.factionPool }, d.expansions, factionIds);
        if (d.customSlices && JSON.stringify(setup.slices) !== JSON.stringify(d.slices)) throw new DraftError(409, "These slices were entered by hand; a reroll keeps them.");
        tx.update(ref, { slices: toStored(setup).slices, factions: setup.factions, order: setup.order, seed: String(body.seed ?? "").slice(0, 40) });
        return { picks: 0 };
      }
    }
    throw new DraftError(400, "Unknown action.");
  });
}

// Upstream's setup picks a colour the same way (getBestRemainingColor in
// app/[locale]/setup/setup-page.tsx): the faction's colour, then its list.
const ALL_COLORS = ["Red", "Black", "Orange", "Green", "Yellow", "Magenta", "Blue", "Purple"];
function pickColor(f: { color?: string; colorList?: string[] } | undefined, used: Set<string>, pok: boolean) {
  const ok = (c: string) => !used.has(c) && (pok || (c !== "Magenta" && c !== "Orange"));
  if (f?.color && ok(f.color)) return f.color;
  return (f?.colorList ?? []).find(ok) ?? ALL_COLORS.find(ok);
}

export function gamePayload(d: Draft, baseFactions: Record<string, { color?: string; colorList?: string[] } | undefined>) {
  const n = d.players.length;
  const pok = d.expansions.includes("POK");
  const w = layoutFor(n, d.expansions);
  // Position 0 is the speaker and sits at P1; create-game seats factions in
  // array order (P1 first) and counts speaking order clockwise from `speaker`.
  const seated = Array.from({ length: n }, (_, pos) => d.players.findIndex((_, p) => holdings(d.picks, p).position === pos));
  if (seated.some((p) => p < 0)) throw new DraftError(409, "The draft isn't finished.");
  const mapString = buildMapString(w.template, w, seated.map((p) => d.slices[holdings(d.picks, p).slice!]));
  const used = new Set<string>();
  const factions = seated.map((p) => {
    const id = holdings(d.picks, p).faction!;
    const color = pickColor(baseFactions[id], used, pok);
    if (color) used.add(color);
    return { id, name: id, color, playerName: d.players[p] || undefined };
  });
  const options = { ...BASE_OPTIONS, expansions: d.expansions, "map-style": w.style, "map-string": mapString, "processed-map-string": mapString, "victory-points": d.victoryPoints };
  return { factions, speaker: 0, options, seated, mapString };
}

const CLAIM_MS = 60_000;

// Ends a start: takes `creating` off, with the game's fields if it made one. Only while the
// draft is still that start's (`at` is the `creating` it set): one that took over CLAIM_MS may
// have been undone or started again meanwhile. False then, and nothing is written.
export async function endStart(ref: DocumentReference, at: number, made: Record<string, unknown> = {}) {
  const db = await getFirestoreAdmin();
  return db.runTransaction(async (tx) => {
    if ((await tx.get(ref)).get("creating") !== at) return false;
    tx.update(ref, { ...made, creating: FieldValue.delete() });
    return true;
  });
}
export const START_LOST = "The draft changed while the game was being created. Check it, then create the game again.";

// discordSaved is false only when the draft's Discord choice didn't reach the game.
export async function startGame(id: string): Promise<{ gameId: string; discordSaved?: false }> {
  const db = await getFirestoreAdmin();
  const ref = db.collection(DRAFTS).doc(id);
  const claimed = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!isMiltyDraft(snap)) throw new DraftError(404, "No draft with that code.");
    const d = fromStored(snap.data() as StoredDraft);
    if (d.gameId) return { gameId: d.gameId };
    if (d.picks.length < d.players.length * 3) throw new DraftError(409, "The draft isn't finished.");
    if (d.creating && Date.now() - d.creating < CLAIM_MS) throw new DraftError(409, "Another phone is creating the game.");
    const at = Date.now();
    tx.update(ref, { creating: at });
    return { draft: d, at };
  });
  if ("gameId" in claimed) return { gameId: claimed.gameId as string };
  try {
    const intl = await getIntl("en");
    const { factions, speaker, options } = gamePayload(claimed.draft, getFactions(intl) as Record<string, { color?: string; colorList?: string[] }>);
    // Upstream's own create-game handler, called in-process.
    const res = await createGame(new Request("http://localhost/api/create-game", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ factions, speaker, options }),
    }));
    const { gameid } = (await res.json()) as { gameid?: string };
    if (!res.ok || !gameid) throw new Error(`create-game answered ${res.status}`);
    const discordSaved = await applyDiscord(ref, gameid);
    if (!(await endStart(ref, claimed.at, { gameId: gameid }))) throw new DraftError(409, START_LOST);
    await dropDiscord(ref);
    return { gameId: gameid, ...(discordSaved ? {} : { discordSaved: false as const }) };
  } catch (e) {
    await endStart(ref, claimed.at);
    throw e;
  }
}
