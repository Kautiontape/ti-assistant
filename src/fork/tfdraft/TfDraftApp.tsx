"use client";
// /draft/tf/[draftId]: the live Twilight's Fall draft. Every phone sees the
// same draft. In turn-based steps anyone can pick for whoever is up, as in
// /play. In secret steps a phone picks for its own player; picking for someone
// else shows their cards, so it asks first. Seeing a player's cards takes their
// seat key (useTfDraft.ts): choosing who holds the phone asks, then claims that
// seat, and a seat another phone holds asks for its PIN.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import FactionIcon from "../../components/FactionIcon/FactionIcon";
import GameMap from "../../components/Map/GameMap";
import { getFactionSystemNumber } from "../../util/map";
import { Optional } from "../../util/types/types";
import { badges } from "../draft/badges";
import draft from "../draft/draft.module.scss";
import { cell, DraftStrip, snakeRows, type StripRow } from "../draft/DraftStrip";
import { HomeNames } from "../draft/HomeNames";
import { ANOMALIES, sliceStats, toPixel } from "../draft/milty";
import { goneLine, startsTurn, turnGone, type Turn } from "../draft/turn";
import { useBase } from "../draft/useDraft";
import styles from "../play/play.module.scss";
import { Button, Choices, cx, kit, More, RowAction, RowLink, Rows, Sheet, Swatch, Tag, rootAttrs, useDevicePrefs, DockContext, useMedia, WIDE } from "../ui/kit";
import { byPriority, KELERES, PRIORITY } from "./cards";
import { holding, kingOf, presetOf, status, type Entry, type SecretStep, type SnakeKind, type TfDraft } from "./draft";
import { MapCodes } from "../play/MapCodes";
import { boardLayout } from "./board";
import { arrangeFor, STYLE_NAMES, type Layout } from "./layouts";
import { KIND_NAMES, runThrough, stepName } from "./text";
import tf from "./tfdraft.module.scss";
import { claimDraftSeat, useDraftKeys, useHand, useMe, useTfApi, useTfDraft, type HandState, type Refused } from "./useTfDraft";

const SEATS = ["Seat 1", "Seat 2", "Seat 3", "Seat 4", "Seat 5", "Seat 6", "Seat 7", "Seat 8"];
type View = "slice" | "seat" | "pack" | "king" | "map";
const TABS: Record<View, string> = { slice: "Slices", seat: "Seats", pack: "Packs", king: "Kings", map: "Map" };
const SECRETS: Record<SecretStep, string> = { cards1: "Cards", cards2: "Cards", priority: "Priority", home: "Homes" };
// What getting a seat's key is for: this phone's own seat, a secret pick for someone, or helping with a home pick.
type SeatUse = "me" | "peek" | "help";
// pin: a PIN shown once; others (from the owner's new PIN) is how many other phones are on the seat, and signOut the open "Sign out other phones" confirm.
// claim: the question before this phone sets up a seat as its own, so a tap on the wrong name takes nobody's seat.
type SheetState = { kind: "me"; error?: string } | { kind: "claim"; player: number } | { kind: "peek"; player: number } | { kind: "join"; player: number; then: SeatUse; error?: string } | { kind: "pin"; player: number; pin: string; others?: number; signOut?: boolean; error?: string }
  | { kind: "replace"; player: number; step: SecretStep; value: string } | { kind: "undo"; step: SecretStep; seen: number } | { kind: "who" } | { kind: "how" } | { kind: SnakeKind; value: number | string; turn?: Turn };

const isThing = (x: SheetState): x is { kind: SnakeKind; value: number | string; turn?: Turn } => x.kind === "slice" || x.kind === "seat" || x.kind === "pack" || x.kind === "king";

function Shell({ children }: { children: React.ReactNode }) {
  const { prefs } = useDevicePrefs();
  return <div className={cx(kit.root, styles.root)} {...rootAttrs(prefs)}><main className={styles.main}>{children}</main></div>;
}

export default function TfDraftApp({ id }: { id: string }) {
  const { draft, missing, error, milty } = useTfDraft(id);
  const router = useRouter();
  const wide = useMedia(WIDE);
  // A Milty code typed into the Twilight's Fall page goes to its own draft.
  useEffect(() => { if (milty) router.replace(`/draft/${id}`); }, [milty, id, router]);
  if (error) return <Shell><section className={kit.card}><h2 className={kit.title}>The draft couldn&apos;t be read</h2><p className={kit.sub}>The server refused to send it. On a new install this usually means the Firestore rules for drafts haven&apos;t been deployed yet (docs/ktn/ci-cd.md).</p><Rows><RowLink href="/draft/tf" title="Make or join a Twilight's Fall draft" /></Rows></section></Shell>;
  if (milty) return <Shell><section className={kit.card}><h2 className={kit.title}>{id} is a Milty draft</h2><Rows><RowLink href={`/draft/${id}`} title="Open the Milty draft" /></Rows></section></Shell>;
  if (missing) return <Shell><section className={kit.card}><h2 className={kit.title}>No draft with the code {id}</h2><Rows><RowLink href="/draft/tf" title="Make or join a Twilight's Fall draft" /></Rows></section></Shell>;
  if (!draft) return <Shell><p className={kit.sub}>Loading the draft…</p></Shell>;
  return <Live d={draft} wide={wide} />;
}

