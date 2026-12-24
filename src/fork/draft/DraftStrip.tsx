// The draft board across the top of a desktop draft: a column per player, a
// line per round. It stays under the top bar the whole time, so who's up is
// never out of sight. The Twilight's Fall draft uses the same board.
import { cx, kit } from "../ui/kit";
import styles from "./draft.module.scss";

export interface StripCell { text: string; state?: "up" | "next" | "later" | "waiting" } // later: `text` is the pick's number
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

// One pick's place on the board: what was taken, who's up, who's next, or its number.
export const cell = (i: number, made: number, took: () => string): StripCell =>
  i < made ? { text: took() } : i === made ? { text: "Picking", state: "up" } : i === made + 1 ? { text: "Next", state: "next" } : { text: String(i + 1), state: "later" };

// The snake: in even rounds the board fills right to left (the same rule as pickerAt). `made` picks are in; `says` names one.
export function snakeRows(n: number, rounds: number, made: number, says: (pick: number) => string): StripRow[] {
  return Array.from({ length: rounds }, (_, r) => {
    const back = r % 2 === 1;
    return {
      label: `Round ${r + 1}`, arrow: true, back, now: made < n * rounds && Math.floor(made / n) === r,
      cells: Array.from({ length: n }, (_, k) => {
        const i = r * n + (back ? n - 1 - k : k);
        return cell(i, made, () => says(i));
      }),
    };
  });
}
