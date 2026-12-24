"use client";
// What /play shows when a screen crashes: the game is safe on the server, so load it again, or
// load it as someone else, since what crashed may be this seat's own screen.
import { useParams } from "next/navigation";
import { Button, cx, kit, rootAttrs, useDevicePrefs } from "../ui/kit";
import { askedKey } from "./ui";
import styles from "./play.module.scss";

export default function Crashed() {
  const { prefs } = useDevicePrefs();
  const gameId = String(useParams()?.gameId ?? "");
  const reseat = () => {
    // Without a seat, and asking again: the game opens on "Whose phone is this?".
    try { localStorage.removeItem(`play-seat-${gameId}`); localStorage.setItem(askedKey(gameId), "again"); } catch { /* private mode */ }
    window.location.reload();
  };
  return (
    <div className={cx(kit.root, styles.root)} {...rootAttrs(prefs)}><main className={styles.main}>
      <section className={kit.card} role="alert">
        <h2 className={kit.title}>This screen stopped working</h2>
        <p className={kit.sub}>The game is saved, and other phones can carry on. Reload to come back to it.</p>
        <Button kind="primary" size="tall" block onClick={() => window.location.reload()}>Reload</Button>
        <Button block onClick={reseat}>Change seat</Button>
        <Button kind="quiet" block href="/">Back to the start page</Button>
      </section>
    </main></div>
  );
}