function Live({ d, wide }: { d: TfDraft; wide: boolean }) {
  const router = useRouter();
  const { prefs } = useDevicePrefs();
  const base = useBase();
  const api = useTfApi(d.id);
  const [me, setMe, meLoaded] = useMe(d.id);
  const [helping, setHelping] = useState<Optional<number>>();
  const [peek, setPeek] = useState<Optional<number>>();
  const [view, setView] = useState<View>("slice");
  const [sheet, setSheet] = useState<Optional<SheetState>>();
  // The start's answer: the game was made, but the Discord choice made with the draft didn't save.
  const [discordLost, setDiscordLost] = useState(false);
  const n = d.players.length;
  const layout = boardLayout(d.style, n);
  const s = status(d);
  const step = s.step;
  const nameOf = (p: Optional<number>) => (p === undefined ? "Someone" : d.players[p] || `Player ${p + 1}`);
  const fname = (f: Optional<string>) => (f ? base.factions[f]?.name ?? f : "");
  const secret = step?.type === "secret" ? step.id : undefined;
  // Who this phone is picking for now.
  const acting = secret !== undefined ? (peek ?? me) : s.up !== undefined && (s.up === me || s.up === helping) ? s.up : undefined;
  const hasKey = useDraftKeys(d.id);
  const [seatBusy, setSeatBusy] = useState(false);
  const [pinText, setPinText] = useState("");
  // Fetched again on every change, including a replaced secret pick (which doesn't lengthen the log).
  const myState = useHand(d.id, me, d.updatedAt);
  const theirState = useHand(d.id, acting !== undefined && acting !== me ? acting : undefined, d.updatedAt);
  const myHand = myState && "choose" in myState ? myState : undefined;
  // Once the game exists the server keeps no cards (it answers 410), and all
  // three are public: priority, home and starting units.
  const myCards = d.gameId && me !== undefined ? [s.priority[me], s.homes[me]?.card, s.units[me]].filter((c): c is string => !!c).sort(byPriority) : myHand?.kept ?? [];
  const hand = acting === me ? myState : theirState;
  const kinds: View[] = ["slice", ...(d.style === "nucleus" ? ["seat" as const] : []), ...(d.packs.length ? ["pack" as const] : []), "king", "map"];

  // An open panel belongs to the pick it was opened for (../draft/turn.ts), or to the first one made from it if it was opened between turns.
  const seen = d.log.length;
  const pickable = (kind: SnakeKind) => (step?.type === "snake" && step.kinds.includes(kind)) || (step?.id === "kings" && kind === "king");
  useEffect(() => { if (acting !== undefined && !secret) setSheet((x) => (x && isThing(x) && pickable(x.kind) && startsTurn(x.turn, seen, acting) ? { ...x, turn: { player: acting, seen } } : x)); }, [sheet, acting, seen, secret]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cards are one tap, with no panel between: when the player this screen was picking for picks on another phone, their
  // hand must not turn into this player's own under the finger. So it says so first (held), until they ask for their own.
  // `helped`: whose hand was asked for here, and in which step. The draft's log says whether they have really picked since.
  const cardStep = secret ?? (step?.id === "home" ? "home" : undefined);
  const [helped, setHelped] = useState<Optional<{ player: number; step: SecretStep }>>();
  const helpWith = (p: number) => setHelped(cardStep ? { player: p, step: cardStep } : undefined);
  const theyPicked = helped !== undefined && d.log.some((e) => (e.kind === "ready" && e.step === helped.step && e.player === helped.player) || (e.kind === "home" && helped.step === "home" && e.player === helped.player));
  const swapped = helped !== undefined && cardStep !== undefined && acting === me && helped.player !== me && theyPicked;
  const held = swapped && !api.pending ? helped.player : undefined; // not while this screen's own pick is on its way
  // Over once this screen shows neither their hand nor the notice: Stop, an undo, or someone else's turn.
  useEffect(() => { if (helped && acting !== helped.player && !swapped) setHelped(undefined); }, [helped, acting, swapped]);
  useEffect(() => { setHelped(undefined); setHelping(undefined); }, [me]); // a phone that changes who it is also puts the hand it was helping with away

  // Helping lasts one pick; it ends when the draft moves on. Picking in secret
  // for someone else lasts until their pick is in: others picking at the same
  // time mustn't switch this phone back to its own cards.
  useEffect(() => setHelping(undefined), [d.log.length]);
  useEffect(() => { if (wide) setHelping(undefined); }, [wide, me]); // someone else at the screen: the hand it was helping with goes away
  const peekDone = peek !== undefined && s.ready.includes(peek);
  useEffect(() => setPeek(undefined), [step?.id, peekDone]);
  // First time on a phone: ask who's holding it. Once, so "just watching" is an answer.
  const running = !!step, asked = useRef(false);
  useEffect(() => { if (!meLoaded || asked.current) return; asked.current = true; if (me === undefined && running) setSheet((x) => x ?? { kind: "me" }); }, [meLoaded, me, running]);
  // This phone's own seat: claimed once it's chosen, and on load by a phone that chose before seats had keys.
  const claimedFor = useRef<Optional<number>>(undefined);
  useEffect(() => {
    if (!meLoaded || me === undefined || d.gameId || claimedFor.current === me || hasKey(me)) return;
    claimedFor.current = me;
    void takeSeat(me, "me");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meLoaded, me, d.gameId]);
  // Once everyone has picked, the finished map is what people want to see.
  const finished = !step;
  const wasFinished = useRef(false);
  useEffect(() => {
    if (finished) setView("map");
    if (wide && finished) setSheet((x) => (x && isThing(x) ? undefined : x)); // what was open gives way to "Create the game"
    if (wide && !finished && wasFinished.current) setView((v) => (v === "map" ? "slice" : v));
    wasFinished.current = finished;
  }, [wide, finished]);
  const made = !!d.gameId;
  useEffect(() => { if (wide && made) setSheet((x) => (x && isThing(x) ? undefined : x)); }, [wide, made]); // and to "Open the game"
  // On a desktop: the Kings show when it's time to choose one, and closing what's open in the rail gives the focus back to its card.
  const choosingKing = step?.id === "kings";
  useEffect(() => { if (wide && choosingKing) setView("king"); }, [wide, choosingKing]);
  const opener = useRef<HTMLElement>(null);
  useEffect(() => { if (wide && !sheet) { opener.current?.focus({ preventScroll: true }); opener.current = null; } }, [wide, sheet]);
  const large = useMedia("(min-width: 1400px)"), huge = useMedia("(min-width: 1800px)");

  const by = me !== undefined && me !== acting ? { by: me } : {};
  const forThem = me !== undefined && acting !== undefined && me !== acting ? " (you picked for them)" : "";
  async function pick(kind: SnakeKind, value: number | string, turn: Optional<Turn>) {
    if (acting === undefined || turnGone(turn, seen, acting)) return;
    // This phone's own key goes with a pick for someone else, so the server keeps `by`.
    const ok = await api.act({ action: "pick", seen, player: acting, kind, value, ...by }, `${nameOf(acting)} took ${describe(kind, value)}${forThem}`, "by" in by ? by.by : undefined);
    if (ok) setSheet(undefined);
  }
  // `replace`: they've picked already and this pick takes its place.
  async function pickSecret(stepId: SecretStep, value: string, replace?: boolean, p = acting) {
    if (p === undefined) return;
    const them = me !== undefined && me !== p ? " (you picked for them)" : "";
    // No `by` here: this request carries their key, not this phone's, so the server couldn't keep it.
    const r = await api.act({ action: "secret", player: p, step: stepId, value, ...(replace ? { replace: true } : {}) },
      stepId.startsWith("cards") ? `${nameOf(p)} kept a card${them}` : `${nameOf(p)} picked${them}. It's shown when everyone has picked.`, p);
    if (r && !("refused" in r)) setHelped((h) => (h?.player === p ? undefined : h)); // picked here: this player's own cards follow at once
    if (r && "refused" in r) refused(r as Refused, p, () => setSheet({ kind: "replace", player: p, step: stepId, value }));
  }
  async function pickHome(value: string) {
    if (acting === undefined) return;
    const p = acting;
    const r = await api.act({ action: "home", seen: d.log.length, player: p, value }, `${nameOf(p)} takes the ${fname(value)} home system${forThem}`, p);
    if (r && !("refused" in r)) setHelped((h) => (h?.player === p ? undefined : h));
    if (r && "refused" in r) refused(r as Refused, p);
  }
  function refused(r: Refused, p: number, staged?: () => void) {
    if (r.staged && staged) return staged();
    if (r.needKey) return void takeSeat(p, seatUseFor(p));
    api.say(r.error, true);
  }
  const seatUseFor = (p: number): SeatUse => (p === me ? "me" : secret ? "peek" : "help");
  function proceed(p: number, then: SeatUse) {
    if (then !== "me") helpWith(p);
    if (then === "peek") setPeek(p);
    else if (then === "help") setHelping(p);
  }
  // Gets this phone a seat's key, then picks for them (peek, help) or shows its
  // own cards (me). A free seat is claimed and its PIN shown once; a seat
  // another phone holds asks for its PIN.
  async function takeSeat(p: number, then: SeatUse) {
    setSeatBusy(true);
    const r = await claimDraftSeat(d.id, p);
    setSeatBusy(false);
    if (r.ok) {
      proceed(p, then);
      if (r.pin) setSheet({ kind: "pin", player: p, pin: r.pin });
      else if (then !== "me") setSheet(undefined);
      return;
    }
    if (r.taken) { setPinText(""); setSheet({ kind: "join", player: p, then }); return; }
    if (then !== "me") setSheet(undefined);
    api.say(then === "me" ? `${r.error} ${nameOf(p)}'s cards can't be shown on this phone until it's back.` : r.error, true);
  }
  async function joinSeat(sh: { player: number; then: SeatUse }) {
    setSeatBusy(true);
    const r = await claimDraftSeat(d.id, sh.player, { pin: pinText });
    setSeatBusy(false);
    if (r.ok) { proceed(sh.player, sh.then); setSheet(undefined); return; }
    setSheet({ kind: "join", ...sh, error: r.error });
  }
  // A new PIN for this phone's seat, for another phone to join with. Only the
  // phone that claimed the seat first may; a phone that joined is told so here
  // (403, not "taken": it still holds the seat).
  async function showPin(p: number) {
    setSeatBusy(true);
    const r = await claimDraftSeat(d.id, p, { newPin: true });
    setSeatBusy(false);
    if (r.ok && r.pin) setSheet({ kind: "pin", player: p, pin: r.pin, others: r.others });
    else if (!r.ok && r.taken) { setPinText(""); setSheet({ kind: "join", player: p, then: "me" }); }
    else setSheet({ kind: "me", error: r.ok ? "That didn't work. Try again." : r.error });
  }
  // The owner signs every other phone out of the seat; the new PIN shows once.
  async function signOutOthers(p: number) {
    setSeatBusy(true);
    const r = await claimDraftSeat(d.id, p, { signOutOthers: true });
    setSeatBusy(false);
    if (r.ok && r.pin) setSheet({ kind: "pin", player: p, pin: r.pin, others: 0 });
    else setSheet((x) => (x?.kind === "pin" ? { ...x, signOut: false, error: r.ok ? "That didn't work. Try again." : r.error } : x));
  }
  function describe(kind: SnakeKind, value: number | string) {
    return kind === "slice" ? `Slice ${Number(value) + 1}` : kind === "seat" ? SEATS[Number(value)]! : kind === "pack" ? `Pack ${Number(value) + 1}` : fname(String(value));
  }
  function openGame(gameId: string) {
    const king = me !== undefined ? kingOf(d, me) : undefined;
    if (king) try { localStorage.setItem(`play-seat-${gameId}`, king); } catch {}
    router.push(`/play/${gameId}`);
  }
  async function create() {
    const r = await api.act({ action: "start" });
    if (r && !("refused" in r) && r.discordSaved === false) setDiscordLost(true);
  }
  const took = (kind: SnakeKind, value: number | string): Optional<number> => { const e = d.log.find((x) => x.kind === kind && "value" in x && x.value === value); return e && "player" in e ? e.player : undefined; };
  const last = d.log.at(-1);
  const preset = presetOf(d.rules);
  const rulesName = preset === "rulebook" ? "Rulebook" : preset === "tidraft" ? "tidraft" : "Mixed rules";
  // An undo that takes back a reveal lets whoever picks again do it knowing
  // everyone's picks, so it asks first. The phone's own key goes with it, so
  // the draft records who undid it.
  const undoReveals = last ? d.log.filter((e) => e.act === last.act).flatMap((e) => (e.kind === "reveal" ? [e.step] : []))[0] : undefined;
  const undo = (seen: number) => void api.act({ action: "undo", seen }, "Undone", me);

  const toast = api.toast ? <div className={cx(kit.toast, api.toast.error && kit.toastError)} role="status"><span>{api.toast.text}</span></div> : null;
  const dialogs = sheet?.kind === "me" ? (
    <Sheet title={`Who's holding this ${wide ? "screen" : "phone"}?`} close={() => setSheet(undefined)}>
      <Choices list label={`Who's holding this ${wide ? "screen" : "phone"}?`} hideLabel value={me === undefined ? "watching" : String(me)}
        onChange={(v) => {
          const p = v === "watching" ? undefined : Number(v);
          if (p !== undefined && p !== me && !d.gameId && !hasKey(p)) return setSheet({ kind: "claim", player: p });
          setMe(p); setPeek(undefined); setSheet(undefined);
          if (wide || p === undefined) setHelping(undefined); // also when the name tapped is the one already ticked, so the seat doesn't change; Nobody puts every hand away
        }}
        options={[...d.players.map((_, p) => ({ value: String(p), label: nameOf(p) })), { value: "watching", label: "Nobody: just watching" }]} />
      {me !== undefined && !d.gameId && !hasKey(me) ? <Button block disabled={seatBusy} onClick={() => takeSeat(me, "me")}>Use {nameOf(me)}&apos;s seat on this phone</Button> : null}
      {/* Every seat this phone holds, its own and any it picked for, so a seat claimed for someone can still let them in. */}
      {!d.gameId && d.players.some((_, p) => hasKey(p)) ? (
        <Rows label="Show a PIN for another phone">
          {d.players.map((_, p) => p).filter((p) => hasKey(p)).map((p) => <RowAction key={p} disabled={seatBusy} onClick={() => showPin(p)} title={nameOf(p)} verb="Show a PIN" />)}
        </Rows>
      ) : null}
      {sheet.error ? <p className={kit.sub} role="alert">{sheet.error}</p> : null}
    </Sheet>
  ) : sheet?.kind === "claim" ? (
    <Sheet title={`Is this ${nameOf(sheet.player)}'s phone?`} close={() => setSheet(undefined)}>
      <p className={kit.confirm}>Keep {nameOf(sheet.player)}&apos;s seat and cards on this phone?</p>
      <p className={kit.sub}>Another phone then needs a PIN from this one to see {nameOf(sheet.player)}&apos;s cards. If the seat is already on another phone, this one asks for its PIN.</p>
      <Button kind="primary" size="tall" block disabled={seatBusy} onClick={() => { const p = sheet.player; claimedFor.current = p; setMe(p); setPeek(undefined); setSheet(undefined); void takeSeat(p, "me"); }}>Set up {nameOf(sheet.player)} on this phone</Button>
      <Button block onClick={() => setSheet({ kind: "me" })}>Back</Button>
    </Sheet>
  ) : sheet?.kind === "peek" ? (
    <Sheet title={`Pick for ${nameOf(sheet.player)}?`} close={() => setSheet(undefined)}>
      <p className={kit.confirm}>You&apos;ll see {nameOf(sheet.player)}&apos;s cards on this phone. Pick for them?</p>
      <Button kind="primary" size="tall" block forOther disabled={seatBusy} onClick={() => { if (hasKey(sheet.player)) { proceed(sheet.player, "peek"); setSheet(undefined); } else void takeSeat(sheet.player, "peek"); }}>Show {nameOf(sheet.player)}&apos;s cards</Button>
    </Sheet>
  ) : sheet?.kind === "join" ? (
    <Sheet title={`${nameOf(sheet.player)}'s PIN`} close={() => setSheet(undefined)}>
      <form style={{ display: "grid", gap: 12 }} onSubmit={(e) => { e.preventDefault(); if (/^\d{6}$/.test(pinText)) void joinSeat(sheet); }}>
        <p className={kit.confirm}>{nameOf(sheet.player)}&apos;s seat is on another phone. {sheet.then === "me" ? "Enter its PIN to use it here too." : "Enter its PIN to see their cards and pick for them here."}</p>
        <input className={kit.search} inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} placeholder="PIN" aria-label={`PIN for ${nameOf(sheet.player)}`}
          value={pinText} onChange={(e) => { setPinText(e.target.value.replace(/\D/g, "")); if (sheet.error) setSheet({ ...sheet, error: undefined }); }} />
        {sheet.error ? <p className={kit.sub} role="alert">{sheet.error}</p> : null}
        <Button kind="primary" size="tall" block forOther={sheet.then !== "me"} type="submit" disabled={seatBusy || pinText.length !== 6}>{sheet.then === "me" ? "Use this PIN" : `Show ${nameOf(sheet.player)}'s cards`}</Button>
      </form>
    </Sheet>
  ) : sheet?.kind === "pin" ? (
    <Sheet title={`${nameOf(sheet.player)}'s PIN`} close={() => setSheet(undefined)}>
      <p className={kit.confirm} role="status">{nameOf(sheet.player)}&apos;s seat is on this phone. Its PIN is <b className={kit.num}>{sheet.pin}</b>: another phone joins this seat with it.</p>
      <p className={kit.sub}>It&apos;s shown once. Anyone with it can see {nameOf(sheet.player)}&apos;s cards. For a new PIN later, tap &ldquo;You&rdquo; at the top; a new PIN doesn&apos;t sign out phones that already joined.</p>
      {sheet.player !== me ? <p className={kit.sub}>This phone set up {nameOf(sheet.player)}&apos;s seat, so only this phone can show a new PIN or sign other phones out. {nameOf(sheet.player)}&apos;s own phone joins with the PIN.</p> : null}
      {(sheet.others ?? 0) > 0 && !sheet.signOut ? <Button block disabled={seatBusy} onClick={() => setSheet({ ...sheet, signOut: true, error: undefined })}>Sign out other phones</Button> : null}
      {sheet.signOut ? (
        <>
          <p className={kit.confirm}>Sign out every other phone on {nameOf(sheet.player)}&apos;s seat? They&apos;ll need the new PIN to come back.</p>
          <Button kind="primary" block disabled={seatBusy} onClick={() => signOutOthers(sheet.player)}>Sign them out</Button>
          <Button block onClick={() => setSheet({ ...sheet, signOut: false })}>Keep them</Button>
        </>
      ) : null}
      {sheet.error ? <p className={kit.sub} role="alert">{sheet.error}</p> : null}
      {!sheet.signOut ? <Button kind="primary" block onClick={() => setSheet(undefined)}>Done</Button> : null}
    </Sheet>
  ) : sheet?.kind === "replace" ? (
    <Sheet title="Replace their pick?" close={() => setSheet(undefined)}>
      <p className={kit.confirm}>{nameOf(sheet.player)} has already picked. Replace their pick with {fname(sheet.value)}?</p>
      <Button kind="primary" size="tall" block forOther={sheet.player !== me} disabled={api.pending} onClick={() => { setSheet(undefined); void pickSecret(sheet.step, sheet.value, true, sheet.player); }}>Replace their pick</Button>
    </Sheet>
  ) : sheet?.kind === "undo" ? (
    <Sheet title="Take back the reveal?" close={() => setSheet(undefined)}>
      <p className={kit.confirm}>{sheet.step.startsWith("cards")
        ? "This takes back the reveal: the cards everyone was passed will be hidden again, and whoever picks again has already seen theirs."
        : `This takes back the reveal: everyone's ${sheet.step === "priority" ? "priority" : "home system"} picks will be hidden again, and whoever picks again has seen them.`}</p>
      {me !== undefined && hasKey(me) ? <p className={kit.sub}>The draft notes that {nameOf(me)}&apos;s phone undid it.</p> : null}
      <Button kind="primary" size="tall" block disabled={api.pending} onClick={() => { setSheet(undefined); undo(sheet.seen); }}>Take back the reveal</Button>
    </Sheet>
  ) : sheet?.kind === "who" ? (
    <Sheet title="What everyone has" close={() => setSheet(undefined)}>{everyone()}</Sheet>
  ) : sheet?.kind === "how" ? (
    <Sheet title="How this draft runs" close={() => setSheet(undefined)}>{howItRuns()}</Sheet>
  ) : sheet ? pickSheet(sheet) : null;

  if (wide) return desktop();

  return (
    <div className={cx(kit.root, styles.root)} {...rootAttrs(prefs)} data-log={d.log.length}>
      <header className={styles.top}>
        <div className={styles.phase}>
          <span className={styles.phaseName}>{stepName(step)}</span>
          <span className={styles.round}>Twilight&apos;s Fall · {STYLE_NAMES[d.style]}</span>
        </div>
        <div className={styles.turn}>{s.up !== undefined ? <Tag tone="now">Up: {nameOf(s.up)}</Tag> : secret ? <Tag tone="now">{s.ready.length} of {n} picked</Tag> : null}</div>
        <button className={styles.seatBtn} onClick={() => setSheet({ kind: "me" })} aria-label="Change who you are">
          <span><small>You</small><b>{me !== undefined ? nameOf(me) : "Watching"}</b></span>
        </button>
      </header>

      <main className={cx(styles.main, styles.split)}>
        <div className={styles.col}>
          {now()}
          {step?.type === "snake" || (step?.id === "kings" && acting !== undefined) || !step ? (
            <Choices label="Show" hideLabel value={view} onChange={setView} options={kinds.map((v) => ({ value: v, label: TABS[v] }))} />
          ) : null}
          {(step?.type === "snake" || !step || step.id === "kings") ? pool() : mapPreview()}
        </div>

        <div className={styles.col}>
          {myCardsCard()}
          <section className={kit.card} aria-label="Players">
            <p className={kit.eyebrow}><span>{s.speaker !== undefined ? "Seats, speaker first" : "Snake order"}</span><span>{rulesName}</span></p>
            {everyone()}
            {last && !d.gameId ? (
              // Not off while `creating`: the server refuses then, and it alone knows when that has run out.
              <Button block disabled={api.pending} onClick={() => (undoReveals ? setSheet({ kind: "undo", step: undoReveals, seen: d.log.length }) : undo(d.log.length))}>Undo: {undoLabel()}</Button>
            ) : null}
            <p className={kit.sub}>Draft code <b className={kit.num}>{d.id}</b>. Others join at /draft/tf with this code.</p>
          </section>
          <More title="How this draft runs" className={kit.card}>
            {howItRuns()}
          </More>
        </div>
      </main>

      {toast}

      {dialogs}
    </div>
  );

  // ---------- pieces (closures over the draft) ----------

  // ---------- A desktop: the strip, the stage and the rail, as in the Milty draft ----------

  function desktop() {
    const ended = !step && view === "map";
    const thing = sheet && isThing(sheet) ? sheet : undefined;
    const rows = stripRows();
    // Tabs where there's something to choose from; the other steps have one thing to show.
    const tabs = step?.type === "snake" || choosingKing || (!step && !ended);
    const waitsForSeats = d.style !== "nucleus" && s.speaker === undefined; // slices go on when priority sets the seats
    const emptyMap = waitsForSeats && !d.fixed.length; // nothing on it but Mecatol Rex
    const mapOnStage = tabs ? view === "map" : ended || (step?.type === "turns" && acting === undefined);
    return (
      <div className={cx(kit.root, styles.root, draft.desk, draft.live)} style={{ "--rows": rows.length } as React.CSSProperties} {...rootAttrs(prefs)} data-log={d.log.length}>
        <header className={styles.top}>
          <div className={styles.phase}><span className={styles.phaseName}>Twilight&apos;s Fall draft</span><span className={styles.round}>Code <b className={kit.num}>{d.id}</b> · {STYLE_NAMES[d.style]} · {rulesName}</span></div>
          <div className={styles.turn} />
          <button className={styles.seatBtn} onClick={(e) => { opener.current = e.currentTarget; setSheet({ kind: "me" }); }} aria-label="Change who you are">
            <span><small>You</small><b>{me !== undefined ? nameOf(me) : "Watching"}</b></span>
          </button>
        </header>
        <DraftStrip names={d.order.map(nameOf)} you={me !== undefined ? d.order.indexOf(me) : undefined} rows={rows} />

        <main className={cx(draft.wide, draft.run)}>
          <div className={cx(draft.stage, tabs && kinds.length > 4 && draft.stacked)}>
            {ended ? null : <div className={draft.stageHead}>{stageTitle()}{tabs ? <Choices label="Show" hideLabel value={view} onChange={setView} options={kinds.map((v) => ({ value: v, label: TABS[v] }))} /> : null}</div>}
            {mapOnStage ? <>{waitsForSeats ? <p className={kit.sub}>Slices go on the map when priority sets the seats.</p> : null}{board(cx(draft.stageMap, ended && draft.whole), ended)}</> : tabs ? cards() : hands()}
          </div>
          <aside className={cx(draft.rail, !step && draft.tight)} aria-label="Details">
            {thing ? <DockContext.Provider value={true}>{pickSheet(thing)}</DockContext.Provider> : (
              <>
                {!step ? now() : null}
                {last && !d.gameId ? (
                  <section className={cx(kit.card, draft.quietCard, draft.lastPick)} aria-label="Last pick">
                    <p className={kit.eyebrow}><span>Last pick</span></p>
                    <p className={kit.confirm}>{undoLabel().replace(/^the /, "The ")}</p>
                    <Button size="small" disabled={api.pending} onClick={() => (undoReveals ? setSheet({ kind: "undo", step: undoReveals, seen: d.log.length }) : undo(d.log.length))}>Undo</Button>
                  </section>
                ) : null}
                {myCardsCard(draft.quietCard)}
                {!step ? <section className={cx(kit.card, draft.quietCard, draft.slim)} aria-label="Map codes">{codes()}</section> : null}
                {step && !mapOnStage && !emptyMap ? (
                  <section className={cx(kit.card, draft.quietCard)} aria-label="Map so far">
                    <p className={kit.eyebrow}><span>Map so far</span></p>
                    {board(cx(draft.soFar, me !== undefined && myCards.length > 0 && draft.snug))}
                  </section>
                ) : null}
                <div className={draft.own}>
                  {ended ? <Button kind="quiet" onClick={() => setView("slice")}>Slices and Kings</Button> : null}
                  <Button kind="quiet" onClick={(e) => { opener.current = e.currentTarget; setSheet({ kind: "who" }); }}>What everyone has</Button>
                  {!ended ? <Button kind="quiet" onClick={(e) => { opener.current = e.currentTarget; setSheet({ kind: "how" }); }}>How this draft runs</Button> : null}
                </div>
              </>
            )}
          </aside>
        </main>
        {toast}
        {thing ? null : dialogs}
      </div>
    );
  }

  // The board across the top: this step's turns, or who has chosen in a secret one (never what). Once it's done, what everyone got.
  function stripRows(): StripRow[] {
    const say = (e: Entry | undefined) => (!e ? "" : e.kind === "king" ? short(String(e.value)) : "value" in e ? describe(e.kind as SnakeKind, e.value) : "");
    if (!step) {
      return ([["Slice", (p) => { const x = holding(d.log, p, "slice"); return x !== undefined ? describe("slice", x) : ""; }], ["King", (p) => short(kingOf(d, p))], ["Home", (p) => short(s.homes[p]?.drawn ?? s.homes[p]?.card)]] as [string, (p: number) => string][])
        .map(([label, of]) => ({ label, cells: d.order.map((p) => ({ text: of(p) })) }));
    }
    if (step.type === "secret") return [{ label: SECRETS[step.id], now: true, cells: d.order.map((p) => (s.ready.includes(p) ? { text: "Chosen" } : { text: "Waiting", state: "waiting" })) }];
    if (step.type === "snake") {
      const made = d.log.filter((e) => step.kinds.includes(e.kind as SnakeKind));
      return snakeRows(n, step.kinds.length, made.length, (i) => say(made[i]));
    }
    const kind = step.id === "home" ? "home" : "king", made = d.log.filter((e) => e.kind === kind), first = s.speaker !== undefined ? s.seatOf[s.speaker]! : 0;
    const turns = step.seats.map((seat) => s.playerAt[(first + seat) % n]);
    return [{ label: kind === "home" ? "Homes" : "Kings", now: true, cells: d.order.map((p) => cell(turns.indexOf(p), made.length, () => (kind === "home" ? short(s.homes[p]?.drawn ?? s.homes[p]?.card) : short(kingOf(d, p))))) }];
  }

  function stageTitle() {
    const helpingOut = acting !== undefined && acting !== me;
    const whose = acting === me ? "Your" : `${nameOf(acting)}'s`;
    const secretly = secret === "cards1" ? "keep 1 of 3 cards" : secret === "cards2" ? "keep 1 of 2 cards" : secret === "priority" ? "a priority card" : "a home system";
    const need = step?.type === "snake" && acting !== undefined ? step.kinds.filter((k) => holding(d.log, acting, k) === undefined).map((k) => KIND_NAMES[k]).join(", ").replace(/, ([^,]*)$/, " or $1") : choosingKing ? "a King" : secret ? secretly : "a home system";
    return (
      <div className={kit.line}>
        <h1 className={draft.heading}>{!step ? "What everyone took" : acting !== undefined ? `${whose} pick: ${need}` : secret ? `Everyone picks in secret: ${secretly}` : `${nameOf(s.up)} is picking${step.type === "snake" ? "" : ` ${need}`}`}</h1>
        {helpingOut ? <Button kind="quiet" onClick={() => (secret ? setPeek(undefined) : setHelping(undefined))}>Stop</Button>
          : step && !secret && acting === undefined ? <Button forOther size="small" disabled={seatBusy} onClick={helpNow}>Pick for {nameOf(s.up)}</Button> : null}
      </div>
    );
  }

  function helpNow() {
    if (step?.id === "home" && s.up !== undefined && !hasKey(s.up)) void takeSeat(s.up, "help");
    else if (s.up !== undefined) proceed(s.up, "help");
  }

  // A secret step, or a home system in turn: the hand of whoever this screen picks for, as cards. Nobody's seat, no hand.
  function hands() {
    const home = step?.id === "home";
    const waiting = secret ? d.order.filter((p) => !s.ready.includes(p) && p !== acting) : [];
    const onPick = (c: string, replacing?: boolean) => (!secret ? pickHome(c) : replacing && acting !== undefined && acting !== me ? setSheet({ kind: "replace", player: acting, step: secret, value: c }) : pickSecret(secret, c, replacing));
    const verb = !secret ? "Use" : secret.startsWith("cards") ? "Keep" : "Pick";
    const h = hand;
    return (
      <>
        {acting !== undefined ? <p className={kit.sub}>{secret ? secretSub(secret) : "That faction's home system is yours. The other card sets your starting units."}</p> : null}
        {acting === undefined ? null : held !== undefined ? <section className={cx(kit.card, draft.quietCard)} aria-label="Already picked">{heldNote(held)}</section> : h && "choose" in h ? (
          <div className={cx(draft.cards, draft.three)} role="group" aria-label={`${nameOf(acting)}'s cards`}>
            {h.choose.map((c) => (
              <button key={c} className={cx(styles.slice, draft.big, draft.crest)} data-open={h.staged === c || undefined} disabled={api.pending} onClick={() => onPick(c, !!h.staged && h.staged !== c)}>
                <span className={draft.crestIcon}><FactionIcon factionId={c as FactionId} size="100%" /></span>
                <b>{fname(c)}</b>
                <span className={kit.sub}>{home && c === KELERES ? "The app draws a faction no one holds and gives you its home" : `Priority ${PRIORITY[c]}`}</span>
                <span className={draft.verb}>{h.staged === c ? "Picked" : h.staged ? `${verb} instead` : verb}</span>
              </button>
            ))}
          </div>
        ) : <section className={cx(kit.card, draft.quietCard)} aria-label={`${nameOf(acting)}'s cards`}>{cardRows(h, acting, verb, onPick, home)}</section>}
        {secret ? (
          <section className={cx(kit.card, draft.quietCard)} aria-label="Waiting for">
            <p className={kit.sub}>{waiting.length ? `Waiting for ${waiting.map(nameOf).join(", ")}. It's all shown when everyone has picked.` : acting !== undefined && !s.ready.includes(acting) ? `Waiting for ${nameOf(acting)}.` : "Everyone has picked."}</p>
            {waiting.length ? <div className={tf.waiting}>{waiting.map((p) => <Button key={p} size="small" forOther onClick={() => setSheet({ kind: "peek", player: p })}>Pick for {nameOf(p)}</Button>)}</div> : null}
          </section>
        ) : null}
      </>
    );
  }

  // What there is to take: slices as pictures, the rest as big cards.
  function cards() {
    const look = (kind: SnakeKind, value: number | string) => (e: React.MouseEvent<HTMLElement>) => { opener.current = e.currentTarget; setSheet({ kind, value }); };
    const state = (kind: SnakeKind, value: number | string) => ({ "data-taken": took(kind, value) !== undefined || undefined, "data-open": (sheet?.kind === kind && "value" in sheet && sheet.value === value) || undefined, onClick: look(kind, value), "aria-haspopup": "dialog" as const });
    const owner = (kind: SnakeKind, value: number | string) => { const p = took(kind, value); return p !== undefined ? <Tag tone="done">{nameOf(p)}</Tag> : null; };
    if (view === "slice") {
      return (
        <>
          <div className={draft.cards} role="group" aria-label="Slices">
            {d.slices.map((tiles, i) => {
              const st = sliceStats(tiles.map(base.info));
              return (
                <button key={i} className={cx(styles.slice, draft.big)} {...state("slice", i)} aria-label={`Slice ${i + 1}`} aria-description={`${st.optimal.resources} resources, ${st.optimal.influence} influence. ${badges(st, true)}.${took("slice", i) !== undefined ? ` ${nameOf(took("slice", i))} has this.` : ""}`}>
                  <span className={draft.bigTop}><b>Slice {i + 1}</b><span className={kit.num}>{st.optimal.resources} / {st.optimal.influence}</span></span>
                  <SliceArt tiles={tiles} layout={layout} size={huge ? 51 : large ? 37 : 31} />
                  {owner("slice", i) ?? <span className={kit.sub}>{badges(st, true)}</span>}
                </button>
              );
            })}
          </div>
          <p className={kit.sub}>Best resources / influence. R, B, G, Y: technology skips. ★ legendary planet.</p>
        </>
      );
    }
    const things: { value: number | string; body: React.ReactNode }[] = view === "seat" ? Array.from({ length: n }, (_, i) => ({ value: i, body: <><b className={draft.place}>{SEATS[i]}</b><span className={kit.sub}>{nucleusSeatDetail(i)}</span></> }))
      : view === "pack" ? d.packs.map((cs, i) => ({ value: i, body: <><b className={draft.place}>Pack {i + 1}</b><span className={kit.sub}>{cs.map((c) => `${PRIORITY[c]} ${short(c)}`).join(" · ")}</span></> }))
      : d.kings.map((k) => ({ value: k, body: <><Swatch faction={k as FactionId} color={base.factions[k]?.color} large /><b>{fname(k)}</b><span className={kit.sub}>{base.factions[k]?.color}</span></> }));
    const kind = view as SnakeKind;
    return (
      <div className={cx(draft.cards, draft.three)} role="group" aria-label={TABS[view]}>
        {things.map(({ value, body }) => <button key={value} className={cx(styles.slice, draft.big, draft.crest)} {...state(kind, value)}>{body}{owner(kind, value)}</button>)}
      </div>
    );
  }

  function myCardsCard(className?: string) {
    return me !== undefined && myCards.length ? (
      <section className={cx(kit.card, className)} aria-label="Your cards">
        <p className={kit.eyebrow}><span>Your cards</span><span>{d.gameId ? "Everyone can see them now" : wide ? (step ? "Secret for now" : "Now public") : "Only on your phone until shown"}</span></p>
        <ul className={styles.list}>{myCards.map((c) => <li key={c}><RefCard f={c} name={fname(c)} /><span className={kit.grow} />{roleOf(me, c)}</li>)}</ul>
      </section>
    ) : null;
  }

  function everyone() { return <ul className={tf.who}>{playersInOrder().map(playerRow)}</ul>; }
  function howItRuns() { return <ol className={tf.steps}>{runThrough(d.style, d.rules).map(([t, x]) => <li key={t}><b>{t}</b><span>{x}</span></li>)}</ol>; }

  function short(f: Optional<string>) { return f ? base.factions[f]?.shortname ?? f : ""; }

  function roleOf(p: number, card: string) {
    if (s.priority[p] === card) return <Tag>Priority</Tag>;
    if (s.homes[p]?.card === card) return <Tag>Home</Tag>;
    if (s.units[p] === card) return <Tag>{wide ? "Units" : "Starting units"}</Tag>;
    if (myHand?.staged === card) return <Tag tone="now">Picked</Tag>;
    return null;
  }

  function undoLabel() {
    const e = last!;
    if (e.kind === "units") {
      const before = d.log.filter((x) => x.act === e.act && x.kind !== "units").at(-1);
      return before && "player" in before ? `${nameOf(before.player)}'s last pick` : "the last pick";
    }
    if (e.kind === "reveal") return e.step.startsWith("cards") ? "the last card kept" : `the last ${e.step} pick (hides them again)`;
    if (e.kind === "ready") return `${nameOf(e.player)}'s secret pick`;
    if (e.kind === "home") return `${nameOf(e.player)} took the ${fname(e.value)} home`;
    return `${nameOf(e.player)} took ${describe(e.kind, e.value)}`;
  }

  function playersInOrder() {
    if (s.speaker !== undefined) {
      const sp = s.seatOf[s.speaker]!;
      return Array.from({ length: n }, (_, i) => s.playerAt[(sp + i) % n]!).filter((p) => p !== undefined);
    }
    return d.order;
  }

  function playerRow(p: number) {
    const slice = holding(d.log, p, "slice"), seat = holding(d.log, p, "seat"), pack = holding(d.log, p, "pack"), king = kingOf(d, p);
    const home = s.homes[p];
    const bits = [
      slice !== undefined ? `Slice ${Number(slice) + 1}` : null,
      seat !== undefined ? SEATS[Number(seat)] : d.style !== "nucleus" && s.seatOf[p] !== undefined ? SEATS[s.seatOf[p]!] : null,
      pack !== undefined ? `Pack ${Number(pack) + 1}` : null,
    ].filter(Boolean);
    return (
      <li key={p}>
        <span className={kit.line} style={{ gap: 8 }}>
          {king ? <Swatch faction={king as FactionId} color={base.factions[king]?.color} small /> : null}
          <b>{nameOf(p)}</b>{p === me ? <span className={kit.sub}>(you)</span> : null}
        </span>
        <span className={kit.line} style={{ gap: 6 }}>
          {p === s.speaker ? <Tag>Speaker</Tag> : null}
          {p === s.up ? <Tag tone="now">Picking</Tag> : null}
          {secret && s.ready.includes(p) ? <Tag tone="done">Picked</Tag> : null}
        </span>
        <span className={tf.holds}>
          {bits.length ? <span>{bits.join(" · ")}</span> : null}
          {king ? <span>King <b>{fname(king)}</b></span> : null}
          {s.priority[p] ? <span>Priority <b>{PRIORITY[s.priority[p]!]} {fname(s.priority[p])}</b></span> : null}
          {home ? <span>Home <b>{fname(home.drawn ?? home.card)}</b>{home.drawn ? ` (Keleres drew it)` : ""}</span> : null}
          {s.units[p] ? <span>Units <b>{fname(s.units[p])}</b></span> : null}
          {!bits.length && !king && !s.priority[p] ? <span>Nothing yet</span> : null}
        </span>
      </li>
    );
  }

  function now() {
    if (d.gameId) {
      const king = me !== undefined ? kingOf(d, me) : undefined;
      return (
        <section className={cx(kit.card, styles.hero)} aria-label="Game ready">
          <p className={kit.eyebrow}><span>Draft done</span></p>
          <h2 className={kit.title}>The game is ready</h2>
          <p className={kit.sub}>Game code <b className={kit.num}>{d.gameId}</b>. Its first step is the inaugural splice.</p>
          {discordLost ? <p className={kit.banner} role="alert">The game was made, but its Discord settings didn&apos;t save. Change them in the game&apos;s settings.</p> : null}
          <Button kind="primary" size="tall" block onClick={() => openGame(d.gameId!)}>Open the game{king ? ` as ${fname(king)}` : ""}</Button>
          <Rows><RowLink href={`/game/${d.gameId}/main`} external title="Open the table screen" /></Rows>
        </section>
      );
    }
    if (!step) {
      return (
        <section className={cx(kit.card, styles.hero)} aria-label="Everyone has picked">
          <p className={kit.eyebrow}><span>Draft done</span></p>
          <h2 className={kit.title}>Everyone has picked</h2>
          <p className={kit.sub}>Creating the game builds the map, seats everyone from the speaker, and gives each King its home system and starting units.</p>
          <Button kind="primary" size="tall" block disabled={api.pending} onClick={create}>{d.creating ? "Creating the game…" : "Create the game"}</Button>
        </section>
      );
    }
    if (step.type === "secret") return secretNow(step.id);
    if (acting === undefined) {
      return (
        <section className={kit.card} aria-label="Up now">
          <p className={kit.eyebrow}><span>{step.id === "home" ? "Picking a home system" : step.id === "kings" ? "Choosing a King" : "Picking now"}</span></p>
          <h2 className={kit.title}>{nameOf(s.up)}</h2>
          <Button forOther block disabled={seatBusy} onClick={() => (step.id === "home" && s.up !== undefined && !hasKey(s.up) ? void takeSeat(s.up, "help") : s.up !== undefined && proceed(s.up, "help"))}>Pick for {nameOf(s.up)}</Button>
        </section>
      );
    }
    const banner = acting !== me ? <div className={kit.banner}><span className={kit.grow}>You&apos;re picking for <b>{nameOf(acting)}</b>.</span><Button size="small" onClick={() => setHelping(undefined)}>Stop</Button></div> : null;
    if (step.type === "snake") {
      const need = step.kinds.filter((k) => holding(d.log, acting, k) === undefined);
      return (
        <section className={cx(kit.card, styles.hero)} aria-label="Your pick">
          {banner}
          <p className={kit.eyebrow}><span>{acting === me ? "Your pick" : `${nameOf(acting)}'s pick`}</span></p>
          <h2 className={kit.title}>Take {need.map((k) => KIND_NAMES[k]).join(", ").replace(/, ([^,]*)$/, " or $1")}</h2>
          <p className={kit.sub}>Tap one below to see it, then take it.</p>
        </section>
      );
    }
    if (step.id === "kings") {
      return (
        <section className={cx(kit.card, styles.hero)} aria-label="Choose a King">
          {banner}
          <p className={kit.eyebrow}><span>{acting === me ? "Your turn" : `${nameOf(acting)}'s turn`}</span></p>
          <h2 className={kit.title}>Choose a Mahact King</h2>
          <p className={kit.sub}>The speaker chooses last. Tap a King below to see it.</p>
        </section>
      );
    }
    // Home system, one at a time.
    return (
      <section className={cx(kit.card, styles.hero)} aria-label="Pick a home system">
        {banner}
        <p className={kit.eyebrow}><span>{acting === me ? "Your turn" : `${nameOf(acting)}'s turn`}</span></p>
        <h2 className={kit.title}>Pick a home system</h2>
        <p className={kit.sub}>Show one of your two cards; that faction&apos;s home system is yours. The other card sets your starting units.</p>
        {held !== undefined ? heldNote(held) : cardRows(hand, acting, "Use", pickHome, true)}
      </section>
    );
  }

  // Who this screen was picking for has picked on another phone; this player's own cards wait for a tap.
  function heldNote(p: number) {
    return <><p className={kit.confirm} role="status">{nameOf(p)} has already picked {helped?.step === "home" ? "a home system" : helped?.step === "priority" ? "a priority card" : "a card"}.</p><Button block={!wide} className={wide ? draft.own : undefined} onClick={() => setHelped(undefined)}>Show your cards</Button></>;
  }

  function secretSub(stepId: SecretStep) {
    return stepId === "cards1" ? `The other 2 go to ${nameOf((acting! + 1) % n)}.`
      : stepId === "cards2" ? `${nameOf((acting! - 1 + n) % n)} passed you these. The other goes to ${nameOf((acting! + 1) % n)}, and you'll get one more.`
      : stepId === "priority" ? (d.style === "nucleus" ? "Lowest number is speaker. Everyone's pick is shown when all have picked." : "Lowest number is speaker, and players sit clockwise in priority order. Shown when all have picked.")
      : "That faction's home system is yours; the other card sets your starting units. Shown when all have picked.";
  }

  function secretNow(stepId: SecretStep) {
    const mine = acting !== undefined;
    const waiting = Array.from({ length: n }, (_, p) => p).filter((p) => !s.ready.includes(p));
    const title = stepId === "cards1" ? "Keep 1 of your 3 cards" : stepId === "cards2" ? "Keep 1 of these 2 cards" : stepId === "priority" ? "Pick your priority card" : "Pick your home system";
    const sub = secretSub(stepId);
    return (
      <section className={cx(kit.card, styles.hero)} aria-label={title}>
        {mine && acting !== me ? <div className={kit.banner}><span className={kit.grow}>You&apos;re picking for <b>{nameOf(acting)}</b>.</span><Button size="small" onClick={() => setPeek(undefined)}>Stop</Button></div> : null}
        {mine ? (
          <>
            <p className={kit.eyebrow}><span>{acting === me ? "Your pick" : `${nameOf(acting)}'s pick`}</span><span>In secret</span></p>
            <h2 className={kit.title}>{title}</h2>
            <p className={kit.sub}>{sub}</p>
            {held !== undefined ? heldNote(held) : cardRows(hand, acting, stepId.startsWith("cards") ? "Keep" : "Pick", (c, replacing) => (replacing && acting !== undefined && acting !== me ? setSheet({ kind: "replace", player: acting, step: stepId, value: c }) : pickSecret(stepId, c, replacing)), stepId === "home")}
          </>
        ) : (
          <>
            <p className={kit.eyebrow}><span>Everyone picks in secret</span></p>
            <h2 className={kit.title}>{title.replace("your", "a").replace("Your", "A")}</h2>
          </>
        )}
        <p className={kit.sub}>{waiting.length ? `Waiting for ${waiting.map(nameOf).join(", ")}.` : "Everyone has picked."}</p>
        {waiting.filter((p) => p !== acting).length ? (
          <div className={tf.waiting}>{waiting.filter((p) => p !== acting).map((p) => <Button key={p} size="small" forOther onClick={() => setSheet({ kind: "peek", player: p })}>Pick for {nameOf(p)}</Button>)}</div>
        ) : null}
      </section>
    );
  }

  // `replacing` when they've picked another card already: their own pick is
  // replaced at once; someone else's asks first (secretNow).
  function cardRows(h: Optional<HandState>, p: Optional<number>, verb: string, onPick: (c: string, replacing?: boolean) => void, home?: boolean) {
    if (h && "needKey" in h && p !== undefined) {
      return (
        <>
          <p className={kit.sub}>This phone doesn&apos;t hold {nameOf(p)}&apos;s seat, so it can&apos;t show their cards.</p>
          <Button block forOther={p !== me} disabled={seatBusy} onClick={() => takeSeat(p, seatUseFor(p))}>Use {nameOf(p)}&apos;s seat on this phone</Button>
        </>
      );
    }
    if (h && "error" in h) {
      return (
        <>
          <p className={kit.sub} role="alert">Couldn&apos;t load the cards. Check the connection.</p>
          <Button block onClick={h.retry}>Try again</Button>
        </>
      );
    }
    if (!h || !("choose" in h)) return <p className={kit.sub}>Loading the cards…</p>;
    return (
      <Rows flush>
        {h.choose.map((c) => (
          <RowAction key={c} disabled={api.pending} onClick={() => onPick(c, !!h.staged && h.staged !== c)} verb={h.staged === c ? "Picked" : h.staged ? `${verb} instead` : verb}
            lead={home ? homeTile(c) : <span className={tf.prio}>{PRIORITY[c]}</span>}
            title={fname(c)} detail={home ? (c === KELERES ? "Keleres: the app draws a faction no one holds and gives you its home" : `Priority ${PRIORITY[c]}`) : undefined} />
        ))}
      </Rows>
    );
  }

  function homeTile(f: string) {
    const num = f === KELERES ? undefined : getFactionSystemNumber({ id: f as FactionId });
    // eslint-disable-next-line @next/next/no-img-element
    return num ? <img className={tf.homeTile} src={`/images/systems/ST_${num}.png`} alt="" /> : <FactionIcon factionId={f as FactionId} size={36} />;
  }

  function pool() {
    const canTake = (kind: SnakeKind) => acting !== undefined && ((step?.type === "snake" && step.kinds.includes(kind)) || (step?.id === "kings" && kind === "king")) && holding(d.log, acting, kind) === undefined;
    if (view === "map") return mapPreview();
    if (view === "slice") {
      return (
        <section className={kit.card} aria-label="Slices">
          <p className={kit.eyebrow}><span>Slices</span><span>Optimal res / inf</span></p>
          <div className={styles.slices}>
            {d.slices.map((tiles, i) => {
              const owner = took("slice", i);
              const st = sliceStats(tiles.map(base.info));
              return (
                <button key={i} className={styles.slice} data-taken={owner !== undefined || undefined} onClick={() => setSheet({ kind: "slice", value: i })} aria-label={`Slice ${i + 1}`} aria-haspopup="dialog">
                  <b>Slice {i + 1}</b>
                  <SliceArt tiles={tiles} layout={layout} size={20} />
                  <span className={kit.num}>{st.optimal.resources} / {st.optimal.influence}</span>
                  {owner !== undefined ? <Tag>{nameOf(owner)}</Tag> : canTake("slice") ? <Tag tone="now">Open</Tag> : null}
                </button>
              );
            })}
          </div>
        </section>
      );
    }
    if (view === "seat") {
      return (
        <section className={kit.card} aria-label="Seats">
          <p className={kit.eyebrow}><span>Seats</span><span>Clockwise from the top of the map</span></p>
          <Rows flush>{Array.from({ length: n }, (_, i) => { const owner = took("seat", i); return <RowLink key={i} disabled={owner !== undefined && acting !== undefined} onClick={() => setSheet({ kind: "seat", value: i })} title={SEATS[i]} detail={nucleusSeatDetail(i)} end={owner !== undefined ? nameOf(owner) : undefined} />; })}</Rows>
        </section>
      );
    }
    if (view === "pack") {
      return (
        <section className={kit.card} aria-label="Packs">
          <p className={kit.eyebrow}><span>Card packs</span><span>{d.packs.length}</span></p>
          <Rows flush>{d.packs.map((cards, i) => { const owner = took("pack", i); return <RowLink key={i} disabled={owner !== undefined && acting !== undefined} onClick={() => setSheet({ kind: "pack", value: i })} title={`Pack ${i + 1}`} detail={cards.map((c) => `${PRIORITY[c]} ${base.factions[c]?.shortname ?? c}`).join(" · ")} end={owner !== undefined ? nameOf(owner) : undefined} />; })}</Rows>
        </section>
      );
    }
    return (
      <section className={kit.card} aria-label="Kings">
        <p className={kit.eyebrow}><span>Mahact Kings</span><span>{d.kings.length}</span></p>
        <Rows flush>{d.kings.map((k) => { const owner = took("king", k); return <RowLink key={k} disabled={owner !== undefined && acting !== undefined} onClick={() => setSheet({ kind: "king", value: k })} lead={<Swatch faction={k as FactionId} color={base.factions[k]?.color} large />} title={fname(k)} detail={base.factions[k]?.color} end={owner !== undefined ? nameOf(owner) : undefined} />; })}</Rows>
      </section>
    );
  }

  function nucleusSeatDetail(i: number) {
    const tiles = layout.core[i]!.map((at) => d.fixed[layout.fixed.indexOf(at)]!).filter(Boolean);
    const st = sliceStats(tiles.map(base.info));
    return `Centre systems in front: ${st.optimal.resources} / ${st.optimal.influence} optimal`;
  }

  function pickSheet(sh: { kind: SnakeKind; value: number | string; turn?: Turn }) {
    const { kind, value, turn } = sh;
    const owner = took(kind, value);
    const can = acting !== undefined && owner === undefined && holding(d.log, acting, kind) === undefined && pickable(kind);
    const title = kind === "slice" ? `Slice ${Number(value) + 1}` : kind === "seat" ? SEATS[Number(value)]! : kind === "pack" ? `Pack ${Number(value) + 1}` : fname(String(value));
    const sentence = acting === undefined ? "" : kind === "king" ? `${nameOf(acting)} plays ${fname(String(value))}?` : `${nameOf(acting)} takes ${title}?`;
    const tiles = kind === "slice" ? d.slices[Number(value)]! : [];
    const ask = owner !== undefined ? <p className={kit.sub}>{nameOf(owner)} has this.</p>
      : turn && turnGone(turn, seen, acting) ? <p className={kit.sub}>{goneLine(turn, seen, me, nameOf)}</p>
      : can ? (<><p className={kit.confirm}>{sentence}</p><Button kind="primary" size="tall" block disabled={api.pending} onClick={() => pick(kind, value, turn)}>Take it</Button></>)
      : null;
    return (
      <Sheet title={title} close={() => setSheet(undefined)} dock={wide}>
        {kind === "slice" ? (
          <>
            <SliceArt tiles={tiles} layout={layout} size={!wide ? 40 : huge ? 56 : 36} />
            <ul className={styles.list}>{tiles.map((t) => <li key={t}><span className={kit.grow}><b>{(base.systems[t]?.planets ?? []).map((p) => base.planets[p]?.name ?? p).join(", ") || (base.info(t).wormholes.length ? `${base.info(t).wormholes.join(" and ").toLowerCase()} wormhole` : "No planets")}</b><br /><span className={kit.sub}>{[base.info(t).red ? "Red" : "Blue", base.info(t).legendary ? "legendary" : "", base.info(t).skips.length ? `${base.info(t).skips.join(", ")} skip` : "", `tile ${t}`].filter(Boolean).join(" · ")}</span></span><span className={kit.num}>{base.info(t).total.resources}/{base.info(t).total.influence}</span></li>)}</ul>
          </>
        ) : kind === "pack" ? (
          <ul className={styles.list}>{d.packs[Number(value)]!.map((c) => <li key={c}><RefCard f={c} name={fname(c)} /></li>)}</ul>
        ) : kind === "king" ? (
          <div className={kit.line}><Swatch faction={String(value) as FactionId} color={base.factions[String(value)]?.color} large /><span className={kit.sub}>{base.factions[String(value)]?.color} pieces, its own flagship and mech, and the two King technologies.</span></div>
        ) : <p className={kit.sub}>{nucleusSeatDetail(Number(value))}.</p>}
        {wide ? <div className={draft.takeBar}>{ask}</div> : ask}
      </Sheet>
    );
  }

  function mapTokens() {
    const tokens = [...layout.template];
    layout.fixed.forEach((at, i) => { tokens[at] = d.fixed[i]!; });
    for (let seat = 0; seat < n; seat++) {
      const p = s.playerAt[seat];
      const slice = p !== undefined ? holding(d.log, p, "slice") : undefined;
      if (slice !== undefined) arrangeFor(layout, seat, d.slices[Number(slice)]!, d.fixed, (id) => ANOMALIES.has(id)).forEach((t, j) => { tokens[layout.slots[seat]![j]!] = t; });
      const home = p !== undefined ? s.homes[p] : undefined;
      const homeFaction = home?.drawn ?? home?.card;
      tokens[layout.homes[seat]!] = homeFaction ? getFactionSystemNumber({ id: homeFaction as FactionId }) : "0";
    }
    return tokens;
  }

  function board(className?: string, names?: boolean) {
    const tokens = mapTokens();
    return (
      <div className={cx(styles.board, className)}><div className={styles.boardInner} style={{ cursor: "default" }}>
        <GameMap mapString={tokens.join(" ")} mapStyle={layout.mapStyle} factions={[]} expansions={["POK", "THUNDERS EDGE", "TWILIGHTS FALL"] as Expansion[]} hideLegend hideFracture />
        {names ? <HomeNames places={tokens.length} homes={layout.homes} label={(seat) => { const p = s.playerAt[seat]; return p !== undefined ? <><b>{nameOf(p)}</b>{short(kingOf(d, p))}</> : null; }} /> : null}
      </div></div>
    );
  }

  function codes() {
    const tokens = mapTokens();
    return <MapCodes mapString={tokens.join(" ")} expansions={["POK"]} homes={layout.homes.map((at, seat) => ({ number: tokens[at], who: nameOf(s.playerAt[seat]) }))} />;
  }

  function mapPreview() {
    return (
      <section className={kit.card} aria-label="Map">
        <p className={kit.eyebrow}><span>Map so far</span><span>{d.style === "nucleus" ? "Seat 1 at the top" : s.speaker !== undefined ? "Speaker at the top" : "Slices go on when priority sets the seats"}</span></p>
        {board()}
        {!s.step ? codes() : null}
      </section>
    );
  }
}

