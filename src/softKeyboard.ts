/**
 * Whether the touch keyboard should be up, for terminals to follow.
 *
 * Android raises it for anything focused, and a terminal is focused for all
 * sorts of reasons: a tab opening, a long press to select, a tap on output
 * being read. A terminal gives up half its height to it, so it comes only when
 * asked for. Android does not say when it goes, but the page shrinks to make
 * room for it and grows back, so its height tells.
 */

/** The page below this share of its full height has a keyboard under it. */
const SHRUNK = 0.8;

let wanted = false;
let up = false;
/** The most height seen at each width, upright and on its side. */
const full = new Map<number, number>();
const listeners = new Set<() => void>();

function set(next: { wanted: boolean; up: boolean }) {
  if (next.wanted === wanted && next.up === up) return;
  ({ wanted, up } = next);
  listeners.forEach((l) => l());
}

/** The page's size now. A keyboard coming up, whatever for, is one to keep;
    one put away is not to be brought back. */
export function pageResized(width: number, height: number): void {
  const tallest = Math.max(full.get(width) ?? 0, height);
  full.set(width, tallest);
  const now = height < tallest * SHRUNK;
  if (now !== up) set({ wanted: now, up: now });
}

export const keyboardWanted = () => wanted;
export const keyboardUp = () => up;
export const wantKeyboard = () => set({ wanted: true, up });
export const dropKeyboard = () => set({ wanted: false, up });

/** Called when either of the two changes. */
export function onKeyboardChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

pageResized(window.innerWidth, window.innerHeight);
window.addEventListener('resize', () => pageResized(window.innerWidth, window.innerHeight));
