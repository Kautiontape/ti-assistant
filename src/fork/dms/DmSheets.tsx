"use client";
// Direct messages between two seats: a list of the other players, a thread with
// each, and after the game a view of everyone's. Private to the two seats until
// the game ends (seat key, app/api/fork/messages); never in the game, the log or
// the replay. Nothing here limits what anyone can do in the game. A seat nobody
// has set up can't be written to: whoever sets it up first would read it.
import { useEffect, useRef, useState } from "react";
import type { Ctx } from "../play/ui";
import { SeatPanel } from "../notes/SeatPanel";
import { makeSeatKey, useSeatKey } from "../notes/seatClient";
import { inGame, oneName } from "../notes/sides";
import { Button, Chip, kit, RowLink, Rows, Sheet as KitSheet, Tag } from "../ui/kit";
import styles from "./dms.module.scss";
import { DM_LIMITS, DM_OPEN_GRACE_MS, threadWith, timeline, unreadFrom, type Line } from "./model";
import { useMessages } from "./useMessages";

// Messages open to everyone this long after the game ends (FIX-SEAT's grace, enforced by the server).
const GRACE_MIN = Math.round(DM_OPEN_GRACE_MS / 60_000);

const stamp = (at: number) => {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
};

// The Table tab's way in, with a count of what is unread. Only a phone with a seat sees it.
export function MessagesCard({ ctx }: { ctx: Ctx }) {
  const { seat, gameId } = ctx;
  const dm = useMessages(gameId, seat, false);
  if (!seat) return null;
  return (
    <section className={kit.card} aria-label="Messages">
      <Rows flush>
        <RowLink onClick={() => ctx.open({ kind: "messages" })} title="Messages" label={dm.unread ? `Messages, ${dm.unread} new` : "Messages"}
          detail={dm.over ? "The game is over, so everyone can read them now" : dm.ended ? `The game is over. Everyone can read them ${GRACE_MIN} minutes after it ended` : `Private between two players until ${GRACE_MIN} minutes after the game ends`}
          end={dm.unread ? <Tag tone="now">{dm.unread} new</Tag> : undefined} />
      </Rows>
    </section>
  );
}

export function MessagesSheet({ close, ctx }: { close: () => void; ctx: Ctx }) {
  const { seat } = ctx;
  if (!seat) return <KitSheet title="Messages" close={close}><p className={kit.sub}>Pick your seat first (the button at the top left). Messages belong to a seat.</p><Button kind="primary" block onClick={() => ctx.open({ kind: "seat" })}>Pick a seat</Button></KitSheet>;
  return <SeatMessages close={close} ctx={ctx} seat={seat} />;
}

const notSetUp = (dm: ReturnType<typeof useMessages>, other: string) => !!dm.claimed && !dm.claimed.some((f) => oneName(f) === oneName(other));

type View = { kind: "list" } | { kind: "thread"; other: FactionId } | { kind: "all" };

