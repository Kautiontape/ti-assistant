import { NextResponse } from "next/server";
import { canEditGame, getSession } from "../../../../../server/util/fetch";
import { readJson } from "../../../../../src/fork/server/body";
import { BUCKET_DOWN, DB_DOWN, databaseAnswers, cancelRestore, cleanBy, lostPasswordGame, restoreGame, restoreInfo } from "../../../../../src/fork/server/restore";
import { canCancel } from "../../../../../src/fork/server/savesModel";
import { validGameId } from "../../../../../src/fork/server/storage";
import { getSessionIdFromCookie } from "../../../../../src/util/server";

// Putting a game back to an earlier moment (src/fork/server/restore.ts,
// docs/ktn/recovery.md). The restore screen (/restore/<game>) uses this, and so
// does a plain command when no screen works (docs/ktn/emergency.md):
//   GET                 the game's moments, newest first, and whether the database and the bucket answer
//   GET ?text=1         the same as plain lines, for a terminal
//   POST {to, by}       put the game back to the moment named `to` ("newest" for the newest), done by `by`
//   POST {cancel: true, by}   drop a restore that stopped before it changed anything (it needs no bucket)
// Anyone who may change the game may restore it (a game with a password: only a
// device that has entered it), as with every other change; who did it is kept
// in the game and in the "before" moment. Nothing private is ever in an answer.
const no = { "Cache-Control": "no-store" };
const err = (error: string, status: number) => NextResponse.json({ error }, { status, headers: no });

export async function GET(req: Request, { params }: { params: Promise<{ gameId: string }> }) {
  const { gameId } = await params;
  if (!validGameId(gameId)) return err("There's no such game.", 404);
  const info = await restoreInfo(gameId);
  if (new URL(req.url).searchParams.get("text") === null) return NextResponse.json(info, { headers: no });
  const utc = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
  const restoring = info.game?.restoring;
  const lines = [
    `Game ${gameId}: ${info.game === null ? "the database is not answering" : !info.game.exists ? "NOT in the database (a restore rebuilds it)" : `round ${info.game.round}, ${info.game.phase}`}`
      + `${restoring ? info.game!.underway ? ". A restore is running right now" : `. A RESTORE DID NOT FINISH (to ${restoring.to}): run it again${canCancel(restoring) ? `, or cancel it by sending {"cancel":true}` : ". It can't be cancelled: part of the log is already changed"}` : ""}`,
    !info.storage ? "This server keeps no copies." : !info.bucket ? `The copies can't be reached right now.${info.copies.lastOkAt ? ` Last copy made ${utc(info.copies.lastOkAt)} UTC.` : ""}` : `${info.moments.length} moments, newest first (times in UTC).${info.behind ? " The newest change is not copied yet." : ""}`,
    "",
    ...info.moments.map((m) => `${m.name}  ${utc(m.at)}  round ${m.round ?? "?"} ${m.phase ?? "?"}  ${m.entries ?? "?"} entries  ${m.damaged ? "[LOOKS DAMAGED] " : ""}${m.kind === "before" ? "[BEFORE A RESTORE] " : ""}${m.label}`),
  ];
  return new Response(lines.join("\n") + "\n", { headers: { "Content-Type": "text/plain; charset=utf-8", ...no } });
}

export async function POST(req: Request, { params }: { params: Promise<{ gameId: string }> }) {
  const { gameId } = await params;
  if (!validGameId(gameId)) return err("There's no such game.", 404);
  const read = await readJson(req);
  if (!read.ok) return read.res.status === 413 ? read.res : err("Send {\"to\": \"<moment>\", \"by\": \"<your name>\"}.", 400);
  const body = read.body as { to?: unknown; by?: unknown; cancel?: unknown } | null;
  const cancel = body?.cancel === true;
  if (!body || !cancel && typeof body.to !== "string") return err("Send {\"to\": \"<moment>\", \"by\": \"<your name>\"}.", 400);
  if (!(await databaseAnswers(gameId))) return err(DB_DOWN, 503);
  if (!(await canEditGame(gameId))) return err("This game has a password. Restore it from a device that has entered it.", 403);
  if (cancel) {
    const r = await cancelRestore(gameId, cleanBy(body.by));
    return r.ok ? NextResponse.json(r, { headers: no }) : err(r.error, r.status);
  }
  // The password went with the game: the devices that had entered it are still known (their sessions).
  const lost = await lostPasswordGame(gameId).catch((e) => { console.log(`restore: ${gameId}: did it have a password?`, e); return undefined; });
  if (lost === undefined) return err(BUCKET_DOWN, 503);
  if (lost) {
    const sessionId = await getSessionIdFromCookie();
    const session = sessionId ? await getSession(sessionId) : undefined;
    if (!(session?.games ?? []).includes(gameId)) return err("This game had a password. Rebuild it from a device that had entered it.", 403);
  }
  let to = body.to as string;
  if (to === "newest") {
    const info = await restoreInfo(gameId);
    if (!info.moments.length) return err(info.bucket ? "There are no copies of this game." : "The copies can't be reached right now.", info.bucket ? 404 : 503);
    to = info.moments[0]!.name;
  }
  const r = await restoreGame(gameId, to, cleanBy(body.by));
  return r.ok ? NextResponse.json(r, { headers: no }) : err(r.error, r.status);
}
