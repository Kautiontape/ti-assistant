import "server-only";
import { NextResponse } from "next/server";

// Reads a fork route's JSON body, refusing one over `max` bytes before parsing
// it (security review SEAMS-2): req.json() would buffer whatever arrives, and
// one big anonymous POST could run the server out of memory. A Content-Length
// over the limit is refused unread; a chunked body is counted as it streams.
const no = { "Cache-Control": "no-store" };
const err = (error: string, status: number) => NextResponse.json({ error }, { status, headers: no });
// A refused body is never read to its end: on a keep-alive socket the sender's
// next request would stall until the socket times out (review NEW-SEC-2), so
// a 413 also closes the connection.
const tooBig = () => {
  const res = err("That request is too big.", 413);
  res.headers.set("Connection", "close");
  return res;
};
const unreadable = () => err("That request isn't readable.", 400);

export type ReadJson = { ok: true; body: unknown } | { ok: false; res: NextResponse };

export async function readJson(req: Request, max = 64 * 1024): Promise<ReadJson> {
  const length = req.headers.get("content-length");
  if (length !== null && !(Number(length) <= max)) return { ok: false, res: tooBig() };
  if (!req.body) return { ok: false, res: unreadable() };
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        reader.cancel().catch(() => {});
        return { ok: false, res: tooBig() };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, res: unreadable() };
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  try {
    const text = new TextDecoder().decode(bytes);
    if (!text.trim()) return { ok: false, res: unreadable() };
    // Every caller reads fields off an object: null, a number or an array isn't one.
    const body: unknown = JSON.parse(text);
    if (typeof body !== "object" || body === null || Array.isArray(body)) return { ok: false, res: unreadable() };
    return { ok: true, body };
  } catch {
    return { ok: false, res: unreadable() };
  }
}
