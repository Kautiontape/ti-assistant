"use client";
// The restore screen: put a game back to how it was after any earlier change
// (docs/ktn/recovery.md). It asks the server only for the game's moments
// (/api/fork/restore/<game>), never for the game itself, so it opens when the
// game is missing from the database or when /play is broken. One confirm, in
// plain words: which moment, what is lost, who is doing it.
import { useCallback, useEffect, useState } from "react";
import styles from "../play/play.module.scss";
import type { RestoreInfo } from "../server/restore";
import type { Moment } from "../server/saves";
import { canCancel, momentAt } from "../server/savesModel";
import { Button, cx, kit, RowAction, RowLink, Rows, rootAttrs, Sheet, Tag, useDevicePrefs } from "../ui/kit";

const PHASES: Record<string, string> = { SETUP: "setup", STRATEGY: "strategy phase", ACTION: "action phase", STATUS: "status phase", AGENDA: "agenda phase", EDICT: "edict phase", END: "game over" };
const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
const day = (ms: number) => (new Date(ms).toDateString() === new Date().toDateString() ? "" : `${new Date(ms).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}, `);
const when = (ms: number) => `${day(ms)}${time(ms)}`;
const ago = (ms: number) => { const s = Math.max(0, Math.round((Date.now() - ms) / 1000)); return s < 90 ? `${s} seconds ago` : s < 5400 ? `${Math.round(s / 60)} minutes ago` : `${Math.round(s / 3600)} hours ago`; };
const place = (m: { round?: number; phase?: string }) => (m.round !== undefined ? `Round ${m.round}, ${PHASES[m.phase ?? ""] ?? m.phase ?? "?"}` : "");
// What a moment is after, in words. The sentences for a splice start with the player's name and the copy puts it before
// them again ("Radiant Aur Radiant Aur joined the splice"): once is enough, also for the copies already made.
const change = (m: { label: string }) => m.label.replace(/^(.+?) \1 /, "$1 ");

type Done = { to: Moment; kind: "rewind" | "rebuild"; tookMs: number };

