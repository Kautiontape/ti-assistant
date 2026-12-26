"use client";
// What a phone shows when the game is put back to an earlier moment
// (src/fork/server/restore.ts, docs/ktn/recovery.md). While a restore runs the
// game's state carries forkRestore, and the screen is covered: the log is
// changing under it and every save is refused. When one has finished
// (forkRestored has a new id) every open window closes, since it was opened on the
// game as it was, and the phone says who put the game back and to when. PlayApp
// draws this last, so it lies over a window that opens after all.
import { useEffect, useRef, useState } from "react";
import { useGameState } from "../../context/stateDataHooks";
import { momentAt, restoreSeen, type Restored, type Restoring } from "../server/savesModel";
import { closeWindows, useBackCloses } from "../ui/back";
import { Button, kit } from "../ui/kit";

export const clock = (ms?: number) => (ms ? new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "an earlier moment");

// The last restore whose notice this device has closed. A page can come back with an older game first (Forward, or a
// phase change undone, which puts the older mark back too), and then the same restore looks new.
const closedKey = (gameId: string) => `play-restored-${gameId}`;
const closedOn = (gameId: string) => { try { return Number(localStorage.getItem(closedKey(gameId))) || 0; } catch { return 0; } };
const rememberClosed = (gameId: string, id: number) => { try { localStorage.setItem(closedKey(gameId), String(id)); } catch { /* private mode: it may be shown again */ } };

export function RestoreWatch({ gameId, closeSheets }: { gameId: string; closeSheets: () => void }) {
  const state = useGameState() as GameState & { forkRestore?: Restoring; forkRestored?: Restored };
  const id = restoreSeen(state);
  const newest = useRef(id); // the newest restore this screen has seen; the ids are times
  const [told, setTold] = useState<Restored>();
  const running = state.forkRestore?.running ? state.forkRestore : undefined;
  const [, tick] = useState(0);
  const since = useRef<{ id: number; at: number }>(undefined); // when this phone first saw the restore that runs
  useEffect(() => {
    if (id === newest.current) return;
    closeSheets();
    if (id < newest.current) return; // an older mark, back with an undone phase change
    newest.current = id;
    closeWindows(); // a splice, an edict's list, a card's text: windows PlayApp doesn't know of
    if (id <= closedOn(gameId)) return; // told already on this device
    setTold(state.forkRestored);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  const close = () => { if (told) rememberClosed(gameId, told.id); setTold(undefined); };
  // Back closes the notice, as OK does. While a restore runs there is nothing to close, and the phone stays in the game.
  useBackCloses(() => { if (!running) close(); }, !!running || !!told);
  useEffect(() => {
    if (!running) return;
    closeSheets();
    closeWindows();
    since.current = { id: running.id, at: Date.now() };
    const t = setInterval(() => tick((n) => n + 1), 3000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running?.id]);

  if (running) {
    // A restore takes a few seconds. By this phone's own watch, since its clock and the server's can differ;
    // by the mark's time only when that is long ago (a phone that opened the game later).
    const seen = since.current?.id === running.id ? Date.now() - since.current.at : 0;
    const stuck = seen > 15_000 || Date.now() - running.at > 60_000;
    return (
      <div className={kit.scrim}>
        <section className={kit.sheet} role="alertdialog" aria-modal="true" aria-label="The game is being put back">
          <header><h2>{stuck ? "A restore didn't finish" : "Putting the game back…"}</h2></header>
          <p>{running.by} is putting the game back to how it was at {clock(momentAt(running.to))}. Nothing can be saved until that is done.</p>
          {stuck ? <p>It started at {clock(running.at)} and seems to have stopped. Open Restore to finish it, or to cancel it if it hadn't changed anything yet.</p> : <p className={kit.sub}>This takes a few seconds.</p>}
          {stuck ? <Button kind="primary" block href={`/restore/${gameId}`}>Open Restore</Button> : null}
        </section>
      </div>
    );
  }
  if (!told) return null;
  return (
    <div className={kit.scrim}>
      <section className={kit.sheet} role="alertdialog" aria-modal="true" aria-label="The game was put back">
        <header><h2>The game was put back</h2></header>
        <p>{told.by} put the game back to how it was at {clock(momentAt(told.to))}. Anything entered after that is gone from the game. Check the table, then carry on.</p>
        <p className={kit.sub}>Not what the table wanted? The Table tab has “Restore an earlier moment”: {told.kind === "rebuild" ? "pick another moment from its list" : "the game from just before this is near the top of its list, marked “Before a restore”"}.</p>
        <Button kind="primary" block onClick={close}>OK</Button>
      </section>
    </div>
  );
}
