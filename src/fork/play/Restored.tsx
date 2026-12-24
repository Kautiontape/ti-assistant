"use client";
// What a phone shows when the game is put back to an earlier moment
// (src/fork/server/restore.ts, docs/ktn/recovery.md). While a restore runs the
// game's state carries forkRestore, and the screen is covered: the log is
// changing under it and every save is refused. When one has finished
// (forkRestored has a new id) any open sheet closes, since it was opened on the
// game as it was, and the phone says who put the game back and to when.
import { useEffect, useRef, useState } from "react";
import { useGameState } from "../../context/stateDataHooks";
import { momentAt, restoreSeen, type Restored, type Restoring } from "../server/savesModel";
import { useBackCloses } from "../ui/back";
import { Button, kit } from "../ui/kit";

export const clock = (ms?: number) => (ms ? new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "an earlier moment");

export function RestoreWatch({ gameId, closeSheets }: { gameId: string; closeSheets: () => void }) {
  const state = useGameState() as GameState & { forkRestore?: Restoring; forkRestored?: Restored };
  const id = restoreSeen(state);
  const shown = useRef(id); // the restore this screen last showed
  const [told, setTold] = useState<Restored>();
  const running = state.forkRestore?.running ? state.forkRestore : undefined;
  const [, tick] = useState(0);
  useEffect(() => {
    if (id === shown.current) return;
    shown.current = id;
    closeSheets();
    setTold(state.forkRestored);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  // Back closes the notice, as OK does. While a restore runs there is nothing to close, and the phone stays in the game.
  useBackCloses(() => { if (!running) setTold(undefined); }, !!running || !!told);
  useEffect(() => {
    if (!running) return;
    closeSheets();
    const t = setInterval(() => tick((n) => n + 1), 5000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running?.id]);

  if (running) {
    const stuck = Date.now() - running.at > 60_000;
    return (
      <div className={kit.scrim}>
        <section className={kit.sheet} role="alertdialog" aria-modal="true" aria-label="The game is being put back">
          <header><h2>{stuck ? "A restore didn't finish" : "Putting the game back…"}</h2></header>
          <p>{running.by} is putting the game back to how it was at {clock(momentAt(running.to))}. Nothing can be saved until that is done.</p>
          {stuck ? <p>It started at {clock(running.at)} and seems to have stopped. Open Restore and run it again: it picks up where it stopped.</p> : <p className={kit.sub}>This takes a few seconds.</p>}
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
        <p className={kit.sub}>Not what the table wanted? The Table tab has “Restore an earlier moment”: the game from just before this is at the top of its list.</p>
        <Button kind="primary" block onClick={() => setTold(undefined)}>OK</Button>
      </section>
    </div>
  );
}
