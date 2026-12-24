"use client";
// /draft/[draftId]: the live Milty draft. Every phone sees the same draft;
// anyone can pick for whoever is up, the way /play lets anyone help.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import FactionIcon from "../../components/FactionIcon/FactionIcon";
import GameMap from "../../components/Map/GameMap";
import { getFactionSystemNumber } from "../../util/map";
import { Optional } from "../../util/types/types";
import styles from "../play/play.module.scss";
import { Button, Choices, Cite, cx, DockContext, kit, RowLink, Rows, Sheet as KitSheet, Tag, rootAttrs, useDevicePrefs, useMedia, WIDE } from "../ui/kit";
import { FactionPopouts } from "../home/FactionInfo";
import { MapCodes } from "../play/MapCodes";
import draftStyles from "./draft.module.scss";
import { DraftStrip, snakeRows } from "./DraftStrip";
import { layoutFor } from "./layout";
import { buildMapString, distance, drawFactions, holdings, newSeed, pickerAt, sliceStats, spiral, toPixel, type Draft, type Layout, type PickKind, type TileInfo } from "./milty";
import { draftableFactions, makeSlices } from "./NewDraft";
import { SliceArt } from "./SliceArt";
import { useBase, useDraft, useDraftApi } from "./useDraft";

const POSITIONS = ["Speaker", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th"];
const WORMHOLE: Record<string, string> = { ALPHA: "α", BETA: "β", GAMMA: "γ", DELTA: "δ", EPSILON: "ε" };
const SKIP: Record<string, string> = { red: "R", blue: "B", green: "G", yellow: "Y" };
type View = "slice" | "faction" | "position" | "map";
const VIEWS: { value: View; label: string }[] = [{ value: "slice", label: "Slices" }, { value: "faction", label: "Factions" }, { value: "position", label: "Positions" }, { value: "map", label: "Map" }];
type Sheet = { kind: "me" } | { kind: PickKind; value: number | string };

function useMe(id: string) {
  const key = `draft-me-${id}`;
  const [me, setMeState] = useState<Optional<number>>();
  const [loaded, setLoaded] = useState(false);
  useEffect(() => { try { const v = localStorage.getItem(key); setMeState(v === null ? undefined : Number(v)); } catch {} setLoaded(true); }, [key]);
  const setMe = (v: Optional<number>) => { setMeState(v); try { v === undefined ? localStorage.removeItem(key) : localStorage.setItem(key, String(v)); } catch {} };
  return [me, setMe, loaded] as const;
}

export default function DraftApp({ id }: { id: string }) {
  const { draft, missing, error, tf } = useDraft(id);
  const { prefs } = useDevicePrefs();
  const wide = useMedia(WIDE);
  const router = useRouter();
  // A Twilight's Fall code typed into the Milty page goes to its own draft.
  useEffect(() => { if (tf) router.replace(`/draft/tf/${id}`); }, [tf, id, router]);
  if (error) {
    return (
      <div className={cx(kit.root, styles.root)} {...rootAttrs(prefs)}><main className={styles.main}>
        <section className={kit.card}><h2 className={kit.title}>The draft couldn't be read</h2>
          <p className={kit.sub}>The server refused to send it. On a new install this usually means the Firestore rules for drafts haven't been deployed yet (docs/ktn/ci-cd.md).</p>
          <Rows><RowLink href="/draft" title="Make or join a draft" /></Rows></section>
      </main></div>
    );
  }
  if (tf) {
    return (
      <div className={cx(kit.root, styles.root)} {...rootAttrs(prefs)}><main className={styles.main}>
        <section className={kit.card}><h2 className={kit.title}>{id} is a Twilight&apos;s Fall draft</h2>
          <Rows><RowLink href={`/draft/tf/${id}`} title="Open the Twilight's Fall draft" /></Rows></section>
      </main></div>
    );
  }
  if (missing) {
    return (
      <div className={cx(kit.root, styles.root)} {...rootAttrs(prefs)}><main className={styles.main}>
        <section className={kit.card}><h2 className={kit.title}>No draft with the code {id}</h2>
          <Rows><RowLink href="/draft" title="Make or join a draft" /></Rows></section>
      </main></div>
    );
  }
  if (!draft) return <div className={cx(kit.root, styles.root)} {...rootAttrs(prefs)}><main className={styles.main}><p className={kit.sub}>Loading the draft…</p></main></div>;
  return <Live draft={draft} wide={wide} />;
}

function Live({ draft: d, wide }: { draft: Draft; wide: boolean }) {
  const router = useRouter();
  const { prefs } = useDevicePrefs();
  const base = useBase();
  const api = useDraftApi(d.id);
  const [me, setMe, meLoaded] = useMe(d.id);
  const [helping, setHelping] = useState<Optional<number>>();
  const [view, setView] = useState<View>("slice");
  // On a desktop the finished draft is the map, until someone asks for the slices and factions; an undone pick goes back to them.
  const over = d.picks.length === d.players.length * 3, wasOver = useRef(false);
  useEffect(() => {
    if (wide && over) { setView("map"); setSheet((s) => (s?.kind === "me" ? s : undefined)); } // whatever was open gives way to "Create the game"
    else if (wide && wasOver.current) setView((v) => (v === "map" ? "slice" : v));
    wasOver.current = over;
  }, [wide, over]);
  const [sheet, setSheet] = useState<Optional<Sheet>>();
  // The start's answer: the game was made, but the Discord choice made with the draft didn't save.
  const [discordLost, setDiscordLost] = useState(false);
  const n = d.players.length;
  const nameOf = (p: Optional<number>) => (p === undefined ? "Someone" : d.players[p] || `Player ${p + 1}`);
  const fname = (f: string) => base.factions[f]?.shortname ?? f;
  const up = pickerAt(d.order, d.picks.length);
  const done = up === undefined;
  const acting = up !== undefined && (up === me || up === helping) ? up : undefined;
  const w = layoutFor(n, d.expansions);
  const took = (kind: PickKind, value: number | string) => d.picks.find((p) => p.kind === kind && p.value === value)?.player;

  // Helping is for one pick: it ends when the pick count moves.
  useEffect(() => setHelping(undefined), [d.picks.length]);

  // First time on a phone: ask who's holding it (once the stored answer has loaded). Once, so "just watching" is an answer.
  const asked = useRef(false);
  useEffect(() => { if (!meLoaded || asked.current) return; asked.current = true; if (me === undefined && !done) setSheet((s) => s ?? { kind: "me" }); }, [meLoaded, me, done]);

  // On a desktop a slice, faction or position opens in the rail; when it closes, the focus goes back to the card
  // it was opened from. (The sheet's own way back is the first card opened, since it stays while others are looked at.)
  const opener = useRef<HTMLElement>(null);
  useEffect(() => { if (wide && !sheet) { opener.current?.focus({ preventScroll: true }); opener.current = null; } }, [wide, sheet]);
  const look = (kind: PickKind, value: number | string) => (e: React.MouseEvent<HTMLElement>) => { opener.current = e.currentTarget; setSheet({ kind, value }); };
  const isOpen = (kind: PickKind, value: number | string) => (sheet?.kind === kind && sheet.value === value) || undefined;
  const large = useMedia("(min-width: 1400px)"), huge = useMedia("(min-width: 1800px)");

  const last = d.picks.at(-1);
  const describe = (kind: PickKind, value: number | string) => kind === "slice" ? `Slice ${Number(value) + 1}` : kind === "faction" ? fname(String(value)) : `${POSITIONS[Number(value)]} position`;

  async function pick(kind: PickKind, value: number | string) {
    if (acting === undefined) return;
    const ok = await api.act({ action: "pick", seen: d.picks.length, player: acting, kind, value, ...(me !== undefined ? { by: me } : {}) },
      `${nameOf(acting)} took ${describe(kind, value)}${me !== undefined && me !== acting ? " (you picked for them)" : ""}`);
    if (ok) setSheet(undefined);
  }
  async function openGame(gameId: string) {
    const faction = me !== undefined ? holdings(d.picks, me).faction : undefined;
    if (faction) try { localStorage.setItem(`play-seat-${gameId}`, faction); } catch {}
    router.push(`/play/${gameId}`);
  }
  async function create() {
    const r = await api.act({ action: "start" });
    if (r?.discordSaved === false) setDiscordLost(true);
  }
  // Slices entered by hand stay; the factions are drawn again (from the host's choice, if any).
  async function reroll() {
    const seed = newSeed();
    let slices = d.slices;
    if (!d.customSlices) {
      const g = makeSlices(base, d.expansions, n, d.slices.length, d.limits, seed);
      if ("error" in g) { api.say(g.error, true); return; }
      slices = g.slices;
    }
    const factions = drawFactions(draftableFactions(base.factions, d.expansions), d.factionPool ?? [], d.factions.length, seed);
    await api.act({ action: "reroll", seen: 0, slices, factions, order: d.order, seed }, d.customSlices ? "New factions" : "New slices and factions");
  }
  // Nothing to draw again when the slices are by hand and the factions are exactly the host's choice.
  const canReroll = !(d.customSlices && d.factionPool?.length === d.factions.length);

  const undo = () => last && api.act({ action: "undo", seen: d.picks.length }, `Undid: ${nameOf(last.player)} took ${describe(last.kind, last.value)}`);

  const mine = me !== undefined ? holdings(d.picks, me) : undefined;
  const need = acting !== undefined ? (["slice", "faction", "position"] as PickKind[]).filter((k) => holdings(d.picks, acting)[k] === undefined) : [];

  // The end of the draft: the same card on every screen.
  const finished = d.gameId ? (
    <section className={cx(kit.card, styles.hero)} aria-label="Game ready">
      <p className={kit.eyebrow}><span>Draft done</span></p>
      <h2 className={kit.title}>The game is ready</h2>
      <p className={kit.sub}>Game code <b className={kit.num}>{d.gameId}</b></p>
      {discordLost ? <p className={kit.banner} role="alert">The game was made, but its Discord settings didn&apos;t save. Change them in the game&apos;s settings.</p> : null}
      <p className={kit.sub}>Open the game: everyone does setup there (starting technologies and the like) on their own phone, then plays from it.</p>
      <Button kind="primary" size="tall" block onClick={() => openGame(d.gameId!)}>Open the game{mine?.faction ? ` as ${fname(mine.faction)}` : ""}</Button>
      <Rows><RowLink href={`/game/${d.gameId}/main`} external title="Open the table screen" detail="Optional: upstream's shared screen" /></Rows>
    </section>
  ) : done ? (
    <section className={cx(kit.card, styles.hero)} aria-label="Everyone has picked">
      <p className={kit.eyebrow}><span>Draft done</span></p>
      <h2 className={kit.title}>Everyone has picked</h2>
      <p className={kit.sub}>Creating the game builds the map from the slices and seats everyone by position, speaker first.</p>
      <Button kind="primary" size="tall" block disabled={api.pending} onClick={create}>{d.creating ? "Creating the game…" : "Create the game"}</Button>
    </section>
  ) : null;

  const whoSheet = sheet?.kind === "me" ? (
    <KitSheet title={`Who's holding this ${wide ? "screen" : "phone"}?`} close={() => setSheet(undefined)}>
      <Choices list label={`Who's holding this ${wide ? "screen" : "phone"}?`} hideLabel value={me === undefined ? "watching" : String(me)}
        onChange={(v) => { setMe(v === "watching" ? undefined : Number(v)); setSheet(undefined); }}
        options={[...d.players.map((_, p) => ({ value: String(p), label: nameOf(p) })), { value: "watching", label: "Nobody: just watching" }]} />
    </KitSheet>
  ) : null;
  const pickSheet = sheet && sheet.kind !== "me" ? (
    <PickSheet d={d} sheet={sheet} w={w} acting={acting} owner={took(sheet.kind, sheet.value)} nameOf={nameOf} fname={fname} pending={api.pending}
      close={() => setSheet(undefined)} pick={() => pick(sheet.kind, sheet.value)} art={!wide ? 40 : huge ? 56 : 36} docked={wide} />
  ) : null;
  const toast = api.toast ? (
    <div className={cx(kit.toast, api.toast.error && kit.toastError)} role="status"><span>{api.toast.text}</span></div>
  ) : null;

  // A desktop (kit's WIDE): the strip of who's up, always there; what there is to pick; and a rail with the details.
  if (wide) {
    const short = (p: { kind: PickKind; value: number | string }) => (p.kind === "position" ? POSITIONS[Number(p.value)]! : describe(p.kind, p.value));
    const helpingOut = acting !== undefined && acting !== me;
    const ended = done && view === "map";
    const owner = (p: Optional<number>) => (p !== undefined ? <Tag tone="done">{nameOf(p)}</Tag> : null);
    return (
      <div className={cx(kit.root, styles.root, draftStyles.desk, draftStyles.live)} {...rootAttrs(prefs)}>
      <FactionPopouts expansions={d.expansions as Expansion[]}>
        <header className={styles.top}>
          <div className={styles.phase}><span className={styles.phaseName}>Milty draft</span><span className={styles.round}>Code <b className={kit.num}>{d.id}</b></span></div>
          <div className={styles.turn} />
          <button className={styles.seatBtn} onClick={(e) => { opener.current = e.currentTarget; setSheet({ kind: "me" }); }} aria-label="Change who you are">
            <span><small>You</small><b>{me !== undefined ? nameOf(me) : "Watching"}</b></span>
          </button>
        </header>
        <DraftStrip names={d.order.map(nameOf)} you={me !== undefined ? d.order.indexOf(me) : undefined} rows={snakeRows(d.order, d.picks, short)} />

        <main className={cx(draftStyles.wide, draftStyles.run)}>
          <div className={draftStyles.stage}>
            {ended ? null : <div className={draftStyles.stageHead}>
              <div className={kit.line}>
                <h1 className={draftStyles.heading}>
                  {done ? "What everyone took" : acting === undefined ? `${nameOf(up)} is picking` : `${acting === me ? "Your" : `${nameOf(acting)}'s`} pick: a ${oneOf(need)}`}
                </h1>
                {helpingOut ? <Button kind="quiet" onClick={() => setHelping(undefined)}>Stop</Button>
                  : !done && acting === undefined ? <Button forOther size="small" onClick={() => setHelping(up)}>Pick for {nameOf(up)}</Button> : null}
              </div>
              <Choices label="Show" hideLabel value={view} onChange={setView} options={VIEWS} />
            </div>}
            {view === "slice" ? (
              <>
                <div className={draftStyles.cards} role="group" aria-label="Slices">
                  {d.slices.map((tiles, i) => {
                    const by = took("slice", i), st = sliceStats(tiles.map(base.info));
                    const home = by !== undefined ? holdings(d.picks, by).faction : undefined;
                    return (
                      <button key={i} className={cx(styles.slice, draftStyles.big)} data-taken={by !== undefined || undefined} data-open={isOpen("slice", i)} onClick={look("slice", i)} aria-label={`Slice ${i + 1}`} aria-haspopup="dialog"
                        aria-description={`${st.optimal.resources} resources, ${st.optimal.influence} influence. ${badges(st, true)}.${by !== undefined ? ` ${nameOf(by)} has this.` : ""}`}>
                        <span className={draftStyles.bigTop}><b>Slice {i + 1}</b><span className={kit.num}>{st.optimal.resources} / {st.optimal.influence}</span></span>
                        <SliceArt tiles={tiles} canonical={w.canonical} size={huge ? 51 : large ? 37 : 31} home={home ? getFactionSystemNumber({ id: home as FactionId }) : undefined} />
                        {by !== undefined ? owner(by) : <span className={kit.sub}>{badges(st, true)}</span>}
                      </button>
                    );
                  })}
                </div>
                <p className={kit.sub}>Best resources / influence. R, B, G, Y: technology skips. ★ legendary planet.</p>
              </>
            ) : view === "faction" ? (
              <div className={cx(draftStyles.cards, draftStyles.three)} role="group" aria-label="Factions">
                {d.factions.map((f) => (
                  <button key={f} className={cx(styles.slice, draftStyles.big, draftStyles.crest)} data-taken={took("faction", f) !== undefined || undefined} data-open={isOpen("faction", f)} onClick={look("faction", f)} aria-haspopup="dialog">
                    <span className={draftStyles.crestIcon}><FactionIcon factionId={f as FactionId} size="100%" /></span>
                    <b>{base.factions[f]?.name ?? f}</b>
                    {owner(took("faction", f))}
                  </button>
                ))}
              </div>
            ) : view === "position" ? (
              <div className={cx(draftStyles.cards, draftStyles.three)} role="group" aria-label="Positions">
                {Array.from({ length: n }, (_, pos) => (
                  <button key={pos} className={cx(styles.slice, draftStyles.big, draftStyles.crest)} data-taken={took("position", pos) !== undefined || undefined} data-open={isOpen("position", pos)} onClick={look("position", pos)} aria-haspopup="dialog">
                    <b className={draftStyles.place}>{POSITIONS[pos]}</b>
                    <span className={kit.sub}>{pos === 0 ? "Speaker in round 1" : `Seat ${pos + 1}, clockwise from the speaker`}</span>
                    {owner(took("position", pos))}
                  </button>
                ))}
              </div>
            ) : <Board d={d} w={w} className={cx(draftStyles.stageMap, ended && draftStyles.whole)} homes={ended ? (p) => <><b>{nameOf(p)}</b>{fname(holdings(d.picks, p).faction!)}</> : undefined} />}
          </div>

          <aside className={draftStyles.rail} aria-label="Details">
            {pickSheet ? <DockContext.Provider value={true}>{pickSheet}</DockContext.Provider> : (
              <>
                {finished}
                {last && !d.gameId ? (
                  <section className={cx(kit.card, draftStyles.quietCard)} aria-label="Last pick">
                    <p className={kit.eyebrow}><span>Last pick</span></p>
                    <p className={kit.confirm}><b>{nameOf(last.player)}</b> took <b>{short(last)}</b></p>
                    <Button size="small" className={draftStyles.own} disabled={api.pending} onClick={undo}>Undo</Button>
                  </section>
                ) : null}
                {!last && canReroll ? (
                  <section className={cx(kit.card, draftStyles.quietCard)} aria-label="Before the first pick">
                    <p className={kit.eyebrow}><span>Before the first pick</span></p>
                    <Button block disabled={api.pending} onClick={reroll}>{d.customSlices ? "New factions" : "New slices and factions"}</Button>
                  </section>
                ) : null}
                {done ? (
                  <section className={cx(kit.card, draftStyles.quietCard, draftStyles.slim)} aria-label="Map codes"><Codes d={d} w={w} fname={fname} nameOf={nameOf} /></section>
                ) : null}
                {ended ? <Button kind="quiet" className={draftStyles.own} onClick={() => setView("slice")}>See the slices and factions</Button> : null}
                {view !== "map" && !done ? (
                  <section className={cx(kit.card, draftStyles.quietCard)} aria-label="Map so far">
                    <p className={kit.eyebrow}><span>Map so far</span></p>
                    <Board d={d} w={w} className={draftStyles.soFar} />
                    <p className={kit.sub}>Slices go on once a player has a slice and a position.</p>
                  </section>
                ) : null}
              </>
            )}
          </aside>
        </main>
        {toast}
        {whoSheet}
      </FactionPopouts>
      </div>
    );
  }

  return (
    <div className={cx(kit.root, styles.root)} {...rootAttrs(prefs)}>
    <FactionPopouts expansions={d.expansions as Expansion[]}>
      <header className={styles.top}>
        <div className={styles.phase}>
          <span className={styles.phaseName}>Milty draft</span>
          <span className={styles.round}>{done ? "All picked" : `Pick ${d.picks.length + 1} of ${n * 3}`}</span>
        </div>
        <div className={styles.turn}>{!done ? <Tag tone="now">Up: {nameOf(up)}</Tag> : null}</div>
        <button className={styles.seatBtn} onClick={() => setSheet({ kind: "me" })} aria-label="Change who you are">
          <span><small>You</small><b>{me !== undefined ? nameOf(me) : "Watching"}</b></span>
        </button>
      </header>

      <main className={cx(styles.main, styles.split)}>
        <div className={styles.col}>
          {finished ? finished : acting !== undefined ? (
            <section className={cx(kit.card, styles.hero)} aria-label="Your pick">
              {acting !== me ? <div className={kit.banner}><span className={kit.grow}>You're picking for <b>{nameOf(acting)}</b>.</span><Button size="small" onClick={() => setHelping(undefined)}>Stop</Button></div> : null}
              <p className={kit.eyebrow}><span>{acting === me ? "Your pick" : `${nameOf(acting)}'s pick`}</span></p>
              <h2 className={kit.title}>Take a {oneOf(need)}</h2>
              <Choices label="What to pick" hideLabel value={view} onChange={setView}
                options={need.map((k) => ({ value: k as View, label: k === "slice" ? "Slices" : k === "faction" ? "Factions" : "Positions" }))} />
            </section>
          ) : (
            <section className={kit.card} aria-label="Up now">
              <p className={kit.eyebrow}><span>Picking now</span></p>
              <h2 className={kit.title}>{nameOf(up)}</h2>
              <p className={kit.sub}>Then {nameOf(pickerAt(d.order, d.picks.length + 1))}.</p>
              <Button forOther block onClick={() => setHelping(up)}>Pick for {nameOf(up)}</Button>
            </section>
          )}

          <Choices label="Show" hideLabel value={view} onChange={setView} options={VIEWS} />
          {view === "slice" ? (
            <section className={kit.card} aria-label="Slices">
              <p className={kit.eyebrow}><span>Slices</span><span>Optimal res / inf</span></p>
              <div className={styles.slices}>
                {d.slices.map((tiles, i) => {
                  const owner = took("slice", i);
                  const st = sliceStats(tiles.map(base.info));
                  const homeFaction = owner !== undefined ? holdings(d.picks, owner).faction : undefined;
                  return (
                    <button key={i} className={styles.slice} data-taken={owner !== undefined || undefined} onClick={() => setSheet({ kind: "slice", value: i })} aria-label={`Slice ${i + 1}`} aria-haspopup="dialog">
                      <b>Slice {i + 1} <span aria-hidden="true" style={{ color: "var(--muted)" }}>›</span></b>
                      <SliceArt tiles={tiles} canonical={w.canonical} size={22} home={homeFaction ? getFactionSystemNumber({ id: homeFaction as FactionId }) : undefined} />
                      <span className={kit.num}>{st.optimal.resources} / {st.optimal.influence}</span>
                      <span className={kit.sub} style={{ fontSize: "calc(var(--fs) * 0.78)" }}>{badges(st)}</span>
                      {owner !== undefined ? <Tag>{nameOf(owner)}</Tag> : null}
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}
          {view === "faction" ? (
            <section className={kit.card} aria-label="Factions">
              <p className={kit.eyebrow}><span>Factions</span><span>{d.factions.length}</span></p>
              <Rows flush>
                {d.factions.map((f) => {
                  const owner = took("faction", f);
                  return (
                    <RowLink key={f} disabled={owner !== undefined && acting !== undefined} onClick={() => setSheet({ kind: "faction", value: f })}
                      lead={<FactionIcon factionId={f as FactionId} size={26} />} title={base.factions[f]?.name ?? f} end={owner !== undefined ? nameOf(owner) : undefined} />
                  );
                })}
              </Rows>
            </section>
          ) : null}
          {view === "position" ? (
            <section className={kit.card} aria-label="Positions">
              <p className={kit.eyebrow}><span>Positions</span><span>Speaker, then clockwise</span></p>
              <Rows flush>
                {Array.from({ length: n }, (_, pos) => {
                  const owner = took("position", pos);
                  return (
                    <RowLink key={pos} disabled={owner !== undefined && acting !== undefined} onClick={() => setSheet({ kind: "position", value: pos })}
                      title={POSITIONS[pos]} detail={pos === 0 ? "Speaker in round 1" : `Seat ${pos + 1}, clockwise from the speaker`}
                      end={owner !== undefined ? nameOf(owner) : undefined} />
                  );
                })}
              </Rows>
            </section>
          ) : null}
          {view === "map" ? <MapPreview d={d} w={w} fname={fname} nameOf={nameOf} /> : null}
        </div>

        <div className={styles.col}>
          <section className={kit.card} aria-label="Picks">
            <p className={kit.eyebrow}><span>Draft order</span><span>Snake</span></p>
            <ul className={styles.list}>
              {d.order.map((p, k) => {
                const h = holdings(d.picks, p);
                return (
                  <li key={p}>
                    <span className={cx(kit.num, kit.sub)}>{k + 1}</span>
                    <span className={kit.grow}><b>{nameOf(p)}</b>{p === me ? <span className={kit.sub}> (you)</span> : null}<br />
                      <span className={kit.sub}>{[h.slice !== undefined ? `Slice ${h.slice + 1}` : null, h.faction ? fname(h.faction) : null, h.position !== undefined ? POSITIONS[h.position] : null].filter(Boolean).join(" · ") || "Nothing yet"}</span>
                    </span>
                    {p === up ? <Tag tone="now">Picking</Tag> : null}
                  </li>
                );
              })}
            </ul>
            {last && !d.gameId ? (
              // Not off while `creating`: the server refuses then, and it alone knows when that has run out.
              <Button block disabled={api.pending} onClick={undo}>
                Undo: {nameOf(last.player)} took {describe(last.kind, last.value)}
              </Button>
            ) : null}
            {!d.picks.length && canReroll ? <Button block disabled={api.pending} onClick={reroll} detail="Only before the first pick">{d.customSlices ? "New factions" : "New slices and factions"}</Button> : null}
            <p className={kit.sub}>Draft code <b className={kit.num}>{d.id}</b>. Others join at /draft with this code.</p>
          </section>
        </div>
      </main>

      {toast}
      {whoSheet ?? pickSheet}
    </FactionPopouts>
    </div>
  );
}

// "slice, a faction or a position"
const oneOf = (kinds: PickKind[]) => kinds.join(", a ").replace(/, a ([^,]*)$/, " or a $1");

function badges(st: ReturnType<typeof sliceStats>, spell = false) {
  return [
    st.skips.map((s) => SKIP[s] ?? s).join("") + (spell && st.skips.length ? ` skip${st.skips.length > 1 ? "s" : ""}` : ""),
    st.legendary ? "★".repeat(st.legendary) : "",
    st.wormholes.map((x) => WORMHOLE[x] ?? x).join(""),
    st.anomalies ? `${st.anomalies} anomal${st.anomalies > 1 ? "ies" : "y"}` : "",
  ].filter(Boolean).join(" · ") || "No skips or wormholes";
}

function PickSheet({ d, sheet, w, acting, owner, nameOf, fname, pending, close, pick, art, docked }: {
  d: Draft; sheet: { kind: PickKind; value: number | string }; w: Layout; acting: Optional<number>; owner: Optional<number>;
  nameOf: (p: Optional<number>) => string; fname: (f: string) => string; pending: boolean; close: () => void; pick: () => void;
  art: number; docked: boolean; // docked: in a desktop's rail, with the button always in view at its bottom
}) {
  const base = useBase();
  const { kind, value } = sheet;
  const can = acting !== undefined && owner === undefined && holdings(d.picks, acting)[kind] === undefined;
  const title = kind === "slice" ? `Slice ${Number(value) + 1}` : kind === "faction" ? base.factions[String(value)]?.name ?? String(value) : `${POSITIONS[Number(value)]} position`;
  const sentence = acting === undefined ? "" : kind === "slice" ? `${nameOf(acting)} takes Slice ${Number(value) + 1}?` : kind === "faction" ? `${nameOf(acting)} plays ${fname(String(value))}?` : Number(value) === 0 ? `${nameOf(acting)} takes the speaker position?` : `${nameOf(acting)} sits ${POSITIONS[Number(value)]}, clockwise from the speaker?`;
  const tiles = kind === "slice" ? d.slices[Number(value)]! : [];
  const ask = owner !== undefined ? <p className={kit.sub}>{nameOf(owner)} has this.</p>
    : can ? (
      <>
        <p className={kit.confirm}>{sentence}</p>
        <Button kind="primary" size="tall" block disabled={pending} onClick={pick}>Take it</Button>
      </>
    ) : acting !== undefined ? <p className={kit.sub}>{nameOf(acting)} already has a {kind}.</p> : null;
  return (
    <KitSheet title={title} close={close} dock={docked}>
      {kind === "slice" ? (
        <>
          <SliceArt tiles={tiles} canonical={w.canonical} size={art} />
          <ul className={styles.list}>
            {tiles.map((t) => <TileRow key={t} info={base.info(t)} planets={(base.systems[t]?.planets ?? []).map((pid) => base.planets[pid]).filter((p): p is NonNullable<typeof p> => !!p)} />)}
          </ul>
          <p className={kit.sub}>Optimal {sliceStats(tiles.map(base.info)).optimal.resources} resources, {sliceStats(tiles.map(base.info)).optimal.influence} influence. Total {sliceStats(tiles.map(base.info)).total.resources} / {sliceStats(tiles.map(base.info)).total.influence}.</p>
        </>
      ) : kind === "faction" ? (
        <div className={kit.line}><FactionIcon factionId={String(value) as FactionId} size={40} /><Cite thing={{ kind: "faction", id: String(value) }}>{base.factions[String(value)]?.name ?? String(value)}</Cite><span className={kit.sub}>{base.factions[String(value)]?.expansion === "BASE" ? "Base game" : base.factions[String(value)]?.expansion}</span></div>
      ) : null}
      {docked ? <div className={draftStyles.takeBar}>{ask}</div> : ask}
    </KitSheet>
  );
}

function TileRow({ info, planets }: { info: TileInfo; planets: { name: string; resources: number; influence: number; attributes?: string[] }[] }) {
  return (
    <li>
      <span className={kit.grow}>
        <b>{planets.map((p) => p.name).join(", ") || (info.wormholes.length ? `${info.wormholes.map((x) => x.toLowerCase()).join(" and ")} wormhole` : "No planets")}</b>
        <br /><span className={kit.sub}>{[info.red ? (info.anomaly ? "Red, anomaly" : "Red") : "Blue", info.wormholes.length && planets.length ? `${info.wormholes.map((x) => x.toLowerCase()).join(", ")} wormhole` : "", info.skips.length ? `${info.skips.join(", ")} skip` : "", info.legendary ? "legendary" : "", `tile ${info.id}`].filter(Boolean).join(" · ")}</span>
      </span>
      <span className={kit.num}>{planets.length ? `${info.total.resources}/${info.total.influence}` : ""}</span>
    </li>
  );
}

// The map as the picks stand: who sits where, their factions, and the map string with and without the homes.
function mapSoFar(d: Draft, w: Layout) {
  const n = d.players.length;
  const seated = Array.from({ length: n }, (_, pos) => d.players.findIndex((_, p) => holdings(d.picks, p).position === pos));
  const withSlices = buildMapString(w.template, w, seated.map((p) => (p >= 0 && holdings(d.picks, p).slice !== undefined ? d.slices[holdings(d.picks, p).slice!] : undefined)));
  // Homes drawn from the drafted factions; a seat nobody holds yet stays empty.
  const factionAt = seated.map((p) => (p >= 0 ? holdings(d.picks, p).faction : undefined));
  const mapString = withSlices.split(" ").map((t) => { const m = t.match(/^P(\d)$/); if (!m) return t; const f = factionAt[Number(m[1]) - 1]; return f ? getFactionSystemNumber({ id: f as FactionId }) : "0"; }).join(" ");
  return { seated, withSlices, factionAt, mapString };
}

// `homes` puts a label on each home system. The map is centred in its square and its tiles are placed in
// percent of it, so the labels use the same sums as GameMap (tilePercentage, HEX_RATIO).
function Board({ d, w, className, homes }: { d: Draft; w: Layout; className?: string; homes?: (player: number) => React.ReactNode }) {
  const { seated, factionAt, mapString } = mapSoFar(d, w);
  const places = spiral(mapString.split(" ").length);
  const tile = 98 / (2 * Math.max(...places.map((c) => distance(c, [0, 0, 0]))) + 1);
  return (
    <div className={cx(styles.board, className)}><div className={styles.boardInner} style={{ cursor: "default" }}>
      <GameMap mapString={mapString} mapStyle={w.style} factions={factionAt.map((f) => (f ? { id: f as FactionId } : {}))} expansions={d.expansions as Expansion[]} hideLegend hideFracture />
      {homes ? (
        <ul className={draftStyles.homes} aria-label="Homes">
          {seated.map((p, pos) => { const at = toPixel(places[w.homes[pos]!]!, tile * (2 / Math.sqrt(3)) / 2); return p >= 0 ? <li key={pos} style={{ left: `${50 + at.x}%`, top: `${50 + at.y}%` }}>{homes(p)}</li> : null; })}
        </ul>
      ) : null}
    </div></div>
  );
}

// For a finished draft: the tiles to pull and the TTS string.
function Codes({ d, w, fname, nameOf }: { d: Draft; w: Layout; fname: (f: string) => string; nameOf: (p: Optional<number>) => string }) {
  const { seated, withSlices, factionAt } = mapSoFar(d, w);
  return <MapCodes mapString={withSlices} expansions={d.expansions} homes={seated.map((p, pos) => ({ number: getFactionSystemNumber({ id: factionAt[pos] as FactionId }), keleres: factionAt[pos] === "Council Keleres", who: `${fname(factionAt[pos]!)} (${nameOf(p)})` }))} />;
}

function MapPreview({ d, w, fname, nameOf }: { d: Draft; w: Layout; fname: (f: string) => string; nameOf: (p: Optional<number>) => string }) {
  const n = d.players.length;
  const { seated } = mapSoFar(d, w);
  return (
    <section className={kit.card} aria-label="Map">
      <p className={kit.eyebrow}><span>Map so far</span><span>Speaker at the top{n === 4 ? " right" : ""}</span></p>
      <Board d={d} w={w} />
      {d.picks.length === n * 3 ? <Codes d={d} w={w} fname={fname} nameOf={nameOf} /> : null}
      <ul className={styles.list}>
        {seated.map((p, pos) => (
          <li key={pos}><b className={kit.grow}>{POSITIONS[pos]}</b><span className={kit.sub}>{p >= 0 ? [nameOf(p), holdings(d.picks, p).faction ? fname(holdings(d.picks, p).faction!) : null, holdings(d.picks, p).slice !== undefined ? `Slice ${holdings(d.picks, p).slice! + 1}` : null].filter(Boolean).join(" · ") : "Open"}</span></li>
        ))}
      </ul>
    </section>
  );
}
