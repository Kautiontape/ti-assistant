import "server-only";
// Server side of the Twilight's Fall draft. Drafts share the Milty draft's
// forkDrafts collection (format "twilightsFall"), so the existing read rule
// and TTL cover them. Dealt hands and secret picks live in
// forkDrafts/{id}/private/hands, which browsers can't read (no rule allows
// it); phones ask /api/fork/tfdraft/{id}?player=N for their own cards. The
// same document holds seat keys (seats.ts): a phone claims a seat for a key
// and a PIN, as on /play, and needs that key (X-Seat-Key) to read the seat's
// hand or make its secret and home picks. Public picks and undo stay open to anyone.
// The game's Discord choice waits beside them, in private/discord (../draft/server).
// Once the game exists only the seats' key hashes are left in that document.
import { createHash, randomBytes } from "node:crypto";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { POST as dataUpdate } from "../../../app/api/[gameId]/dataUpdate/route";
import { POST as createGame } from "../../../app/api/create-game/route";
import { getFactions } from "../../../server/data/factions";
import { BASE_OPTIONS } from "../../../server/data/options";
import { getSystems } from "../../../server/data/systems";
import { getFirestoreAdmin, getIntl } from "../../util/server";
import { KINGS } from "./cards";
import {
  apply, cardsOf, deal, fromStored, holding, homeOptions, isTfDraft, kingOf, makePacks, maxPacks, secretFromStored, secretOptions, secretToStored, status, toStored,
  UNDO_LOG_KEPT, type Action, type SecretStep, type SnakeKind, type StoredTfDraft, type StoredTfSecret, type TfDraft, type TfRules, type TfSecret,
} from "./draft";
import { ANOMALIES, tileProblem, type DraftSystem } from "../draft/milty";
import { applyDiscord, checkDiscord, discordDoc, dropDiscord, endStart, START_LOST } from "../draft/server";
import { boardLayout } from "./board";
import { arrangeFor, playerCounts, type Style } from "./layouts";
import { seatOpens } from "./seats";
import type { SeatRecord } from "../notes/keys";

const DRAFTS = "forkDrafts";
const PRIVATE = "private";

export class TfDraftError extends Error {
  constructor(public status: number, message: string, public extra?: Record<string, unknown>) { super(message); }
}

const nameOf = (d: TfDraft, p: number) => (Number.isInteger(p) && p >= 0 && p < d.players.length ? d.players[p] || `Player ${p + 1}` : "that player");

const ID_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
const makeId = () => Array.from({ length: 6 }, () => ID_CHARS[Math.floor(Math.random() * ID_CHARS.length)]).join("");
// Council Keleres' private seed (TfSecret.keleresSeed).
const newKeleresSeed = () => randomBytes(16).toString("hex");
const shuffled = <T,>(xs: T[]) => { const out = [...xs]; for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [out[i], out[j]] = [out[j]!, out[i]!]; } return out; };

function checkRules(x: unknown): TfRules {
  const r = (x ?? {}) as Record<string, unknown>;
  if (!["pass", "packs"].includes(r.cards as string) || !["open", "secret"].includes(r.home as string) || !["order", "snake"].includes(r.kings as string) || typeof r.keleres !== "boolean") throw new TfDraftError(400, "The draft rules aren't valid.");
  return { cards: r.cards as TfRules["cards"], home: r.home as TfRules["home"], kings: r.kings as TfRules["kings"], keleres: r.keleres };
}

// The expansions the Twilight's Fall tile pool draws from: TF_TILES in
// NewTfDraft.tsx (a client file, so not imported here).
const TF_TILE_EXPANSIONS = ["POK", "THUNDERS EDGE"];

