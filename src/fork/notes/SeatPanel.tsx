"use client";
// What the seat sheet, the notes sheet and the messages sheet say about this
// phone's seat key: a confirm before a free seat is set up on this phone (picking
// a seat never claims it), the PIN once after a claim, a PIN box for a seat
// another phone holds, a way to give the seat up, and plain notice when the
// server can't be reached. The phone that set the seat up also shows PINs and
// can sign the other phones out; a phone that joined can only leave. Never
// blocks anything else.
import { useState } from "react";
import { Button, kit } from "../ui/kit";
import styles from "./notes.module.scss";
import type { useSeatKey } from "./seatClient";

export function SeatPanel({ seatKey, short, seat, onReleased }: { seatKey: ReturnType<typeof useSeatKey>; short: (id: string) => string; seat: string; onReleased?: () => void }) {
  const [typed, setTyped] = useState({ seat, pin: "" });
  const pin = typed.seat === seat ? typed.pin : ""; // a PIN typed for one seat isn't kept for the next
  const setPin = (p: string) => setTyped({ seat, pin: p });
  const [ask, setAsk] = useState<{ seat: string; what: "release" | "signOut" }>(); // the confirm that is open, and for which seat
  const s = seatKey;
  const name = short(seat);
  if (s.status === "checking") return <p className={kit.sub}>Checking this seat…</p>;
  if (s.status === "offline") {
    return (
      <div className={styles.panel} role="status">
        <p className={kit.sub}>{s.error ?? "Couldn't reach the server."} Notes aren't available on this phone yet. Everything else works.</p>
        <Button block onClick={s.retry}>Try again</Button>
      </div>
    );
  }
  if (s.status === "free") {
    return (
      <div className={styles.panel}>
        <p className={kit.confirm}>Keep private notes and messages for {name} on this phone?</p>
        <p className={kit.sub}>This sets up {name}'s seat on the server. Other phones then need a PIN from this one to read its notes and messages. You can still act for anyone either way.</p>
        {s.error ? <p className={styles.bad} role="alert">{s.error}</p> : null}
        <Button kind="primary" block disabled={s.busy} onClick={s.claim}>Set up {name} on this phone</Button>
      </div>
    );
  }
  if (s.status === "taken") {
    return (
      <form className={styles.panel} onSubmit={(e) => { e.preventDefault(); if (/^\d{6}$/.test(pin)) s.join(pin); }}>
        <p className={kit.confirm}>{name} is already set up on another phone. Enter its 6-digit PIN to see its notes here, or skip.</p>
        <input className={kit.search} inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} placeholder="PIN" aria-label={`PIN for ${name}`} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
        {s.error ? <p className={styles.bad} role="alert">{s.error}</p> : null}
        <Button kind="primary" block disabled={s.busy || pin.length !== 6} onClick={() => s.join(pin)}>Join with this PIN</Button>
      </form>
    );
  }
  if (s.status === "ready") {
    const owner = s.owner !== false;
    const open = ask?.seat === seat ? ask.what : undefined;
    const toggle = (what: "release" | "signOut") => setAsk(open === what ? undefined : { seat, what });
    const release = async () => { if (await s.release()) { setAsk(undefined); onReleased?.(); } };
    const signOut = async () => { await s.signOutOthers(); setAsk(undefined); };
    return (
      <>
        {s.pin ? (
          <div className={styles.panel} role="status">
            <p className={kit.sub}>Another phone can join this seat with PIN</p>
            <b className={styles.pin}>{s.pin}</b>
            <p className={kit.sub}>It's shown once. Anyone with it can read this seat's notes.</p>
          </div>
        ) : null}
        <div className={kit.buttons}>
          {owner ? <Button disabled={s.busy} onClick={s.newPin}>Show a PIN for another phone</Button> : null}
          {owner && (s.others ?? 0) > 0 ? <Button disabled={s.busy} onClick={() => toggle("signOut")}>Sign out other phones</Button> : null}
          <Button kind="quiet" disabled={s.busy} onClick={() => toggle("release")}>Not my seat</Button>
        </div>
        {open === "signOut" ? (
          <>
            <p className={kit.confirm}>Sign out every other phone on {name}'s seat? They'll need the new PIN to come back.</p>
            <Button kind="primary" block disabled={s.busy} onClick={signOut}>Sign them out</Button>
            <Button block onClick={() => setAsk(undefined)}>Keep them</Button>
          </>
        ) : null}
        {open === "release" && owner ? (
          <>
            <p className={kit.confirm}>Give up {name}'s seat? Only a seat with no notes and no messages can be given up.{(s.others ?? 0) > 0 ? " The other phones on it lose it too." : ""}</p>
            <Button kind="primary" block disabled={s.busy} onClick={release}>Give it up</Button>
            <Button block onClick={() => setAsk(undefined)}>Keep it</Button>
          </>
        ) : null}
        {open === "release" && !owner ? (
          <>
            <p className={kit.confirm}>Remove this phone from {name}'s seat? The phone that set it up keeps it.</p>
            <Button kind="primary" block disabled={s.busy} onClick={release}>Remove this phone</Button>
            <Button block onClick={() => setAsk(undefined)}>Keep it</Button>
          </>
        ) : null}
        {s.error ? <p className={styles.bad} role="alert">{s.error}</p> : null}
      </>
    );
  }
  return null;
}
