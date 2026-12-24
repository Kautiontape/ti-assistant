import "server-only";
// forkMessages/<gameId>__<a>__<b>: one document per pair of seats (a < b), with
// the conversation as an array (capped, see DM_LIMITS). No Firestore rule lets a
// browser read it; it expires with the game (deleteAt; setup-ttl.sh).
import { FieldValue, Timestamp, type DocumentSnapshot } from "firebase-admin/firestore";
import { getFirestoreAdmin } from "../../util/server";
import { DM_LIMITS, dmsOpen, nextAt, pairId, pairOf, roomFor, type Line, type Msg } from "../dms/model";
import { keptAs, namesOf, playedAs } from "../notes/sides";
import type { GamePrivate } from "./private";
import { stillHolds } from "./seats";

type Stored = { gameId: string; a: string; b: string; msgs: Msg[] };

// Conversations are stored under the names their seats are stored under, and told in the names now in the game (sides.ts).
type Names = Pick<GameInfo, "factions" | "seats">;
const linesOf = (d: Stored, { seats, factions }: Names): Line[] => {
  const name = (f: string) => playedAs(seats, factions, f);
  return (d.msgs ?? []).map((m) => ({ from: name(m.f), to: name(m.f === d.a ? d.b : d.a), text: m.t, at: m.at }));
};

export type EndState = { game: DocumentSnapshot; priv: GamePrivate; ended: boolean; endedAt?: number; open: boolean };

// Whether the game is over (phase END) and its messages open to every seat
// (DM_OPEN_GRACE_MS after the server first saw it over; docs/ktn/seats-and-notes.md).
// forkPrivate.endedAt follows the live phase: set the first time the game is
// seen over, cleared the first time it isn't. afterUpdate keeps it in step after
// every save, and every reader repairs it too, so a failed afterUpdate starts the
// grace late (closed) instead of leaving an old endedAt that opens a later end at once.
// Undefined when there is no such game.
export async function endState(gameId: string): Promise<EndState | undefined> {
  const db = await getFirestoreAdmin();
  const gameRef = db.collection("games").doc(gameId), privRef = db.collection("forkPrivate").doc(gameId);
  const inStep = (g: DocumentSnapshot, p: DocumentSnapshot) => (g.get("state.phase") === "END") === (typeof p.get("endedAt") === "number");
  const both = async (get: Promise<DocumentSnapshot[]>) => (await get) as [DocumentSnapshot, DocumentSnapshot];
  const [g0, p0] = await both(db.getAll(gameRef, privRef));
  let game = g0, priv = (p0.data() ?? {}) as GamePrivate;
  if (game.exists && !inStep(game, p0)) {
    // With the game read in the same transaction, a save landing meanwhile can't leave endedAt out of step.
    [game, priv] = await db.runTransaction(async (tx) => {
      const [g, q] = await both(tx.getAll(gameRef, privRef));
      const cur = (q.data() ?? {}) as GamePrivate;
      if (!g.exists || inStep(g, q)) return [g, cur] as const;
      const endedAt = g.get("state.phase") === "END" ? Date.now() : undefined;
      tx.set(privRef, { endedAt: endedAt ?? FieldValue.delete(), ...(g.get("deleteAt") ? { deleteAt: g.get("deleteAt") } : {}) }, { merge: true });
      return [g, { ...cur, endedAt }] as const;
    });
  }
  if (!game.exists) return;
  const ended = game.get("state.phase") === "END";
  return { game, priv, ended, endedAt: priv.endedAt, open: dmsOpen(ended, priv.endedAt) };
}

export type GameInfo = { factions: string[]; seats: NonNullable<GamePrivate["seats"]>; claimed: string[]; over: boolean; open: boolean; deleteAt?: Timestamp };
export async function gameInfo(gameId: string): Promise<GameInfo | undefined> {
  const s = await endState(gameId);
  if (!s) return;
  const factions = Object.keys(s.game.get("factions") ?? {}), seats = s.priv.seats ?? {};
  return { factions, seats, claimed: Object.keys(seats).map((f) => playedAs(seats, factions, f)), over: s.ended, open: s.open, deleteAt: s.game.get("deleteAt") as Timestamp | undefined };
}