// What a phone sends to make a draft. The phone generates slices and the
// pre-dealt tiles from upstream's base data; the server checks their shape and
// every tile against upstream's systems, and deals the cards itself, so no
// phone sees another's hand.
function checkSetup(body: Record<string, unknown>) {
  const style = body.style as Style;
  if (!["nucleus", "milty", "eq"].includes(style)) throw new TfDraftError(400, "Unknown map style.");
  const players = body.players;
  if (!Array.isArray(players) || !playerCounts(style).includes(players.length) || !players.every((p) => typeof p === "string" && p.length <= 40)) throw new TfDraftError(400, `This map style takes ${playerCounts(style).join(" or ")} players.`);
  const n = players.length;
  const layout = boardLayout(style, n);
  const k = layout.slots[0]!.length;
  const tile = (t: unknown) => typeof t === "string" && /^\d{1,4}$/.test(t);
  const slices = body.slices;
  if (!Array.isArray(slices) || slices.length < n || slices.length > n + 4 || !slices.every((s) => Array.isArray(s) && s.length === k && s.every(tile))) throw new TfDraftError(400, "The slices aren't valid.");
  const fixed = body.fixed;
  if (!Array.isArray(fixed) || fixed.length !== layout.fixed.length || !fixed.every(tile)) throw new TfDraftError(400, "The map tiles aren't valid.");
  const systems = getSystems() as unknown as Record<string, DraftSystem>;
  const problems = [
    ...(slices as string[][]).flatMap((s, i) => s.map((t) => tileProblem(t, systems, TF_TILE_EXPANSIONS, `Slice ${i + 1}`))),
    ...(fixed as string[]).map((t) => tileProblem(t, systems, TF_TILE_EXPANSIONS, "The map")),
  ].filter((p): p is string => !!p);
  if (problems.length) throw new TfDraftError(400, problems.slice(0, 3).join(" "));
  const all = [...(slices as string[][]).flat(), ...(fixed as string[])];
  if (new Set(all).size !== all.length) throw new TfDraftError(400, "A system is listed twice.");
  return { style, players: players as string[], slices: slices as string[][], fixed: fixed as string[] };
}

export async function createTfDraft(body: Record<string, unknown>) {
  const setup = checkSetup(body);
  const rules = checkRules(body.rules);
  const discord = checkDiscord(body.discord, (m) => new TfDraftError(400, m));
  const n = setup.players.length;
  const seed = String(body.seed ?? "").slice(0, 40) || Math.random().toString(36).slice(2, 10);
  const packCount = rules.cards === "packs" ? Math.min(maxPacks(rules.keleres), Math.max(n, Number(body.packs) || n)) : 0;
  const db = await getFirestoreAdmin();
  let id = makeId();
  while ((await db.collection(DRAFTS).doc(id).get()).exists) id = makeId();
  const deleteAt = new Date();
  deleteAt.setDate(deleteAt.getDate() + 30);
  const draft: TfDraft = {
    id, format: "twilightsFall", name: typeof body.name === "string" ? body.name.slice(0, 60) : "", createdAt: Date.now(),
    ...setup, rules,
    order: body.keepOrder === true ? Array.from({ length: n }, (_, i) => i) : shuffled(Array.from({ length: n }, (_, i) => i)),
    packs: packCount ? makePacks(packCount, rules.keleres, seed) : [],
    kings: [...KINGS], seed, victoryPoints: body.victoryPoints === 14 ? 14 : 10, log: [], updatedAt: Date.now(),
  };
  const secret: TfSecret = { dealt: rules.cards === "pass" ? deal(n, rules.keleres, Math.random) : [], staged: {}, keleresSeed: newKeleresSeed() };
  const ref = db.collection(DRAFTS).doc(id);
  const batch = db.batch();
  batch.set(ref, { ...toStored(draft), deleteAt: Timestamp.fromDate(deleteAt) });
  batch.set(ref.collection(PRIVATE).doc("hands"), { ...secretToStored(secret), deleteAt: Timestamp.fromDate(deleteAt) });
  if (discord) batch.set(discordDoc(ref), { ...discord, deleteAt: Timestamp.fromDate(deleteAt) });
  await batch.commit();
  return id;
}

async function read(tx: FirebaseFirestore.Transaction, id: string) {
  const db = await getFirestoreAdmin();
  const ref = db.collection(DRAFTS).doc(id);
  const hands = ref.collection(PRIVATE).doc("hands");
  const [snap, secretSnap] = await Promise.all([tx.get(ref), tx.get(hands)]);
  if (!snap.exists || !isTfDraft(snap.data() as { format?: string })) throw new TfDraftError(404, "No Twilight's Fall draft with that code.");
  return { ref, hands, handsExist: secretSnap.exists, d: fromStored(snap.data() as StoredTfDraft), secret: secretFromStored((secretSnap.data() ?? { dealt: [], staged: {} }) as StoredTfSecret) };
}

