// What an event says, as one string whatever the order of its keys (Firestore
// doesn't keep a map's key order), so the phone and the server's guard
// (src/fork/server/guard.ts) can tell whether a vote or rider is still the one
// the phone showed.
export function eventKey(event: unknown): string {
  const norm = (v: unknown): unknown => v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => [k, norm((v as Record<string, unknown>)[k])]))
    : Array.isArray(v) ? v.map(norm) : v;
  return JSON.stringify(norm(event ?? null));
}
