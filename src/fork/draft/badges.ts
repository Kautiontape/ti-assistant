// What a slice has besides its planets, in a few letters: "YR · ★ · α · 1 anomaly" (with `spell`, "YR skips").
import type { sliceStats } from "./milty";

const WORMHOLE: Record<string, string> = { ALPHA: "α", BETA: "β", GAMMA: "γ", DELTA: "δ", EPSILON: "ε" };
const SKIP: Record<string, string> = { red: "R", blue: "B", green: "G", yellow: "Y" };

export function badges(st: ReturnType<typeof sliceStats>, spell = false) {
  return [
    st.skips.map((s) => SKIP[s] ?? s).join("") + (spell && st.skips.length ? ` skip${st.skips.length > 1 ? "s" : ""}` : ""),
    st.legendary ? "★".repeat(st.legendary) : "",
    st.wormholes.map((x) => WORMHOLE[x] ?? x).join(""),
    st.anomalies ? `${st.anomalies} anomal${st.anomalies > 1 ? "ies" : "y"}` : "",
  ].filter(Boolean).join(" · ") || "No skips or wormholes";
}