// An action's fields as the phone sent them, each checked for its type before
// anything else: a player number, a known kind or step, and a slice, seat or
// pack number or a card or King name. The action is built from these alone, so
// a value of another type (["Avarice Rex"]) never reaches the "already taken"
// check or the log. `by` is added later, once it's checked against the key.
const SNAKE_KINDS: SnakeKind[] = ["slice", "seat", "pack", "king"];
const SECRET_STEPS: SecretStep[] = ["cards1", "cards2", "priority", "home"];
const isName = (v: unknown): v is string => typeof v === "string" && v.length <= 60;
function checkAction(body: Record<string, unknown>): Action {
  if (body.action === "undo") return { action: "undo" };
  if (body.action !== "pick" && body.action !== "home" && body.action !== "secret") throw new TfDraftError(400, "Unknown action.");
  const player = body.player, value = body.value;
  if (!(typeof player === "number" && Number.isInteger(player) && player >= 0)) throw new TfDraftError(400, "No such player.");
  if (body.action === "pick") {
    const kind = body.kind as SnakeKind;
    if (!SNAKE_KINDS.includes(kind)) throw new TfDraftError(400, "Unknown pick.");
    if (!(kind === "king" ? isName(value) : typeof value === "number" && Number.isInteger(value))) throw new TfDraftError(400, `That ${kind} isn't valid.`);
    return { action: "pick", player, kind, value: value as number | string };
  }
  if (!isName(value)) throw new TfDraftError(400, "That card isn't valid.");
  if (body.action === "home") return { action: "home", player, value };
  const step = body.step as SecretStep;
  if (!SECRET_STEPS.includes(step)) throw new TfDraftError(400, "Unknown step.");
  return { action: "secret", player, step, value, ...(body.replace === true ? { replace: true } : {}) };
}

// Turn-based picks and undo carry how many log entries the phone had seen, so
// a phone that's behind can't pick out of turn or undo someone else's pick.
// Secret picks don't: everyone makes them at once. Secret and home picks act
// on hidden cards, so they need the seat's key (seatKey, from X-Seat-Key),
// checked before anything else so a refusal says nothing about the cards.
export async function changeTfDraft(id: string, body: Record<string, unknown>, seatKey?: string) {
  const checked = checkAction(body);
  const db = await getFirestoreAdmin();
  return db.runTransaction(async (tx) => {
    const { ref, hands, handsExist, d, secret: stored } = await read(tx, id);
    // A draft made before Keleres had a private seed gets one now, before
    // anything draws from it, and keeps it: otherwise its draw would come from
    // the public seed, which anyone can work out.
    const seeded = handsExist && !d.gameId && !stored.keleresSeed;
    const secret = seeded ? { ...stored, keleresSeed: newKeleresSeed() } : stored;
    if ((checked.action === "secret" || checked.action === "home") && !seatOpens(secret, seatKey, checked.player)) throw new TfDraftError(403, `Enter ${nameOf(d, checked.player)}'s PIN on this phone to pick for them.`, { needKey: true });
    if (checked.action !== "secret" && body.seen !== d.log.length) throw new TfDraftError(409, "Someone picked since. The draft has been updated; check it and try again.");
    // Past CLAIM_MS nobody is creating it any more (a restart cut it off), as startTfGame has it.
    if (checked.action === "undo" && d.creating && Date.now() - d.creating < CLAIM_MS) throw new TfDraftError(409, "The game is being created.");
    // `by`: whose phone made a pick for another player. Kept only when this
    // request's key opens seat `by`; the phone's word for it isn't enough.
    const byOk = checked.action !== "undo" && typeof body.by === "number" && body.by !== checked.player && seatOpens(secret, seatKey, body.by);
    const by = byOk ? { by: body.by as number } : {};
    const a: Action = checked.action === "undo" ? checked : { ...checked, ...by };
    const r = apply(d, secret, a);
    if ("problem" in r) throw new TfDraftError(409, r.problem, r.staged ? { staged: true } : undefined);
    // An undo is recorded with what it took back and who did it: the seat this
    // request's key opens, if it carries one. It isn't refused without a key.
    let undoLog = {};
    if (checked.action === "undo") {
      const took = d.log.filter((e) => e.act === d.log.at(-1)?.act);
      const who = Object.keys(secret.seats ?? {}).map(Number).find((p) => seatOpens(secret, seatKey, p));
      undoLog = { undoLog: [...(d.undoLog ?? []), { at: Date.now(), took, ...(who !== undefined ? { by: who } : {}) }].slice(-UNDO_LOG_KEPT) };
    }
    tx.update(ref, { log: r.log, updatedAt: Date.now(), ...undoLog, ...(checked.action === "undo" && d.creating ? { creating: FieldValue.delete() } : {}) });
    const restaged = JSON.stringify(r.secret.staged) !== JSON.stringify(secret.staged);
    if (restaged || seeded) tx.update(hands, { ...(restaged ? { staged: r.secret.staged } : {}), ...(seeded ? { keleresSeed: secret.keleresSeed } : {}) });
    return { log: r.log.length };
  });
}

