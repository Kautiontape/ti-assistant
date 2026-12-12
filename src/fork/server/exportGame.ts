import "server-only";
// The permanent copy of a game: everything Firestore deletes after 30 days
// (the game, its full action log, its timers) plus the list of board photos,
// as one JSON file in the bucket. Written when the game ends, when its direct
// messages open or close (afterUpdate.ts), and by the daily job for any game
// changed since its last export, so every game is saved before its expiry.
import { Timestamp } from "firebase-admin/firestore";
import { getFirestoreAdmin } from "../../util/server";
import { endState, readAll, type EndState } from "./messages";
import { writePrivate } from "./private";
import { exportPath, getBucket, listPhotos, photoPath, storageReady } from "./storage";

const toJson = (_key: string, value: unknown) => (value instanceof Timestamp ? value.toDate().toISOString() : value);

// One export at a time per game, however many callers (a save, a photo, the
// timer for messages opening, downloads, the daily job). A call that arrives
// while one runs asks for one more run after it and waits for that, so the last
// file written always comes from a read that started after the last request:
// runs can't finish out of order and leave an older file marked fresh. In
// globalThis so every route bundle shares it.
type Flight = { again: boolean; done: Promise<boolean> };
const flights: Map<string, Flight> = ((globalThis as { __forkExports?: Map<string, Flight> }).__forkExports ??= new Map());

export function exportGame(gameId: string): Promise<boolean> {
  const cur = flights.get(gameId);
  if (cur) { cur.again = true; return cur.done; }
  const f: Flight = { again: false, done: Promise.resolve(false) };
  f.done = (async () => {
    try {
      let ok = false;
      do { f.again = false; ok = await writeExport(gameId); } while (f.again);
      return ok;
    } finally {
      flights.delete(gameId);
    }
  })();
  flights.set(gameId, f);
  return f.done;
}

async function writeExport(gameId: string) {
  if (!storageReady()) return false;
  const db = await getFirestoreAdmin();
  const gameRef = db.collection("games").doc(gameId);
  const [end, log, timers, photos] = await Promise.all([
    endState(gameId),
    gameRef.collection("actionLog").orderBy("timestampMillis").get(),
    db.collection("timers").doc(gameId).get(),
    listPhotos(gameId),
  ]);
  if (!end) return false;
  const { game } = end;
  // Direct messages go in only while they are open to every seat (docs/ktn/seats-and-notes.md).
  const messages = end.open ? await readAll(gameId) : undefined;
  const body = {
    format: "ktn-ti-export",
    version: 1,
    gameId,
    exportedAt: new Date().toISOString(),
    game: game.data(),
    timers: timers.data() ?? null,
    actionLog: log.docs.map((d) => ({ id: d.id, ...d.data() })),
    ...(messages ? { messages } : {}),
    photos: photos.map((p) => ({ ...p, path: photoPath(gameId, p.id), thumbPath: photoPath(gameId, p.id, true) })),
  };
  await getBucket().file(exportPath(gameId)).save(JSON.stringify(body, toJson), {
    resumable: false,
    metadata: { contentType: "application/json", cacheControl: "no-store" },
  });
  // The watermark is the game document's server-set updateTime as read above, never the
  // phone's lastUpdate: a change landing after that read leaves the export stale, not fresh.
  await writePrivate(gameId, { exportedAt: Date.now(), exportedUpdateTime: updateTime(game), exportedMessages: !!messages });
  return true;
}

const updateTime = (game: { updateTime?: Timestamp }) => game.updateTime?.toMillis() ?? 0;

// The export is behind the game: a change since (or a photo, below), or it holds
// direct messages that are no longer open (the game went on), or lacks ones that now are.
export const exportStale = ({ game, priv, open }: EndState) =>
  priv.exportedUpdateTime !== updateTime(game) || !!priv.exportedMessages !== open;

// A board photo added or deleted changes the export's photo list but not the
// game document, so nothing else would notice. A finished game re-exports now;
// any other waits for the daily job. Marked stale either way, so a failed export
// is retried by the next download or daily run. An export already running may
// have listed the photos before this one, and its watermark may land after the
// mark: it is asked to run once more, before the mark, so neither can hide it.
export async function photosChanged(gameId: string) {
  const running = flights.get(gameId);
  if (running) running.again = true;
  const game = await (await getFirestoreAdmin()).collection("games").doc(gameId).get();
  if (!game.exists) return;
  await writePrivate(gameId, { exportedUpdateTime: -1 });
  if (game.get("state.phase") === "END") await exportGame(gameId);
}

// Games changed since their last export (or never exported). The daily job
// runs this, so a game is saved within a day of its last change. Every game is
// looked at (they expire after 30 days, so there are few, and select() reads no
// fields), comparing the server's updateTime with the export's watermark. Also
// every game that has ended or whose export holds messages, so messages that
// opened (or closed) since the last export are caught up too.
export async function exportChangedGames() {
  if (!storageReady()) return { exported: 0, failed: 0 };
  const db = await getFirestoreAdmin();
  const [games, marks, ended, withMessages] = await Promise.all([
    db.collection("games").select().get(),
    db.collection("forkPrivate").select("exportedUpdateTime").get(),
    db.collection("forkPrivate").where("endedAt", ">", 0).select().get(),
    db.collection("forkPrivate").where("exportedMessages", "==", true).select().get(),
  ]);
  const mark = new Map(marks.docs.map((d) => [d.id, d.get("exportedUpdateTime")]));
  const changed = games.docs.filter((g) => mark.get(g.id) !== updateTime(g));
  let exported = 0, failed = 0;
  for (const id of new Set([...changed, ...ended.docs, ...withMessages.docs].map((d) => d.id))) {
    try {
      const end = await endState(id);
      if (!end || !exportStale(end)) continue;
      if (await exportGame(id)) exported++;
    } catch (e) {
      failed++;
      console.log(`export of ${id} failed`, e);
    }
  }
  return { exported, failed };
}