export default function RestorePage({ gameId }: { gameId: string }) {
  const { prefs } = useDevicePrefs();
  const [info, setInfo] = useState<RestoreInfo>();
  const [failed, setFailed] = useState<string>();
  const [asking, setAsking] = useState<Moment>();
  const [by, setBy] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<Done>();
  const [cancelled, setCancelled] = useState(false);
  const [notCancelled, setNotCancelled] = useState<string>();
  const [shown, setShown] = useState(40);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/fork/restore/${gameId}`, { cache: "no-store", signal: AbortSignal.timeout(30_000) });
      if (!r.ok) throw new Error(String(r.status));
      setInfo(await r.json());
      setFailed(undefined);
    } catch {
      setFailed("The server isn't answering. This page needs it: check the connection, or see the emergency guide.");
    }
  }, [gameId]);
  useEffect(() => {
    void load();
    const t = setInterval(() => { if (!document.hidden) void load(); }, 10_000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    // Who is doing this: the seat this device plays, until they type a name.
    try { setBy((localStorage.getItem(`play-seat-${gameId}`) ?? "").slice(0, 60)); } catch { /* private mode */ }
  }, [gameId]);

  const restore = async (m: Moment) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const r = await fetch(`/api/fork/restore/${gameId}`, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify({ to: m.name, by: by.trim() || "someone" }), signal: AbortSignal.timeout(120_000) });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) { setError(typeof body.error === "string" ? body.error : "The restore didn't finish. Tap it again: it picks up where it stopped."); return; }
      setCancelled(false);
      setDone({ to: m, kind: body.kind, tookMs: body.tookMs });
      setAsking(undefined);
      await load();
    } catch {
      setError("No answer from the server. Tap it again: a restore that was cut short picks up where it stopped.");
    } finally {
      setBusy(false);
    }
  };

  // A restore that stopped before it changed anything: dropped, without the bucket.
  const cancel = async () => {
    if (busy) return;
    setBusy(true);
    setNotCancelled(undefined);
    try {
      const r = await fetch(`/api/fork/restore/${gameId}`, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify({ cancel: true, by: by.trim() || "someone" }), signal: AbortSignal.timeout(30_000) });
      const body = await r.json().catch(() => ({}));
      if (r.ok) {
        setCancelled(true);
        setDone(undefined);
        setInfo((i) => (i?.game ? { ...i, game: { ...i.game, restoring: undefined } } : i)); // the list can take 10 s to answer when the bucket is down
      } else setNotCancelled(typeof body.error === "string" ? body.error : "The restore wasn't cancelled. Try again.");
      await load();
    } catch {
      setNotCancelled("No answer from the server. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const moments = info?.moments ?? [];
  const game = info?.game;
  const missing = game?.exists === false;
  const cut = game?.restoring;
  const cutTo = cut && moments.find((x) => x.name === cut.to);
  // What putting `m` back takes away, by the log: quick saves share a copy, so the copies since don't tell. "About",
  // because an Undo since takes an entry off too.
  const lost = (m: Moment) => {
    const now = game?.entries, then = m.entries;
    if (m.name === moments[0]?.name && !info?.behind && (now === undefined || now === then)) return "Nothing was entered after that moment.";
    if (now === undefined || then === undefined || now === then) return "Everything entered after that moment will be gone from the game.";
    if (now < then) return `The game has ${now} log entries now and had ${then} then: what is missing comes back, and anything entered since will be gone.`;
    return `Everything entered after that moment (about ${now - then} ${now - then === 1 ? "change" : "changes"}) will be gone from the game.`;
  };
  const status = !info ? "Looking for this game's copies…"
    : info.game === null ? "The database isn't answering, so the game can't be restored right now. The table sheet below still works."
    : missing ? "This game isn't in the database. Restoring a moment rebuilds it, with its seats, notes and messages."
    : `The game is in round ${game?.round}, ${PHASES[game?.phase ?? ""] ?? game?.phase}.`;
  const copies = !info ? undefined
    : !info.storage ? "This server keeps no copies, so there is nothing to restore from."
    : !info.bucket ? `The copies can't be reached right now.${info.copies.lastOkAt ? ` The last copy was made at ${when(info.copies.lastOkAt)} (${ago(info.copies.lastOkAt)}).` : ""}`
    : !moments.length ? "There are no copies of this game yet. One is made after every change."
    : `The newest copy is from ${when(moments[0]!.at)} (${ago(moments[0]!.at)}).${info.behind ? " The newest change isn't copied yet: it will be in a few seconds, or, if it was a name, a colour or a setting, with the next change in the game." : ""}`;

  return (
    <div className={cx(kit.root, styles.root)} {...rootAttrs(prefs)}><main className={styles.main}>
      <section className={kit.card} aria-label="Restore">
        <p className={kit.eyebrow}><span>Restore</span><span className={kit.num}>{gameId}</span></p>
        <h2 className={kit.title}>Put game {gameId} back to an earlier moment</h2>
        <p className={kit.sub}>{status}</p>
        {copies ? <p className={kit.sub}>{copies}</p> : null}
        {failed ? <p role="alert">{failed}</p> : null}
        {cut && game?.underway && !busy ? <p className={kit.sub} role="status">{cut.by} is putting the game back to {when(momentAt(cut.to) ?? cut.at)} right now.</p> : null}
        {cut && !game?.underway ? (
          <div className={kit.banner} role="alert" style={{ display: "grid" }}>
            <span>
              A restore to {when(momentAt(cut.to) ?? cut.at)} by {cut.by} didn't finish, and nothing can be saved until {canCancel(cut) ? "it is finished or cancelled. It hadn't changed anything yet." : "it is finished. It can't be cancelled: part of the log is already changed."}
              {info?.bucket === false ? " It can't be finished while the copies can't be reached." : ""}
            </span>
            <span className={kit.line}>
              {canCancel(cut) ? <Button size="small" disabled={busy} onClick={() => void cancel()}>Cancel the restore</Button> : null}
              <Button size="small" kind="primary" disabled={busy || !cutTo} onClick={() => { if (cutTo) setAsking(cutTo); }}>Finish it</Button>
            </span>
          </div>
        ) : null}
        {notCancelled ? <p role="alert">{notCancelled}</p> : null}
        {cancelled && !cut ? <div className={kit.banner} role="status"><span className={kit.grow}>The restore was cancelled. The game is as it was, and changes can be saved again.</span></div> : null}
        {done ? (
          <div className={kit.banner} role="status">
            <span className={kit.grow}>The game is back to how it was at {when(done.to.at)}{done.kind === "rebuild" ? " (rebuilt in the database)" : ""}. Every open phone shows it now. {done.kind === "rebuild" ? "Not the moment you wanted? Pick another moment from the list." : "To undo this, restore the moment marked “Before a restore”: it is near the top of the list, under the restored game."}</span>
          </div>
        ) : null}
        <Rows>
          <RowLink href={`/play/${gameId}`} title="Back to the game" />
          <RowLink href={`/api/fork/restore/${gameId}/sheet`} external title="The table sheet" detail="One page to carry on on paper: points, objectives, laws, cards, technologies, planets" />
        </Rows>
      </section>

      {moments.length ? (
        <section className={kit.card} aria-label="Moments">
          <p className={kit.eyebrow}><span>Moments, newest first</span><span className={kit.num}>{moments.length}</span></p>
          <p className={kit.sub}>Each is the game as it was right after that change.{moments.some((m) => m.damaged) ? " One that looks damaged has far fewer log entries than the moment before the damage: pick one from before it." : ""}</p>
          <Rows flush>
            {moments.slice(0, shown).map((m) => (
              <div key={m.name} data-moment={m.name} data-kind={m.kind}>
                <RowAction verb="Restore" disabled={busy || info?.game === null} onClick={() => { setError(undefined); setAsking(m); }}
                  label={`Restore ${when(m.at)}: ${change(m)}${m.damaged ? ". Looks damaged" : ""}`}
                  title={<span className={kit.line} style={{ flexWrap: "wrap", gap: 6 }}><span className={kit.num}>{when(m.at)}</span>{m.kind === "before" ? <Tag tone="now">Before a restore</Tag> : null}{m.damaged ? <Tag tone="now">Looks damaged</Tag> : null}</span>}
                  detail={`${change(m)}${place(m) ? ` · ${place(m)}` : ""}${m.entries !== undefined ? ` · ${m.entries} log entries` : ""}`} />
              </div>
            ))}
          </Rows>
          {moments.length > shown ? <Button block onClick={() => setShown((n) => n + 200)}>Show older moments ({moments.length - shown} more)</Button> : null}
        </section>
      ) : null}

      {asking ? (
        <Sheet title="Put the game back?" close={() => { if (!busy) setAsking(undefined); }}>
          <p>
            {missing ? "This rebuilds the game in the database" : "This puts the game back to"} how it was at <b>{when(asking.at)}</b>
            {place(asking) ? ` (${place(asking)})` : ""}, {asking.kind === "before" ? <b>{asking.label.charAt(0).toLowerCase() + asking.label.slice(1)}</b> : <>right after: <b>{change(asking)}</b></>}.
          </p>
          {asking.damaged ? <p role="alert"><b>This moment looks damaged:</b> it has {asking.entries} log entries, far fewer than the ones before it. Pick one from before that, unless this is the one you want.</p> : null}
          {missing ? <p>Its seats, notes and messages come back too, as they were last copied.</p>
            : <p>{lost(asking)} Seats, notes and messages stay as they are.</p>}
          {missing ? null : <p className={kit.sub}>You can undo this: the game as it is now is kept, and shows near the top of the list as “Before a restore”.</p>}
          <label style={{ display: "grid", gap: 4 }}>
            <span className={kit.sub}>Who is doing this? (It is written in the game.)</span>
            <input className={kit.search} value={by} maxLength={60} onChange={(e) => setBy(e.target.value)} placeholder="Your name" />
          </label>
          {error ? <p role="alert">{error}</p> : null}
          <Button kind="primary" block disabled={busy} onClick={() => void restore(asking)}>{busy ? "Putting it back…" : "Put the game back"}</Button>
          <Button block disabled={busy} onClick={() => setAsking(undefined)}>Cancel</Button>
        </Sheet>
      ) : null}
    </main></div>
  );
}