// Everything this seat (the name it is stored under) has sent or received (one read per other
// seat, or per name when a seat has two).
export async function readSeat(gameId: string, me: string, game: Names): Promise<Line[]> {
  const db = await getFirestoreAdmin();
  const mine = namesOf(game.seats, me);
  const others = game.factions.flatMap((f) => namesOf(game.seats, f)).filter((f) => !mine.includes(f));
  const refs = others.flatMap((o) => mine.map((m) => db.collection("forkMessages").doc(pairId(gameId, m, o))));
  if (!refs.length) return [];
  return (await db.getAll(...refs)).flatMap((s) => (s.exists ? linesOf(s.data() as Stored, game) : []));
}

// Every conversation in a game, oldest first. Callers only use it once the messages are open (endState).
export async function readAll(gameId: string): Promise<Line[]> {
  const db = await getFirestoreAdmin();
  const [snap, game] = await Promise.all([db.collection("forkMessages").where("gameId", "==", gameId).get(), gameInfo(gameId)]);
  return snap.docs.flatMap((s) => linesOf(s.data() as Stored, game ?? { factions: [], seats: {} })).sort((x, y) => x.at - y.at);
}

export type SendResult = { ok: true; at: number; text: string } | { ok: false; status: number; error: string };

// Sends from a seat only while the request's key opens it, and to a seat only once a
// phone has set it up: whoever sets a free seat up reads its messages, so one sent
// before that could be read by anyone. Both are checked in the same transaction, so a
// seat given up meanwhile, the sender's or the receiver's, can't be left with a message.
// A message whose id this seat has sent already (the answer was lost, so the phone sent it
// again) is not stored again: the answer is the stored one.
// `from` is the name the sender's seat is stored under, `to` the receiver's in the game.
export async function sendMessage(req: Request, gameId: string, from: string, to: string, text: string, id?: string, deleteAt?: Timestamp): Promise<SendResult> {
  const db = await getFirestoreAdmin();
  return db.runTransaction<SendResult>(async (tx) => {
    const seats = await stillHolds(tx, gameId, from, req);
    if (!seats) return { ok: false, status: 403, error: "Messages belong to a seat. Pick yours first." };
    const other = keptAs(seats, to);
    if (!seats[other]) return { ok: false, status: 409, error: `${to} hasn't set up their seat yet, so whoever sets it up first could read this. Ask them to open the game on their phone and set up their seat, then send it.` };
    const ref = db.collection("forkMessages").doc(pairId(gameId, from, other)), [a, b] = pairOf(from, other);
    const cur = ((await tx.get(ref)).data() as Stored | undefined)?.msgs ?? [];
    const sent = id && cur.find((m) => m.id === id && m.f === from);
    if (sent) return { ok: true, at: sent.at, text: sent.t };
    if (!roomFor(cur, text)) return { ok: false, status: 413, error: `This conversation is full (${DM_LIMITS.messages} messages).` };
    const m: Msg = { f: from, t: text, at: nextAt(cur), ...(id ? { id } : {}) };
    tx.set(ref, { gameId, a, b, msgs: [...cur, m], ...(deleteAt ? { deleteAt } : {}) });
    return { ok: true, at: m.at, text };
  });
}

// Whether a seat is in any conversation. A seat that has messages stays claimed
// when its phone leaves, like one with notes, so the next claimant can't read them.
export async function hasMessages(gameId: string, faction: string): Promise<boolean> {
  const db = await getFirestoreAdmin();
  const snap = await db.collection("forkMessages").where("gameId", "==", gameId).get();
  return snap.docs.some((s) => { const d = s.data() as Stored; return (d.a === faction || d.b === faction) && d.msgs?.length > 0; });
}
