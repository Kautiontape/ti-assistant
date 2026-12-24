import { NextResponse } from "next/server";
import { validNewKey } from "../../../../../src/fork/notes/model";
import { readJson } from "../../../../../src/fork/server/body";
import { clientOf } from "../../../../../src/fork/server/seatClaim";
import { changeTfDraft, handOf, startTfGame, TfDraftError } from "../../../../../src/fork/tfdraft/server";
import { claimDraftSeat } from "../../../../../src/fork/tfdraft/seats";

function fail(e: unknown) {
  if (e instanceof TfDraftError) return NextResponse.json({ error: e.message, ...e.extra }, { status: e.status });
  console.error(e);
  return NextResponse.json({ error: "The server couldn't do that. Try again." }, { status: 500 });
}

// The seat key this phone sent (X-Seat-Key); an overlong one is ignored.
function seatKey(req: Request) {
  const key = req.headers.get("x-seat-key");
  return key && key.length <= 64 ? key : undefined;
}

// One player's own cards (?player=N), for a phone holding that seat's key.
// Hands aren't readable from the browser.
export async function GET(req: Request, { params }: RouteContext<"/api/fork/tfdraft/[draftId]">) {
  const { draftId } = await params;
  try {
    const player = new URL(req.url).searchParams.get("player") ?? "";
    if (!/^\d{1,2}$/.test(player)) return NextResponse.json({ error: "No such player." }, { status: 400 });
    return NextResponse.json(await handOf(draftId, Number(player), seatKey(req)));
  } catch (e) {
    return fail(e);
  }
}

// Claiming a seat ({action: "claim", player, pin?, newPin?, signOutOthers?, newKey?}; as
// /play's seats, only the phone that claimed it first may ask for a new PIN or
// sign the other phones out), a pick, a secret pick, an undo, or creating the game once the draft is done
// ({ gameId }, with discordSaved: false if the draft's Discord choice didn't save).
export async function POST(req: Request, { params }: RouteContext<"/api/fork/tfdraft/[draftId]">) {
  const { draftId } = await params;
  const read = await readJson(req);
  if (!read.ok) return read.res;
  try {
    const body = read.body as Record<string, unknown>;
    if (body.action === "start") return NextResponse.json(await startTfGame(draftId));
    if (body.action === "claim") {
      const r = await claimDraftSeat(draftId, body.player, { key: seatKey(req), newKey: validNewKey(body.newKey) ? body.newKey : undefined, pin: typeof body.pin === "string" ? body.pin.slice(0, 12) : undefined, newPin: body.newPin === true, signOutOthers: body.signOutOthers === true, client: clientOf(req) });
      if (!r.ok) return NextResponse.json({ error: r.error, ...(r.taken ? { taken: true } : {}) }, { status: r.status });
      // others: with the owner's new PIN, how many other phones are still on the seat.
      return NextResponse.json({ key: r.key, ...(r.pin ? { pin: r.pin } : {}), ...(r.others !== undefined ? { others: r.others } : {}) });
    }
    return NextResponse.json(await changeTfDraft(draftId, body, seatKey(req)));
  } catch (e) {
    return fail(e);
  }
}
