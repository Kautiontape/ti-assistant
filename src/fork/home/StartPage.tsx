"use client";
// The fork's start page at the site's base address (seam S8 in proxy.ts): back
// to the last game, join one on /play by its code, or start a game or a Milty
// draft. Upstream's home page also links Archive, Stats, Supporters and "Help
// support"; this copy doesn't run those (Stats reads upstream's own storage).
import { doc, getDoc } from "firebase/firestore";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import DBConnection from "../../data/DBConnection";
import styles from "../play/play.module.scss";
import { Button, cx, kit, RowLink, Rows, rootAttrs, useDevicePrefs } from "../ui/kit";

type Recent = { gameId: string; seat: string };

// Games this device has opened: seated ones (PlayApp's useSeat keeps
// "play-seat-<id>") and watched ones ("play-games", newest first). The last one
// opened ("play-last") comes first, then "play-games" order, then the rest by id.
function useRecentGames() {
  const [games, setGames] = useState<Recent[]>([]);
  const [last, setLast] = useState<string>();
  useEffect(() => {
    try {
      const seats = new Map<string, string>();
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) ?? "";
        const m = k.match(/^play-seat-(?!key-)(.+)$/); // not the seat keys (play-seat-key-<id>[-<faction>]): those are credentials
        if (m) seats.set(m[1]!, localStorage.getItem(k) ?? "");
      }
      let seen: unknown = [];
      try { seen = JSON.parse(localStorage.getItem("play-games") ?? "[]"); } catch { /* bad JSON: ignore it */ }
      const order = Array.isArray(seen) ? seen.filter((g): g is string => typeof g === "string" && !!g) : [];
      const l = localStorage.getItem("play-last") ?? undefined;
      const rank = (id: string) => (id === l ? -1 : order.includes(id) ? order.indexOf(id) : order.length);
      const ids = [...new Set([...seats.keys(), ...order])];
      setGames(ids.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).map((gameId) => ({ gameId, seat: seats.get(gameId) ?? "" })));
      setLast(l);
    } catch { /* private mode: no recent games */ }
  }, []);
  return { games, last };
}

export default function StartPage() {
  const router = useRouter();
  const { prefs } = useDevicePrefs();
  const { games, last } = useRecentGames();
  const [code, setCode] = useState("");
  const [checking, setChecking] = useState(false);
  const [joinMsg, setJoinMsg] = useState<string>();
  // Only codes of games that exist open /play: a typo would otherwise open an
  // empty "Set up the game" screen and take over "Back to game".
  const join = async () => {
    if (!code || checking) return;
    const id = code.match(/\/(?:play|game|draft\/tf|draft)\/([^/?#\s]+)/)?.[1] ?? code; // a pasted link works too
    setChecking(true);
    setJoinMsg(undefined);
    try {
      const found = !id.includes("/") && (await getDoc(doc(DBConnection.get(), "games", id))).exists();
      if (found) { router.push(`/play/${id}`); return; }
      // A table shares one code, and before the game exists it's the draft's.
      const draft = id.includes("/") ? undefined : (await getDoc(doc(DBConnection.get(), "forkDrafts", id))).data();
      if (draft) { router.push(draft.format === "twilightsFall" ? `/draft/tf/${id}` : `/draft/${id}`); return; }
      setJoinMsg(`No game with the code ${id}, and no draft. Capital and small letters count: jw isn't JW. A game's code is on its Table tab, a draft's near the bottom of its page.`);
    } catch {
      setJoinMsg("Couldn't check that code. Check the connection and try again.");
    }
    setChecking(false);
  };
  return (
    <div className={cx(kit.root, styles.root)} {...rootAttrs(prefs)}>
      <header className={styles.top}>
        <div className={styles.phase}><span className={styles.phaseName}>TI Assistant</span><span className={styles.round}>Kautiontape</span></div>
      </header>
      <main className={styles.main}>
        <section className={kit.card} aria-label="Play">
          <p className={kit.eyebrow}><span>Play</span></p>
          {last ? <Button kind="primary" size="tall" block href={`/play/${last}`} detail={games.find((g) => g.gameId === last)?.seat}>Back to game {last}</Button> : null}
          <form className={kit.line} onSubmit={(e) => { e.preventDefault(); void join(); }}>
            <input className={kit.search} id="start-game-code" placeholder="Game or draft code" value={code} onChange={(e) => { setCode(e.target.value.trim()); setJoinMsg(undefined); }}
              aria-label="Game code" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            <Button size="small" type="submit" disabled={!code || checking}>Join</Button>
          </form>
          {joinMsg ? <p className={kit.sub} role="status">{joinMsg}</p> : null}
          {games.filter((g) => g.gameId !== last).length ? (
            <Rows label="Games on this device">
              {games.filter((g) => g.gameId !== last).map((g) => <RowLink key={g.gameId} href={`/play/${g.gameId}`} title={`Game ${g.gameId}`} detail={g.seat || "Watching"} />)}
            </Rows>
          ) : null}
        </section>
        <section className={kit.card} aria-label="Start">
          <p className={kit.eyebrow}><span>Start</span></p>
          <Rows>
            <RowLink href="/draft" title="Milty draft" detail="Draft slices, factions and seats, then the game is set up from them" />
            <RowLink href="/draft/tf" title="Twilight's Fall draft" detail="Nucleus, Milty or Milty EQ maps, reference cards and Kings, by the rulebook or tidraft" />
            <RowLink href="/start/new" title="New game" detail="Choose factions, colours, the map and options" />
            <RowLink href="/map-builder" external title="Map builder" detail="Upstream's map builder" />
            <RowLink href="/FAQ" external title="FAQ" detail="Upstream's answers to common questions about the app" />
          </Rows>
        </section>
        <p className={kit.sub}>Built on <a href="https://www.ti-assistant.com" style={{ color: "inherit" }}>TI Assistant</a>. Not affiliated with Fantasy Flight Games.</p>
      </main>
    </div>
  );
}
