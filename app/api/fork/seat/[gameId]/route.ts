import { NextResponse } from "next/server";
import { validKey, validNewKey, validPin } from "../../../../../src/fork/notes/model";
import { claimSeat, releaseSeat, seatFromRequest, seatsForRequest } from "../../../../../src/fork/server/seats";
import { clientOf } from "../../../../../src/fork/server/seatClaim";
import { validGameId } from "../../../../../src/fork/server/storage";
import { readJson } from "../../../../../src/fork/server/body";

// Seat keys for a game (src/fork/server/seats.ts, docs/ktn/seats-and-notes.md).
// GET: which seat does my X-Seat-Key open, and which seats are set up (on any
// phone)? For my own seat also: am I its owner (the phone that set it up), and,
// if so, how many other phones joined. POST {faction, pin?, newPin?,
// signOutOthers?, newKey?}: claim a free seat (with the key the phone made, newKey,
// so a repeat after a lost answer is recognised), join a taken one with its PIN, or (with
// the owner's key) get a new PIN, or sign every joined phone out with a new PIN.
// DELETE ?faction=: give up my seat. A joined phone drops only its own key; the
// owner frees the seat (refused while it has notes or messages). Refused when
// my key is for another seat.
const no = { "Cache-Control": "no-store" };
const err = (error: string, status: number, extra: object = {}) => NextResponse.json({ error, ...extra }, { status, headers: no });
const keyOf = (req: Request) => { const k = req.headers.get("x-seat-key"); return validKey(k) ? k : undefined; };
export async function GET(req: Request, { params }: { params: Promise<{ gameId: string }> }) {
  const { gameId } = await params;
  if (!validGameId(gameId)) return err("There's no such game.", 404);
  const { faction, claimed, owner, others } = await seatsForRequest(gameId, req);
  return NextResponse.json({ faction: faction ?? null, claimed, ...(faction ? { owner, others } : {}) }, { headers: no });
}

export async function POST(req: Request, { params }: { params: Promise<{ gameId: string }> }) {
  const { gameId } = await params;
  if (!validGameId(gameId)) return err("There's no such game.", 404);
  const read = await readJson(req);
  if (!read.ok && read.res.status === 413) return read.res;
  const body = read.ok ? (read.body as { faction?: unknown; pin?: unknown; newPin?: unknown; signOutOthers?: unknown; newKey?: unknown } | null) : undefined;
  if (!body || typeof body.faction !== "string" || body.faction.length > 80) return err("Which seat?", 400);
  if (body.pin !== undefined && !validPin(body.pin)) return err("The PIN is 6 digits.", 400, { taken: true });
  const r = await claimSeat(gameId, body.faction, { pin: body.pin, key: keyOf(req), newKey: validNewKey(body.newKey) ? body.newKey : undefined, newPin: body.newPin === true, signOutOthers: body.signOutOthers === true, client: clientOf(req) });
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