// A player's own cards: what they choose from now, what they've kept, and the
// secret pick they've made in the current step. Only for a phone holding the seat's key.
export async function handOf(id: string, player: number, seatKey?: string) {
  const db = await getFirestoreAdmin();
  return db.runTransaction(async (tx) => {
    const { d, secret } = await read(tx, id);
    if (!(Number.isInteger(player) && player >= 0 && player < d.players.length)) throw new TfDraftError(400, "No such player.");
    if (!seatOpens(secret, seatKey, player)) throw new TfDraftError(403, "This phone doesn't hold that seat.", { needKey: true });
    // Only a phone that holds the seat learns this here; anyone else gets the 403 above, as before.
    if (d.gameId) throw new TfDraftError(410, "The game has been created.");
    const s = status(d);
    const step = s.step?.type === "secret" ? s.step.id : undefined;
    const hand = cardsOf(d, secret, player);
    return {
      log: d.log.length,
      choose: step ? secretOptions(d, secret, player, step) : s.step?.id === "home" ? homeOptions(d, secret, player) : hand.choose,
      kept: hand.kept,
      staged: step ? secret.staged[step]?.[String(player)] ?? null : null,
      step: step ?? s.step?.id ?? null,
    };
  });
}

// ---------- The game ----------

export function tfGamePayload(d: TfDraft, baseFactions: Record<string, { color?: string } | undefined>) {
  const n = d.players.length;
  const s = status(d);
  if (s.step) throw new TfDraftError(409, "The draft isn't finished.");
  const layout = boardLayout(d.style, n);
  const tokens = [...layout.template];
  layout.fixed.forEach((at, i) => { tokens[at] = d.fixed[i]!; });
  const seated = Array.from({ length: n }, (_, seat) => s.playerAt[seat]!);
  seated.forEach((p, seat) => {
    const slice = d.slices[Number(holding(d.log, p, "slice"))];
    if (slice) arrangeFor(layout, seat, slice, d.fixed, (id) => ANOMALIES.has(id)).forEach((tile, j) => { tokens[layout.slots[seat]![j]!] = tile; });
  });
  const mapString = tokens.join(" ");
  const factions = seated.map((p) => {
    const king = kingOf(d, p)!;
    return { id: king, name: king, color: baseFactions[king]?.color, playerName: d.players[p] || undefined };
  });
  const options = {
    ...BASE_OPTIONS, expansions: [...BASE_OPTIONS.expansions, "TWILIGHTS FALL"], events: [], hide: [],
    "map-style": layout.mapStyle, "map-string": mapString, "processed-map-string": mapString, "victory-points": d.victoryPoints,
  };
  // Each King's home system and starting units, by upstream's CHOOSE_TF_FACTION.
  const choices = seated.flatMap((p) => {
    const king = kingOf(d, p)!;
    const home = s.homes[p]!;
    return [
      { factionId: king, subFaction: home.drawn ?? home.card, type: "Planet" as const },
      { factionId: king, subFaction: s.units[p]!, type: "Unit" as const },
    ];
  });
  return { factions, speaker: s.seatOf[s.speaker!]!, options, choices, mapString };
}

const CLAIM_MS = 60_000;