function SeatMessages({ close, ctx, seat }: { close: () => void; ctx: Ctx; seat: FactionId }) {
  const { gameId, short, factions } = ctx;
  const key = useSeatKey(gameId, seat);
  const ready = key.status === "ready";
  const dm = useMessages(gameId, seat, true, ready);
  const [shown, setView] = useState<View>({ kind: "list" });
  // A conversation open while the Firmament becomes the Obsidian (or back) goes on with whichever is in the game.
  const view: View = shown.kind === "thread" ? { ...shown, other: inGame(Object.keys(factions), shown.other) as FactionId } : shown;
  const others = (Object.keys(factions) as FactionId[]).filter((f) => f !== seat);
  const title = view.kind === "thread" ? `${short(view.other)}` : view.kind === "all" ? "All messages" : "Messages";
  return (
    <KitSheet title={title} close={close}>
      <SeatPanel seatKey={key} short={short} seat={seat} />
      {ready ? (
        view.kind === "thread" ? <Thread ctx={ctx} seat={seat} other={view.other} dm={dm} back={() => setView({ kind: "list" })} />
        : view.kind === "all" ? <AllMessages ctx={ctx} dm={dm} back={() => setView({ kind: "list" })} />
        : (
          <>
            <p className={kit.sub}>{dm.over ? "The game is over, so everyone can read every message now." : dm.ended ? `The game is over. Everyone in the game can read every message ${GRACE_MIN} minutes after it ended.` : `Only you and the other player can read a message, until ${GRACE_MIN} minutes after the game ends. Then everyone in the game can.`}</p>
            {dm.offline ? <p className={styles.bad} role="status">Couldn't reach the server. Showing what this phone last had.</p> : null}
            <Rows label="Players">
              {others.map((o) => {
                const t = threadWith(dm.lines, seat, o);
                const last = t[t.length - 1];
                const n = unreadFrom(dm.lines, seat, o, dm.seen);
                return (
                  <RowLink key={o} onClick={() => setView({ kind: "thread", other: o })} label={n ? `${short(o)}, ${n} new` : short(o)}
                    title={<Chip faction={o} factions={factions} short={short} />}
                    detail={last ? `${last.from === seat ? "You: " : ""}${last.text.slice(0, 60)}` : !dm.ended && notSetUp(dm, o) ? "Hasn't set up their seat yet" : dm.loaded ? "No messages yet" : "Loading…"}
                    end={n ? <Tag tone="now">{n} new</Tag> : undefined} />
                );
              })}
            </Rows>
            {dm.over ? <Rows><RowLink onClick={() => setView({ kind: "all" })} title="All messages" detail={`Every conversation in the game, in time order`} /></Rows> : null}
          </>
        )
      ) : null}
      <Button kind="primary" block onClick={close}>Done</Button>
    </KitSheet>
  );
}

// A half-written message, kept for this tab (sessionStorage) so closing the sheet, going back to the list or a
// reload doesn't lose it; one per conversation, gone once it's sent.
const draftKey = (gameId: string, seat: string, other: string) => `play-dm-draft-${gameId}-${oneName(seat)}-${oneName(other)}`;
const readDraft = (key: string) => { try { return sessionStorage.getItem(key) ?? ""; } catch { return ""; } };
const writeDraft = (key: string, text: string) => { try { text ? sessionStorage.setItem(key, text) : sessionStorage.removeItem(key); } catch { /* no storage: kept only while the sheet is open */ } };
// The id of the message last sent from the box, kept next to the draft until it has gone: a send that seemed to fail may
// have arrived, so the same words sent again (after a reload too) go as the same message. Emptying the box ends that.
const idKey = (draft: string) => `${draft}-id`;
const forgetId = (draft: string) => writeDraft(idKey(draft), "");
const idFor = (draft: string, text: string): string => {
  try { const last = JSON.parse(readDraft(idKey(draft)) || "null"); if (last?.text === text && typeof last.id === "string") return last.id; } catch { /* unreadable: a new one */ }
  const id = makeSeatKey(); // random, and nothing to do with a seat
  writeDraft(idKey(draft), JSON.stringify({ id, text }));
  return id;
};
// The last message sent in each conversation, until it has gone: a thread that was left and opened again shows it's
// still on its way, and hears how it ended. `error` is there once it has failed.
type Sending = { text: string; done: Promise<{ ok: true } | { ok: false; error: string }>; error?: string };
const sending = new Map<string, Sending>();

function Thread({ ctx, seat, other, dm, back }: { ctx: Ctx; seat: FactionId; other: FactionId; dm: ReturnType<typeof useMessages>; back: () => void }) {
  const { short, factions } = ctx;
  const draft = draftKey(ctx.gameId, seat, other);
  const [text, setTextState] = useState(() => readDraft(draft));
  const setText = (t: string) => { setTextState(t); writeDraft(draft, t); if (!t.trim()) forgetId(draft); if (sending.get(draft)?.error) sending.delete(draft); };
  const [out, setOut] = useState(() => sending.get(draft));
  const [error, setError] = useState(out?.error);
  const busy = !!out && !error;
  const end = useRef<HTMLDivElement>(null);
  const ended = dm.ended; // no sending once it's over, even before the messages open
  const lines = threadWith(dm.lines, seat, other);
  const newest = lines[lines.length - 1]?.at ?? 0;
  // Reading it: mark it seen when it opens and whenever something new arrives, and keep the newest in view.
  useEffect(() => { dm.read(other); end.current?.scrollIntoView({ block: "end" }); }, [other, newest]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!out) return;
    let left = false;
    void out.done.then((r) => {
      if (left) return;
      if (r.ok) { setTextState((now) => (now === out.text ? "" : now)); setOut(undefined); } else setError(r.error);
    });
    return () => { left = true; };
  }, [out]);
  // The kept draft goes only once the server has the message. Until then the box can't be changed, so what
  // comes back after a failure is what was sent.
  const send = () => {
    const t = text.trim();
    if (!t || busy) return;
    const next: Sending = { text, done: dm.send(other, t, idFor(draft, t)).then((r) => {
      if (!r.ok) next.error = r.error;
      else { sending.delete(draft); forgetId(draft); if (readDraft(draft) === text) writeDraft(draft, ""); }
      return r;
    }) };
    sending.set(draft, next);
    setError(undefined); setOut(next);
  };
  return (
    <>
      <Button block onClick={back}>All players</Button>
      <p className={kit.sub}>{dm.over ? `You and ${short(other)}. Everyone can read this now.` : `Between you and ${short(other)} only, until ${GRACE_MIN} minutes after the game ends.`}</p>
      <div className={styles.thread} role="log" aria-label={`Messages with ${short(other)}`}>
        {lines.length ? lines.map((l, i) => (
          <div key={i} className={`${styles.msg} ${l.from === seat ? styles.mine : styles.theirs}`}>
            <span>{l.text}</span>
            <span className={styles.when}>{l.from === seat ? "You" : short(l.from)}, {stamp(l.at)}</span>
          </div>
        )) : <p className={kit.sub}>{dm.loaded ? "No messages yet." : "Loading…"}</p>}
        <div ref={end} />
      </div>
      {error ? <p className={styles.bad} role="alert">{error}</p> : null}
      {dm.over || ended ? null : notSetUp(dm, other) ? (
        <p className={kit.confirm} role="status">{short(other)} hasn&apos;t set up their seat yet, so you can&apos;t write to them: whoever sets it up first could read it. Ask them to open this game on their phone, pick their seat and tap &ldquo;Set up {short(other)} on this phone&rdquo;.</p>
      ) : (
        <>
          <label className={kit.label} htmlFor="dm-text">Message {short(other)}</label>
          <textarea id="dm-text" className={styles.text} value={text} readOnly={busy} maxLength={DM_LIMITS.text} placeholder="A deal, a warning, a secret…"
            onChange={(e) => setText(e.target.value)} />
          <p className={styles.count}>{text.length}/{DM_LIMITS.text}</p>
          <Button kind="primary" block disabled={busy || !text.trim()} onClick={send}>{busy ? "Sending…" : "Send"}</Button>
        </>
      )}
    </>
  );
}

function AllMessages({ ctx, dm, back }: { ctx: Ctx; dm: ReturnType<typeof useMessages>; back: () => void }) {
  const { short } = ctx;
  const lines: Line[] = timeline(dm.lines);
  return (
    <>
      <Button block onClick={back}>Back</Button>
      <p className={kit.sub}>Every direct message sent in this game, oldest first.</p>
      <div className={styles.thread} role="log" aria-label="All messages">
        {lines.length ? lines.map((l, i) => (
          <div key={i} className={`${styles.msg} ${styles.theirs}`}>
            <span>{l.text}</span>
            <span className={styles.when}>{short(l.from)} to {short(l.to)}, {stamp(l.at)}</span>
          </div>
        )) : <p className={kit.sub}>Nobody sent any.</p>}
      </div>
    </>
  );
}
