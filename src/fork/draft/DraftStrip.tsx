// The draft board across the top of a desktop draft: a column per player, a
// line per round. It stays under the top bar the whole time, so who's up is
// never out of sight. The Twilight's Fall draft uses the same board.
import { cx, kit } from "../ui/kit";
import styles from "./draft.module.scss";
import type { Pick as DraftPick } from "./milty";

export interface StripCell { text: string; state?: "up" | "next" | "later" } // later: `text` is the pick's number
export interface StripRow { label: string; back?: boolean; arrow?: boolean; now?: boolean; cells: StripCell[] }

export function DraftStrip({ names, you, rows }: { names: string[]; you?: number; rows: StripRow[] }) {
  const mine = (k: number) => (k === you ? "" : undefined);
  return (
    <div className={styles.strip}>
      <table aria-label="Draft order">
        <thead>
          <tr><td />{names.map((name, k) => <th key={k} scope="col" title={name} data-you={mine(k)}>{name}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} data-now={r.now || undefined}>
              <th scope="row">{r.label}{r.arrow ? <> <i aria-hidden="true">{r.back ? "←" : "→"}</i><span className={styles.unseen}>{r.back ? ", right to left" : ", left to right"}</span></> : null}</th>
              {r.cells.map((c, k) => (
                <td key={k} data-you={mine(k)} data-state={c.state} className={cx(c.state === "later" && kit.num)} title={c.state === "later" ? undefined : c.text} aria-current={c.state === "up" ? "step" : undefined}>
                  {c.state === "later" ? <span className={styles.unseen}>Pick </span> : null}{c.text}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// The snake, three picks each: in even rounds the board fills right to left (the same rule as pickerAt).
export function snakeRows(order: number[], picks: DraftPick[], says: (p: DraftPick) => string): StripRow[] {
  const n = order.length, up = picks.length;
  return [0, 1, 2].map((r) => {
    const back = r % 2 === 1;
    return {
      label: `Round ${r + 1}`, arrow: true, back, now: up < n * 3 && Math.floor(up / n) === r,
      cells: order.map((_, k) => {
        const i = r * n + (back ? n - 1 - k : k);
        return i < up ? { text: says(picks[i]!) } : i === up ? { text: "Picking", state: "up" } : i === up + 1 ? { text: "Next", state: "next" } : { text: String(i + 1), state: "later" };
      }),
    };
  });
}