// The game create-game makes from this body: the one an earlier start of this
// draft made and couldn't finish setting up, or a new one. Remembered on the
// draft (made) as soon as it exists, so a retry doesn't leave another half-made
// game, and another Discord thread, behind. Picks changed since (an undo) make
// a new game. `left`: the setup choices the game doesn't have yet; one it has
// isn't sent again, because upstream answers a repeat by taking its log line out.
type Choice = ReturnType<typeof tfGamePayload>["choices"][number];
async function madeGame(ref: FirebaseFirestore.DocumentReference, d: TfDraft, body: string, choices: Choice[]): Promise<{ gameid: string; left: Choice[] }> {
  const hash = createHash("sha256").update(body).digest("hex");
  if (d.made?.hash === hash) {
    const db = await getFirestoreAdmin();
    const game = await db.collection("games").doc(d.made.gameId).get();
    const factions = (game.get("factions") ?? {}) as Record<string, { startswith?: { planetFaction?: string; unitFaction?: string } } | undefined>;
    const has = (c: Choice) => factions[c.factionId]?.startswith?.[c.type === "Planet" ? "planetFaction" : "unitFaction"];
    if (game.get("state.phase") === "SETUP" && choices.every((c) => !has(c) || has(c) === c.subFaction)) return { gameid: d.made.gameId, left: choices.filter((c) => !has(c)) };
  }
  // Upstream's own create-game handler, called in-process.
  const res = await createGame(new Request("http://localhost/api/create-game", { method: "POST", headers: { "Content-Type": "application/json" }, body }));
  const { gameid } = (await res.json()) as { gameid?: string };
  if (!res.ok || !gameid) throw new Error(`create-game answered ${res.status}`);
  await ref.update({ made: { gameId: gameid, hash } });
  return { gameid, left: choices };
}

// discordSaved is false only when the draft's Discord choice didn't reach the game.
export async function startTfGame(id: string): Promise<{ gameId: string; discordSaved?: false }> {
  const db = await getFirestoreAdmin();
  const claimed = await db.runTransaction(async (tx) => {
    const { ref, d } = await read(tx, id);
    if (d.gameId) return { gameId: d.gameId };
    if (status(d).step) throw new TfDraftError(409, "The draft isn't finished.");
    if (d.creating && Date.now() - d.creating < CLAIM_MS) throw new TfDraftError(409, "Another phone is creating the game.");
    const at = Date.now();
    tx.update(ref, { creating: at });
    return { draft: d, ref, at };
  });
  if ("gameId" in claimed) return { gameId: claimed.gameId as string };
  const ref = claimed.ref;
  try {
    const intl = await getIntl("en");
    const { factions, speaker, options, choices } = tfGamePayload(claimed.draft, getFactions(intl) as Record<string, { color?: string }>);
    const { gameid, left } = await madeGame(ref, claimed.draft, JSON.stringify({ factions, speaker, options }), choices);
    // Before the first dataUpdate: each save posts to Discord by the settings it finds.
    const discordSaved = await applyDiscord(ref, gameid);
    // Upstream's dataUpdate handler, called in-process.
    for (const event of left) {
      const r = await dataUpdate(new Request(`http://localhost/api/${gameid}/dataUpdate`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "CHOOSE_TF_FACTION", event, timestamp: Date.now(), gameTime: 0 }),
      }), { params: Promise.resolve({ gameId: gameid }) });
      if (!r.ok) throw new Error(`CHOOSE_TF_FACTION for ${event.factionId} answered ${r.status}`);
    }
    if (!(await endStart(ref, claimed.at, { gameId: gameid, made: FieldValue.delete() }))) throw new TfDraftError(409, START_LOST);
    await dropDiscord(ref);
    // The cards aren't needed once the game exists: everything is public now.
    // Only the seats' key hashes stay (no cards, Keleres seed or PIN hashes),
    // so a phone holding a seat is told the game exists (handOf, 410).
    // A failed clean-up is logged, not a failed start (the TTL removes it).
    const hands = ref.collection(PRIVATE).doc("hands");
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(hands);
      if (!snap.exists) return;
      const seats = (snap.get("seats") ?? {}) as Record<string, SeatRecord>;
      const keysOnly = Object.fromEntries(Object.entries(seats).map(([p, x]) => [p, { keyHash: x.keyHash, claimedAt: x.claimedAt, ...(x.moreKeyHashes ? { moreKeyHashes: x.moreKeyHashes } : {}) }]));
      tx.set(hands, { seats: keysOnly, ...(snap.get("deleteAt") ? { deleteAt: snap.get("deleteAt") } : {}) });
    }).catch((e) => console.error(`tfdraft: ${id}'s hands not cleared`, e));
    return { gameId: gameid, ...(discordSaved ? {} : { discordSaved: false as const }) };
  } catch (e) {
    await endStart(ref, claimed.at);
    throw e;
  }
}
