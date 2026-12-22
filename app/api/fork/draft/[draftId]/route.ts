import { NextResponse } from "next/server";
import { changeDraft, DraftError, startGame } from "../../../../../src/fork/draft/server";
import { readJson } from "../../../../../src/fork/server/body";

// A pick, an undo, a reroll, or creating the game once the draft is done
// ({ gameId }, with discordSaved: false if the draft's Discord choice didn't save).
export async function POST(req: Request, { params }: RouteContext<"/api/fork/draft/[draftId]">) {
  const { draftId } = await params;
  const read = await readJson(req);
  if (!read.ok) return read.res;
  try {
    const body = read.body as Record<string, unknown>;
    if (body.action === "start") return NextResponse.json(await startGame(draftId));
    return NextResponse.json(await changeDraft(draftId, body));
  } catch (e) {
    if (e instanceof DraftError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error(e);
    return NextResponse.json({ error: "The server couldn't do that. Try again." }, { status: 500 });
  }
}
