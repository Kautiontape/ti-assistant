"use client";
// /draft/tf: make a Twilight's Fall draft, or join one by its code. The map is
// generated here from upstream's base data and sent to the API, which deals
// the cards itself. The game's Discord choice goes with it if it was changed
// (kept on the server until the game is made).
import { useRouter } from "next/navigation";
import { useState } from "react";
import draft from "../draft/draft.module.scss";
import { newSeed, tilePool } from "../draft/milty";
import { useBase } from "../draft/useDraft";
import { DiscordChoice, DiscordFields, useDiscordStatus, WEBHOOK } from "../play/DiscordSettings";
import styles from "../play/play.module.scss";
import { Button, Choices, cx, kit, More, rootAttrs, RowLink, Rows, Sheet, Stepper, Switch, useDevicePrefs, useMedia, WIDE } from "../ui/kit";
import { maxPacks, PRESETS, presetOf, type TfRules } from "./draft";
import { generate } from "./generate";
import { boardLayout } from "./board";
import { maxSlices, playerCounts, STYLE_NAMES, type Style } from "./layouts";
import { runThrough } from "./text";
import tf from "./tfdraft.module.scss";

export const TF_TILES = ["POK", "THUNDERS EDGE"];

export default function NewTfDraft() {
  const router = useRouter();
  const { prefs } = useDevicePrefs();
  const wide = useMedia(WIDE);
  const [sheet, setSheet] = useState<"join" | "game" | "rules" | "slices" | "discord">(); // desktop only
  const base = useBase();
  const [style, setStyle] = useState<Style>("nucleus");
  const counts = playerCounts(style);
  const [players, setPlayers] = useState(6);
  const n = counts.includes(players) ? players : counts[0]!;
  const [names, setNames] = useState<string[]>(Array(8).fill(""));
  const [name, setName] = useState("");
  const [rules, setRules] = useState<TfRules>(PRESETS.rulebook);
  const [extra, setExtra] = useState(1);
  const [packs, setPacks] = useState(0);
  const [vp, setVp] = useState(10);
  const [keepOrder, setKeepOrder] = useState(false);
  const [seed, setSeed] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [code, setCode] = useState("");
  const [discordStatus] = useDiscordStatus();
  const [discord, setDiscord] = useState<DiscordChoice>();
  const discordChoice = discord ?? (discordStatus ? { on: discordStatus.on, events: discordStatus.events } : undefined);
  const blocker = discord?.on && (discord.webhook?.trim() ? !WEBHOOK.test(discord.webhook.trim()) : !discordStatus?.serverWebhook) ? "Discord needs a webhook address, or turn its posts off." : "";
  const preset = presetOf(rules);
  const pool = tilePool(base.systems, base.planets, TF_TILES);
  const layout = boardLayout(style, n);
  const mostSlices = Math.max(n, Math.min(n + 3, maxSlices(layout, pool)));
  const slices = Math.min(n + extra, mostSlices);
  const packCount = Math.min(maxPacks(rules.keleres), n + packs);

  async function make() {
    setError("");
    const s = seed.trim() || newSeed();
    const g = generate(pool, layout, slices, s);
    if ("error" in g) { setError(g.error); return; }
    setPending(true);
    try {
      const res = await fetch("/api/fork/tfdraft", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name, players: names.slice(0, n).map((x) => x.trim()), style, rules, slices: g.slices, fixed: g.fixed, packs: packCount, seed: s, keepOrder, victoryPoints: vp,
          // Only a changed choice, as the new-game page saves only a changed one.
          discord: discord ? { on: discord.on, events: discord.events, ...(discord.webhook?.trim() ? { webhook: discord.webhook.trim() } : {}) } : undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.id) { setError(json.error ?? "The draft wasn't saved. Check the connection and try again."); return; }
      router.push(`/draft/tf/${json.id}`);
    } catch {
      setError("Couldn't reach the server, so the draft may not have been made. Check the connection and try again.");
    } finally {
      setPending(false);
    }
  }

  const set = (p: Partial<TfRules>) => setRules({ ...rules, ...p });
  // The form's parts: one long page on a phone, behind the rows that say what's set on a desktop.
  const joinField = (
    <div className={kit.line}>
      <input className={kit.search} placeholder="Draft code" value={code} onChange={(e) => setCode(e.target.value.trim())} aria-label="Draft code" autoCapitalize="off" autoCorrect="off" />
      <Button size="small" disabled={!code} onClick={() => router.push(`/draft/tf/${code}`)}>Join</Button>
    </div>
  );
  const nameField = <input className={kit.search} placeholder="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} aria-label="Draft name" />;
  const mapFields = (
    <>
      <Choices label="Map" value={style} onChange={setStyle} options={(["nucleus", "milty", "eq"] as Style[]).map((v) => ({ value: v, label: STYLE_NAMES[v] }))} />
      <p className={kit.sub}>{style === "nucleus" ? "Slices are the 3 systems in front of each home. The centre of the map is dealt before the draft, and seats are drafted." : style === "eq" ? "Slices of 4 systems. The systems between homes are dealt before the draft." : "Slices of 5 systems; the whole map comes from the slices."}</p>
      <Choices label="Players" value={String(n)} onChange={(v) => setPlayers(Number(v))} options={counts.map((c) => ({ value: String(c), label: String(c) }))} />
      {layout.mapStyle === "warp" || n === 3 ? <p className={kit.sub}>The {n}-player map uses hyperlanes, as on milty.shenanigans.be.</p> : null}
    </>
  );
  const nameFields = (
    <div className={styles.grid2}>
      {Array.from({ length: n }, (_, i) => (
        <input key={i} className={kit.search} placeholder={`Player ${i + 1}`} value={names[i]} aria-label={`Player ${i + 1}`}
          onChange={(e) => setNames(names.map((x, k) => (k === i ? e.target.value : x)))} />
      ))}
    </div>
  );
  const rulesFields = (
    <>
      <Choices label="Setup rules" hideLabel value={preset ?? "custom"} onChange={(v) => v !== "custom" && setRules(PRESETS[v as keyof typeof PRESETS])}
        options={[{ value: "rulebook", label: "Rulebook" }, { value: "tidraft", label: "tidraft" }, ...(preset ? [] : [{ value: "custom", label: "Mixed" }])]} />
      <More title="Change the rules">
        <Choices label="Reference cards" value={rules.cards} onChange={(v) => set({ cards: v })} options={[{ value: "pass", label: "Deal 3, keep and pass" }, { value: "packs", label: "Packs in the snake" }]} />
        <Choices label="Home systems" value={rules.home} onChange={(v) => set({ home: v })} options={[{ value: "open", label: "Open, speaker first" }, { value: "secret", label: "Secret, all at once" }]} />
        <Choices label="Kings" value={rules.kings} onChange={(v) => set({ kings: v })} options={[{ value: "order", label: "After seating, speaker last" }, { value: "snake", label: "Snake pick" }]} />
        <Switch label="Council Keleres in the deck" detail="As a home, it draws a faction no one holds" checked={rules.keleres} onChange={(b) => set({ keleres: b })} />
      </More>
      <ol className={tf.steps}>
        {runThrough(style, rules).map(([t, s]) => <li key={t}><b>{t}</b><span>{s}</span></li>)}
      </ol>
    </>
  );
  const draftFields = (
    <>
      <div className={styles.field} role="group" aria-label="Slices"><span>Slices</span><Stepper value={slices} onChange={(v) => setExtra(v - n)} min={n} max={mostSlices} less="Fewer slices" more="More slices" /></div>
      {rules.cards === "packs" ? <div className={styles.field} role="group" aria-label="Card packs"><span>Card packs</span><Stepper value={packCount} onChange={(v) => setPacks(v - n)} min={n} max={maxPacks(rules.keleres)} less="Fewer packs" more="More packs" /></div> : null}
    </>
  );
  const vpField = <Choices label="Victory points" value={String(vp)} onChange={(v) => setVp(Number(v))} options={[10, 14].map((v) => ({ value: String(v), label: `${v} points` }))} />;
  const orderFields = (
    <>
      <Switch label="Keep the players' order" detail={wide ? "Snake in the order the names are in, not a random one" : "Snake in the order above instead of a random one"} checked={keepOrder} onChange={setKeepOrder} />
      <input className={kit.search} placeholder="Seed (optional)" value={seed} onChange={(e) => setSeed(e.target.value)} aria-label="Seed" />
    </>
  );
  const discordFields = discordStatus && discordChoice ? <DiscordFields value={discordChoice} onChange={setDiscord} serverWebhook={discordStatus.serverWebhook} /> : null;
  const makeButton = (
    <>
      {blocker ? <p className={kit.sub}>{blocker}</p> : null}
      {error ? <p className={kit.banner} role="alert">{error}</p> : null}
      <Button kind="primary" size="tall" block disabled={pending || !!blocker} onClick={make}>Make the draft</Button>
    </>
  );

  if (wide) {
    const say = (...parts: (string | false)[]) => parts.filter(Boolean).join(", ");
    const closeSheet = () => setSheet(undefined);
    return (
      <div className={cx(kit.root, styles.root, draft.desk)} {...rootAttrs(prefs)}>
        <header className={styles.top}>
          <div className={styles.phase}><span className={styles.phaseName}>Twilight&apos;s Fall draft</span><span className={styles.round}>New</span></div>
          <span className={kit.grow} />
          <Button size="small" onClick={() => setSheet("join")}>Join a draft</Button>
        </header>
        <main className={cx(draft.wide, draft.form)}>
          <h1 className={draft.heading}>Who&apos;s playing?</h1>
          <section className={cx(kit.card, draft.roomy)} aria-label="Who's playing?">
            <div className={draft.names}>{mapFields}</div>
            <div className={draft.names}>
              <p className={kit.label}>Names</p>
              {nameFields}
              <p className={kit.sub}>Leave any blank. {keepOrder ? "They draft in this order." : "The draft order is random."}</p>
            </div>
          </section>
          <section className={cx(kit.card, draft.quietCard)} aria-label="This draft">
            <p className={kit.eyebrow}><span>This draft</span></p>
            <Rows flush>
              <RowLink onClick={() => setSheet("game")} title="Game" detail={say(name.trim(), `${vp} points`)} />
              <RowLink onClick={() => setSheet("rules")} title="Rules" detail={preset === "rulebook" ? "Rulebook" : preset === "tidraft" ? "tidraft" : say("Mixed", rules.cards === "pass" ? "cards passed" : "cards in packs", `homes ${rules.home === "open" ? "open" : "in secret"}`, `Kings ${rules.kings === "order" ? "after seating" : "in the snake"}`, !rules.keleres && "no Keleres")} />
              <RowLink onClick={() => setSheet("slices")} title="Slices" detail={say(`${slices} slices`, rules.cards === "packs" && `${packCount} card packs`, keepOrder && "players' order kept", !!seed.trim() && "seed set")} />
              {discordFields ? <RowLink onClick={() => setSheet("discord")} title="Discord" detail={discordChoice?.on ? "Posts to your channel" : "Off"} /> : null}
            </Rows>
            {makeButton}
          </section>
        </main>
        {sheet === "join" ? <Sheet title="Join a draft" close={closeSheet}>{joinField}</Sheet>
          : sheet === "game" ? <Sheet title="Game" close={closeSheet}>{vpField}{nameField}</Sheet>
          : sheet === "rules" ? <Sheet title="Rules" close={closeSheet}>{rulesFields}</Sheet>
          : sheet === "slices" ? <Sheet title="Slices" close={closeSheet}>{draftFields}{orderFields}</Sheet>
          : sheet === "discord" ? <Sheet title="Discord" close={closeSheet}>{discordFields}</Sheet> : null}
      </div>
    );
  }

  return (
    <div className={cx(kit.root, styles.root)} {...rootAttrs(prefs)}>
      <header className={styles.top}>
        <div className={styles.phase}><span className={styles.phaseName}>Twilight&apos;s Fall draft</span><span className={styles.round}>{STYLE_NAMES[style]} · {n} players</span></div>
      </header>
      <main className={styles.main}>
        <section className={kit.card} aria-label="Join a draft">
          <p className={kit.eyebrow}><span>Join a draft</span></p>
          {joinField}
        </section>

        <section className={kit.card} aria-label="New draft">
          <p className={kit.eyebrow}><span>New draft</span></p>
          <p className={kit.sub}>Players draft their map spot, reference cards and Mahact King from their own phones. When everyone has picked, the game is created with the map, seats, home systems and starting units filled in.</p>
          {nameField}

          {mapFields}
          <p className={kit.eyebrow}><span>Players</span><span>{keepOrder ? "Snake in this order" : "Snake order is random"}</span></p>
          {nameFields}

          <p className={kit.eyebrow}><span>Rules</span></p>
          {rulesFields}

          <p className={kit.eyebrow}><span>Draft</span></p>
          {draftFields}
          {vpField}
          <More title="Order and seed">
            {orderFields}
          </More>
          {discordFields ? (
            <div className={kit.section} role="group" aria-label="Discord">
              <p className={kit.eyebrow}><span>Discord</span></p>
              {discordFields}
            </div>
          ) : null}
          {makeButton}
        </section>
      </main>
    </div>
  );
}
