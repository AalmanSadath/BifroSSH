/**
 * Ctrl, Alt and Shift from the extra-key bar, held for the next key.
 *
 * A touch keyboard has no Ctrl or Alt, and its Shift does nothing to the
 * bar's Tab and arrows, so the bar has all three and they latch: tapped, they
 * wait for the next key typed anywhere, on the bar or the keyboard,
 * and apply to it once. TerminalView runs everything typed through
 * `applyLatch` on its way to the session.
 */

export interface Latch {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
}

const NONE: Latch = { ctrl: false, alt: false, shift: false };

let latch = NONE;
const listeners = new Set<() => void>();

function set(next: Latch): void {
  latch = next;
  listeners.forEach((l) => l());
}

export function getLatch(): Latch {
  return latch;
}

export function subscribeLatch(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function toggleLatch(key: keyof Latch): void {
  set({ ...latch, [key]: !latch[key] });
}

/** The control character Ctrl makes of `ch`, or null when it makes none. */
export function ctrlOf(ch: string): string | null {
  if (/^[a-zA-Z]$/.test(ch)) return String.fromCharCode(ch.toUpperCase().charCodeAt(0) & 0x1f);
  const special: Record<string, number> = {
    '@': 0x00, ' ': 0x00, '[': 0x1b, '\\': 0x1c, ']': 0x1d, '^': 0x1e, '_': 0x1f, '?': 0x7f,
  };
  return ch in special ? String.fromCharCode(special[ch]) : null;
}

/** An arrow, Home, End or a paging key with modifiers held, the way xterm
    numbers them, or null for anything else. */
function modifiedKey(data: string, { ctrl, alt, shift }: Latch): string | null {
  if (!data.startsWith('\x1b')) return null;
  const [, letter, number] = /^(?:[[O]([A-DFH])|\[([56])~)$/.exec(data.slice(1)) ?? [];
  const modifiers = 1 + (shift ? 1 : 0) + (alt ? 2 : 0) + (ctrl ? 4 : 0);
  if (letter) return `\x1b[1;${modifiers}${letter}`;
  return number ? `\x1b[${number};${modifiers}~` : null;
}

/**
 * `data` as the latched modifiers make it, releasing them. A key that moves
 * takes them all. Otherwise Ctrl and Shift apply to a single character, and
 * Alt puts Escape in front of whatever was typed, as a terminal's Meta does.
 */
export function applyLatch(data: string): string {
  const held = latch;
  if (!held.ctrl && !held.alt && !held.shift) return data;
  set(NONE);
  const moved = modifiedKey(data, held);
  if (moved) return moved;
  let out = data;
  if (held.shift && data === '\t') out = '\x1b[Z';
  else if ([...data].length === 1) {
    if (held.shift) out = data.toUpperCase();
    if (held.ctrl) out = ctrlOf(out) ?? out;
  }
  return held.alt ? '\x1b' + out : out;
}
