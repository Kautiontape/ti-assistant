import { readMoment, recentMoments } from "../../../../../../src/fork/server/saves";
import { validMoment } from "../../../../../../src/fork/server/savesModel";
import { storageReady, validGameId } from "../../../../../../src/fork/server/storage";
import { sheetHtml } from "../../../../../../src/fork/server/tableSheet";

// The table sheet (src/fork/server/tableSheet.ts): one plain page to carry on on
// paper, from the game's newest copy in the bucket, or from the moment named in
// ?at=. It never asks the database, so it still comes when the database is down.
// It shows what every phone in the game shows, and nothing private.
const page = (status: number, text: string) => new Response(`<!doctype html><meta charset="utf-8"><title>Table sheet</title><p style="font:16px system-ui;padding:16px">${text}</p>`, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });

export async function GET(req: Request, { params }: { params: Promise<{ gameId: string }> }) {
  const { gameId } = await params;
  if (!validGameId(gameId)) return page(404, "There's no such game.");
  if (!storageReady()) return page(503, "This server keeps no copies, so there is no table sheet.");
  try {
    const at = new URL(req.url).searchParams.get("at");
    if (at !== null && !validMoment(at)) return page(404, "There is no copy of this game from that moment.");
    const name = at ?? (await recentMoments(gameId))[0]?.name;
    const copy = name ? await readMoment(gameId, name) : undefined;
    if (!copy) return page(404, "There is no copy of this game yet. A copy is made after every change.");
    return new Response(await sheetHtml(copy), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  } catch (e) {
    console.log(`sheet: ${gameId}`, e);
    return page(503, "The copies can't be reached right now. Use what the phones still show, and don't reload them.");
  }
}
