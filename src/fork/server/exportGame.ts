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

export async function exportGame(gameId: string) {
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
  await writePrivate(gameId, { exportedAt: Date.now(), exportedUpdate: game.get("lastUpdate") ?? 0, exportedMessages: !!messages });
  return true;
}

// The export is behind the game: a change since, or it holds direct messages
// that are no longer open (the game went on), or lacks ones that now are.
export const exportStale = ({ game, priv, open }: EndState) =>
  (priv.exportedUpdate ?? -1) < (game.get("lastUpdate") ?? 0) || !!priv.exportedMessages !== open;

// A board photo added or deleted changes the export's photo list but not the
// game's lastUpdate, so nothing else would notice. A finished game re-exports
// now; any other waits for the daily job. Marked stale first either way, so a
// failed export is retried by the next download or daily run.
export async function photosChanged(gameId: string) {
  const game = await (await getFirestoreAdmin()).collection("games").doc(gameId).get();
  if (!game.exists) return;
  await writePrivate(gameId, { exportedUpdate: -1 });
  if (game.get("state.phase") === "END") await exportGame(gameId);
}

// Games changed since their last export (or never exported). The daily job
// runs this, so a game is saved within a day of its last change. It looks back
// 25 days (games expire after 30), so a few days with the job or the bucket
// down still catch up. lastUpdate comes from the phones' clocks, hence the margin.
// Also every game that has ended or whose export holds messages, so messages
// that opened (or closed) since the last export are caught up too.
export async function exportChangedGames() {
  if (!storageReady()) return { exported: 0, failed: 0 };
  const db = await getFirestoreAdmin();
  const since = Date.now() - 25 * 24 * 60 * 60 * 1000;
  const found = await Promise.all([
    db.collection("games").where("lastUpdate", ">=", since).select().get(),
    db.collection("forkPrivate").where("endedAt", ">", 0).select().get(),
    db.collection("forkPrivate").where("exportedMessages", "==", true).select().get(),
  ]);
  let exported = 0, failed = 0;
  for (const id of new Set(found.flatMap((q) => q.docs.map((d) => d.id)))) {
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