function RefCard({ f, name }: { f: string; name: string }) {
  return <span className={tf.card}><span className={tf.prio}>{PRIORITY[f]}</span><FactionIcon factionId={f as FactionId} size={22} /><span className={tf.cardName}>{name}</span></span>;
}

// A slice as it sits on the map: the home below, Mecatol Rex above.
function SliceArt({ tiles, layout, size }: { tiles: string[]; layout: Layout; size: number }) {
  const cells = [{ c: [0, 0, 0] as [number, number, number], id: undefined as Optional<string>, home: true }, ...layout.canonical.map((c, j) => ({ c, id: tiles[j], home: false }))]
    .map((x) => ({ ...x, ...toPixel([-x.c[0], -x.c[1], -x.c[2]], size) }));
  const hw = size, hh = (Math.sqrt(3) / 2) * size;
  const minX = Math.min(...cells.map((p) => p.x)) - hw, maxX = Math.max(...cells.map((p) => p.x)) + hw;
  const minY = Math.min(...cells.map((p) => p.y)) - hh, maxY = Math.max(...cells.map((p) => p.y)) + hh;
  return (
    <div className={styles.sliceArt} style={{ width: maxX - minX, height: maxY - minY }} aria-hidden="true">
      {cells.map((p, k) => p.id ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={k} src={`/images/systems/ST_${p.id}.png`} alt="" style={{ left: p.x - hw - minX, top: p.y - hh - minY, width: 2 * hw, height: 2 * hh }} />
      ) : <span key={k} className={styles.hexHome} style={{ left: p.x - hw - minX, top: p.y - hh - minY, width: 2 * hw, height: 2 * hh }}>{p.home ? "Home" : ""}</span>)}
    </div>
  );
}
