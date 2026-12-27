import "server-only";
// Runs after every save through upstream's dataUpdate route (seam S9), once
// the phone has its answer: Discord posts, the permanent export when the
// game has ended or its direct messages opened or closed, and the copy of the
// game that a restore can go back to (saves.ts). Failures are logged
// and never reach the phone.
import { DM_OPEN_GRACE_MS } from "../dms/model";
import { reconcile } from "./discord";
import { exportGame, exportStale } from "./exportGame";
import { endState } from "./messages";
import { copyGame } from "./saves";

export async function forkAfterUpdate(gameId: string) {
  await Promise.all([
    reconcile(gameId).catch((e) => console.log(`discord: ${gameId}`, e)),
    exportIfNeeded(gameId).catch((e) => console.log(`export: ${gameId}`, e)),
    copyGame(gameId), // never fails: it logs, and the next save tries again
  ]);
}

// endState also keeps forkPrivate.endedAt in step with the phase. A finished
// game exports when it ends (no messages yet) and again once its messages open;
// a game that went on after its messages opened exports at once, so the saved
// copy drops them too. Other games wait for the daily job.
async function exportIfNeeded(gameId: string) {
  const end = await endState(gameId);
  if (!end) return;
  if (end.ended && !end.open && end.endedAt !== undefined) exportWhenOpen(gameId, end.endedAt);
  if ((end.ended || end.priv.exportedMessages) && exportStale(end)) await exportGame(gameId);
}

// One timer per game, in memory: a restart loses it, and then the daily job
// (or a download) writes the export with the messages instead.
const waiting = new Map<string, ReturnType<typeof setTimeout>>();
function exportWhenOpen(gameId: string, endedAt: number) {
  if (waiting.has(gameId)) return;
  const t = setTimeout(() => {
    waiting.delete(gameId);
    exportIfNeeded(gameId).catch((e) => console.log(`export: ${gameId}`, e)); // ended again later: sets a new timer
  }, Math.max(0, endedAt + DM_OPEN_GRACE_MS - Date.now()) + 5000);
  t.unref?.();
  waiting.set(gameId, t);
}
