// Labels on a map's home systems, laid over GameMap inside the same square box. GameMap centres the map in the box
// and places its tiles in percent of it, so these use the same sums (its tilePercentage and HEX_RATIO).
import styles from "./draft.module.scss";
import { distance, spiral, toPixel } from "./milty";

// `places` is how many places the map string has; `homes` the place of each seat's home.
export function HomeNames({ places, homes, label }: { places: number; homes: number[]; label: (seat: number) => React.ReactNode }) {
  const cubes = spiral(places);
  const tile = 98 / (2 * Math.max(...cubes.map((c) => distance(c, [0, 0, 0]))) + 1);
  return (
    <ul className={styles.homes} aria-label="Homes">
      {homes.map((at, seat) => { const p = toPixel(cubes[at]!, tile * (2 / Math.sqrt(3)) / 2), text = label(seat); return text ? <li key={seat} style={{ left: `${50 + p.x}%`, top: `${50 + p.y}%` }}>{text}</li> : null; })}
    </ul>
  );
}
