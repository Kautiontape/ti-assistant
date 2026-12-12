import { NextResponse } from "next/server";
import { exportGame } from "../../../../../src/fork/server/exportGame";
import { readPrivate } from "../../../../../src/fork/server/private";
import { seatFromRequest } from "../../../../../src/fork/server/seats";
import { exportPath, getBucket, storageReady, validGameId } from "../../../../../src/fork/server/storage";
import { getFirestoreAdmin } from "../../../../../src/util/server";

// The game's permanent export (src/fork/server/exportGame.ts) as a download, for
// the Table tab's "Download the export". Its direct messages stay in only for a
// phone whose X-Seat-Key opens a seat here, once the game is over: the same rule
// as the "All messages" view (../../messages/[gameId]/route.ts). Not under
// /api/fork/export: nginx blocks that prefix, which is the daily job's.
const no = { "Cache-Control": "no-store" };
const missing = () => NextResponse.json({ error: "There's no export for this game yet." }, { status: 404, headers: no });
// One export at a time per game, however many phones tap at once.
const exporting = new Map<string, Promise<unknown>>();
function exportOnce(gameId: string) {
  let p = exporting.get(gameId);
  if (!p) {
    p = exportGame(gameId).finally(() => exporting.delete(gameId));
    exporting.set(gameId, p);
  }
  return p;
}

export async function GET(req: Request, { params }: { params: Promise<{ gameId: string }> }) {
  const { gameId } = await params;
  if (!storageReady() || !validGameId(gameId)) return missing();
  const game = await (await getFirestoreAdmin()).collection("games").doc(gameId).get();
  const over = game.get("state.phase") === "END";
  const file = getBucket().file(exportPath(gameId));
  // A finished game's file is brought up to date first; others wait for the daily job.
  if (over) {
    const [exists] = await file.exists();
    if (!exists || ((await readPrivate(gameId)).exportedUpdate ?? -1) < (game.get("lastUpdate") ?? 0)) await exportOnce(gameId);
  }
  let data: Buffer;
  try {
    [data] = await file.download();
  } catch (e) {
    if ((e as { code?: number }).code === 404) return missing();
    throw e;
  }
  const body = JSON.parse(data.toString("utf8"));
  if (!over || !(await seatFromRequest(gameId, req))) delete body.messages;
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="ti-export-${gameId}.json"`, ...no },
  });
}
