// The very same save sent again. A phone gives up on a save after 20 s and says "Not saved"; the player taps
// again and that one is saved; then the first, which was only slow, reaches the server too: one tap, counted twice.
// So a tap keeps its id when it is tapped again (useWrite.ts), each of its saves carries its number in the tap
// (`step`), and the guard (guard.ts) answers a save whose id and step are already in the log with these words
// and changes nothing. The phone shows that answer as saved, because it is. Pages loaded before this send no
// `step`, and upstream's pages no actor at all: nothing of theirs is ever taken for a repeat.
export const SAVED_ALREADY = "saved already";

type Tapped = { id?: string; step?: number; seat?: string; as?: string; choice?: string }; // `choice`: the one-choice step this save was made for (steps.ts)
export const tapOf = (data: unknown): Tapped | undefined => {
  const d = data as { actor?: Tapped; event?: { actor?: Tapped } } | undefined;
  return d?.actor ?? d?.event?.actor;
};

// Whether one of these log entries is the same save: same tap, same step.
export function isRepeat(data: unknown, entries: { data: unknown }[]): boolean {
  const tap = tapOf(data);
  if (!tap?.id || typeof tap.step !== "number") return false;
  return entries.some((e) => { const was = tapOf(e.data); return was?.id === tap.id && was?.step === tap.step; });
}
