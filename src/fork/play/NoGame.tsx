"use client";
// /play on a code no game has: say so instead of opening an empty setup screen
// (and without mounting PlayApp, so "Back to game" keeps the real game).
import { cx, kit, RowLink, Rows, rootAttrs, useDevicePrefs } from "../ui/kit";
import styles from "./play.module.scss";

export default function NoGame({ gameId }: { gameId: string }) {
  const { prefs } = useDevicePrefs();
  return (
    <div className={cx(kit.root, styles.root)} {...rootAttrs(prefs)}><main className={styles.main}>
      <section className={kit.card}><h2 className={kit.title}>No game with the code {gameId}</h2>
        <Rows><RowLink href="/" title="Back to the start page" />
          <RowLink href={`/restore/${gameId}`} title="Was this game here before?" detail="If the database lost it, it can be rebuilt from its copies" /></Rows></section>
    </main></div>
  );
}
