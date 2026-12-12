import { NextResponse } from "next/server";
import { validKey, validPin } from "../../../../../src/fork/notes/model";
import { claimSeat, releaseSeat, seatFromRequest, seatsForRequest } from "../../../../../src/fork/server/seats";
import { validGameId } from "../../../../../src/fork/server/storage";

// Seat keys for a game (src/fork/server/seats.ts, docs/ktn/seats-and-notes.md).
// GET: which seat does my X-Seat-Key open, and which seats are set up (on any
// phone)? POST {faction, pin?, newPin?}: claim a free seat, join a taken one with
// its PIN, or (with my key) get a new PIN.
// DELETE ?faction=: give up my seat (refused while it has notes or messages, or
// when my key is for another seat); when other phones joined it with the PIN,
// only my key goes.
const no = { "Cache-Control": "no-store" };
const err = (error: string, status: number, extra: object = {}) => NextResponse.json({ error, ...extra }, { status, headers: no });
const keyOf = (req: Request) => { const k = req.headers.get("x-seat-key"); return validKey(k) ? k : undefined; };

export async function GET(req: Request, { params }: { params: Promise<{ gameId: string }> }) {
  const { gameId } = await params;
  if (!validGameId(gameId)) return err("There's no such game.", 404);
  const { faction, claimed } = await seatsForRequest(gameId, req);
  return NextResponse.json({ faction: faction ?? null, claimed }, { headers: no });
}

export async function POST(req: Request, { params }: { params: Promise<{ gameId: string }> }) {
  const { gameId } = await params;
  if (!validGameId(gameId)) return err("There's no such game.", 404);
  const body = await req.json().catch(() => undefined);
  if (!body || typeof body.faction !== "string" || body.faction.length > 80) return err("Which seat?", 400);
  if (body.pin !== undefined && !validPin(body.pin)) return err("The PIN is 6 digits.", 400, { taken: true });
  const r = await claimSeat(gameId, body.faction, { pin: body.pin, key: keyOf(req), newPin: body.newPin === true });
  if (!r.ok) return err(r.error, r.status, r.taken ? { taken: true } : {});
  return NextResponse.json({ key: r.key, pin: r.pin, joined: r.joined === true }, { headers: no });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ gameId: string }> }) {
  const { gameId } = await params;
  if (!validGameId(gameId)) return err("There's no such game.", 404);
  const key = keyOf(req);
  const faction = key && (await seatFromRequest(gameId, req));
  if (!key || !faction) return err("This phone doesn't hold a seat.", 403);
  // The phone says which seat it means to give up; a key for another seat (the
  // phone switched while asking) is refused rather than freeing the wrong seat.
  const meant = new URL(req.url).searchParams.get("faction");
  if (meant && meant !== faction) return err("This phone's key is for another seat.", 409);
  const r = await releaseSeat(gameId, faction, key);
  if (!r.ok) return err(r.error, r.status);
  return NextResponse.json({ ok: true }, { headers: no });
}
