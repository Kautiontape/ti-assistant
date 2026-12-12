import { NextRequest, NextResponse } from "next/server";

// ktn seam S8 (proxy.ts, docs/ktn/README.md): the app's own body limit for
// /api, behind nginx's (review NEW-SEC-1). Upstream's routes such as
// enterPassword, timerUpdate and setPause parse whatever body arrives before
// any game or password check; nginx's client_max_body_size is what keeps a
// big one out. This refuses a declared Content-Length over the limit before
// the route runs, in case a request ever reaches the app another way.
// A chunked body has no Content-Length, so it still relies on nginx.
// The photo upload (16m) is left out of proxy.ts's matcher: the proxy copies a
// matched request's body and keeps only its first 10 MB.
const KB = 1024;
const DEFAULT_MAX = 256 * KB; // nginx: client_max_body_size at server level
const LIMITS: [RegExp, number][] = [
  [/^\/api\/fork\/photos\//, 16 * KB * KB], // nginx: location /api/fork/photos/
  [/^\/api\/fork\/notes\//, 512 * KB], // nginx: location /api/fork/notes/
];

// For any /api path, the answer proxy.ts gives: a 413 for a body declared over
// the limit, otherwise on to the route. Anything else: undefined.
export function forkApi(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (!pathname.startsWith("/api/") && pathname !== "/api") return;
  const length = request.headers.get("content-length");
  if (length !== null) {
    const max = LIMITS.find(([re]) => re.test(pathname))?.[1] ?? DEFAULT_MAX;
    if (!(Number(length) <= max)) {
      return NextResponse.json(
        { error: "That request is too big." },
        { status: 413, headers: { "Cache-Control": "no-store", Connection: "close" } },
      );
    }
  }
  return NextResponse.next();
}
