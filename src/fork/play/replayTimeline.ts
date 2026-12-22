// The replay of a game: its log, combats, board photos and direct messages in
// one list, oldest first, by round and phase. Type imports only, so node tests
// can load it.
import type { Line } from "../dms/model";
import type { Combat } from "./logic";
import type { Photo } from "./Photos";

type LogEntryLike = { timestampMillis: number; data: { action: string; event?: unknown } };
export type Stretch = { round: number; phase: string }; // round 0 = setup
export type ReplayItem<E> =
  | { kind: "log"; at: number; entry: E }
  | { kind: "combat"; at: number; combat: Combat }
  | { kind: "photo"; at: number; photo: Photo }
  | { kind: "dm"; at: number; line: Line };
export type ReplaySection<E> = { round: number; groups: { phase: string; items: ReplayItem<E>[] }[] };

export const PHASE_HEADINGS: Record<string, string> = {
  SETUP: "Setup", STRATEGY: "Strategy phase", ACTION: "Action phase", STATUS: "Status phase",
  AGENDA: "Agenda phase", EDICT: "Edict phase", END: "Game over",
};
export const roundHeading = (r: number) => r === 0 ? "Setup" : `Round ${r}`;

type AdvanceEvent = { state?: { phase?: string; round?: number }; skipAgenda?: boolean };

// Upstream's round is 1 during setup; the fork calls setup round 0.
const stretch = (phase: string, round: number): Stretch => ({ phase, round: phase === "SETUP" ? 0 : round });

// ADVANCE_PHASE keeps a copy of the state it changed: the phase it ends.
const advanced = (e: LogEntryLike) => {
  const ev = e.data.event as AdvanceEvent | undefined;
  return { phase: ev?.state?.phase ?? "SETUP", round: ev?.state?.round ?? 1, skipAgenda: !!ev?.skipAgenda };
};
const ended = (e: LogEntryLike) => { const a = advanced(e); return stretch(a.phase, a.round); };

// The phase upstream's advancePhase moves to.
function next(e: LogEntryLike): Stretch {
  const { phase, round, skipAgenda } = advanced(e);
  switch (phase) {
    case "SETUP": return stretch("STRATEGY", round);
    case "STRATEGY": return stretch("ACTION", round);
    case "ACTION": return stretch("STATUS", round);
    case "STATUS": return skipAgenda ? stretch("STRATEGY", round + 1) : stretch("AGENDA", round);
    case "AGENDA": case "EDICT": return stretch("STRATEGY", round + 1);
  }
  return stretch(phase, round);
}

export function replayTimeline<E extends LogEntryLike>(input: {
  log: E[]; // as stored: newest first
  combats?: Combat[]; photos?: Photo[]; dms?: Line[];
  keep?: (e: E) => boolean; // shown log lines; boundaries still count when not kept
  now?: { phase: string; round: number; finalPhase?: string }; // the game's state, for the stretch after the last phase change
}): ReplaySection<E>[] {
  const entries = [...input.log].reverse();
  const n = entries.length;
  const isAdvance = (e: E) => e.data.action === "ADVANCE_PHASE";

  // After the last phase change: the game's state, or the phase upstream moves to.
  const lastAdvance = entries.findLast(isAdvance);
  const fallback = lastAdvance ? next(lastAdvance) : stretch("SETUP", 0);
  const now = input.now;
  const tail = now ? stretch(now.phase === "END" ? now.finalPhase ?? fallback.phase : now.phase, now.round) : fallback;

  // base[i]: the stretch of an ordinary entry at i, named by the first ADVANCE_PHASE at or after it.
  const base: Stretch[] = new Array(n + 1);
  base[n] = tail;
  for (let i = n - 1; i >= 0; i--) base[i] = isAdvance(entries[i]!) ? ended(entries[i]!) : base[i + 1]!;

  // own[i]: the entry's stretch; after[i]: the stretch in effect right after it.
  // END_GAME up to CONTINUE_GAME is END, in the round the game ended in.
  const own: Stretch[] = [], after: Stretch[] = [];
  let end: Stretch | undefined;
  entries.forEach((e, i) => {
    const action = e.data.action;
    if (action === "END_GAME") end ??= { phase: "END", round: base[i]!.round };
    if (end) {
      own.push(end);
      if (action === "CONTINUE_GAME") end = undefined;
      after.push(end ?? base[i + 1]!);
    } else {
      own.push(base[i]!);
      after.push(base[i + 1]!);
    }
  });

  // Combats, photos and messages go right after the last entry at or before their time.
  const gapOf = (at: number) => { for (let i = n - 1; i >= 0; i--) if (entries[i]!.timestampMillis <= at) return i; return -1; };
  const extras: ReplayItem<E>[] = [
    ...(input.combats ?? []).map((combat) => ({ kind: "combat" as const, at: combat.start, combat })),
    ...(input.photos ?? []).map((photo) => ({ kind: "photo" as const, at: photo.takenAt, photo })),
    ...(input.dms ?? []).map((line) => ({ kind: "dm" as const, at: line.at, line })),
  ];
  const placed = extras.map((item) => ({ item, gap: gapOf(item.at) })).sort((a, b) => a.gap - b.gap || a.item.at - b.item.at);

  const sections: ReplaySection<E>[] = [];
  const push = (item: ReplayItem<E>, s: Stretch) => {
    let section = sections[sections.length - 1];
    if (section?.round !== s.round) sections.push(section = { round: s.round, groups: [] });
    let group = section.groups[section.groups.length - 1];
    if (group?.phase !== s.phase) section.groups.push(group = { phase: s.phase, items: [] });
    group.items.push(item);
  };
  const shown = (e: E) => e.data.action !== "START_COMBAT" && e.data.action !== "END_COMBAT" && (input.keep?.(e) ?? true);

  let p = 0;
  const flush = (gap: number, s: Stretch) => { while (placed[p]?.gap === gap) push(placed[p++]!.item, s); };
  flush(-1, n ? own[0]! : tail);
  entries.forEach((e, i) => {
    if (shown(e)) push({ kind: "log", at: e.timestampMillis, entry: e }, own[i]!);
    flush(i, after[i]!);
  });
  return sections;
}
