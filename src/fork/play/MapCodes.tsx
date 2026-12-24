"use client";
// A closed row under a finished map: the tiles to pull from the box, smallest
// number first, and the string Tabletop Simulator's TI4 mod builds the map
// from (tileList.ts). Used by the Map tab and both drafts.
import { useRef, useState } from "react";
import { Button, kit, More } from "../ui/kit";
import { tilesToPull, ttsString, type Home, type Tile } from "./tileList";

// Styled here rather than in a module of its own: how Next groups the stylesheets depends on how many there are and
// their sizes, and one more changed which of the kit's and play.module.scss's rules win on /play.
const LIST: React.CSSProperties = { listStyle: "none", margin: 0, padding: 0, display: "flex", flexWrap: "wrap", gap: "6px 14px" };
const TILE: React.CSSProperties = { display: "inline-flex", alignItems: "baseline", gap: 5, minWidth: "2.4ch" };
// Whole and selectable, for copying by hand; it wraps between tiles.
const STRING = {
  width: "100%", minWidth: 0, boxSizing: "border-box", resize: "none", fieldSizing: "content", padding: "10px 12px", border: "1px solid var(--line)", borderRadius: 10,
  background: "var(--bg)", color: "var(--ink)", fontSize: 16, lineHeight: 1.5, overflow: "auto",
} as React.CSSProperties;

function Tiles({ tiles }: { tiles: Tile[] }) {
  return (
    <ul style={LIST}>
      {tiles.map((t) => <li key={t.label} style={TILE}><b className={kit.num} style={{ fontSize: "calc(var(--fs) * 1.12)" }}>{t.label}</b>{t.count > 1 ? <span className={kit.sub}>×{t.count}</span> : null}{t.who ? <span className={kit.sub}>{t.who}</span> : null}</li>)}
    </ul>
  );
}

export function MapCodes({ mapString, homes, expansions }: { mapString: string; homes: Home[]; expansions: string[] }) {
  const { tiles, total, copies, beside, unnumbered } = tilesToPull(mapString, homes, expansions);
  const tts = ttsString(mapString);
  const text = useRef<HTMLTextAreaElement>(null);
  const [said, setSaid] = useState({ text: "", of: "" }); // about one string: gone once the map changes
  // Browsers only have a clipboard on https; elsewhere the old command copies what's selected.
  async function copy() {
    let ok = false;
    try { await navigator.clipboard.writeText(tts); ok = true; } catch {
      text.current?.select();
      try { ok = document.execCommand("copy"); } catch { /* the text stays selected */ }
    }
    setSaid({ of: tts, text: ok ? "Copied. Paste it into the mod's TI4 Map Tool, then press Build." : "This browser wouldn't copy it. The text is selected: copy it by hand." });
  }
  return (
    <More title="Tiles to pull and TTS string">
      <div className={kit.section} role="group" aria-label="Tiles to pull">
        <p className={kit.label}>Tiles to pull: {total}</p>
        {[...new Set(tiles.map((t) => t.box))].map((box) => (
          <div key={box} style={{ display: "grid", gap: 4 }}>
            <p className={kit.eyebrow}><span>{box}</span></p>
            <Tiles tiles={tiles.filter((t) => t.box === box)} />
          </div>
        ))}
        {unnumbered.map((x) => <p key={x} className={kit.sub}>{x}</p>)}
        {copies > 1 ? <p className={kit.sub}>A box has one of each number, and a hyperlane&apos;s A and B are its two sides, so this map takes tiles from {copies} boxes.</p> : null}
        {beside.length ? (
          <div style={{ display: "grid", gap: 4 }}>
            <p className={kit.eyebrow}><span>Beside the map</span></p>
            <Tiles tiles={beside.map((t) => (t.label === "82" ? { ...t, who: "wormhole nexus" } : t))} />
          </div>
        ) : null}
      </div>
      <div className={kit.section} role="group" aria-label="Tabletop Simulator string">
        <p className={kit.label}>Tabletop Simulator string</p>
        <textarea ref={text} className={kit.num} style={STRING} readOnly rows={4} value={tts} aria-label="Tabletop Simulator string" onFocus={(e) => e.currentTarget.select()} />
        <Button block onClick={copy}>Copy the TTS string</Button>
        <p className={kit.sub} aria-live="polite">{(said.of === tts && said.text) || "0 is a home system. The mod moves each player's home marker there."}</p>
      </div>
    </More>
  );
}
