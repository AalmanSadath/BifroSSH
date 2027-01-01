import { useSyncExternalStore } from 'react';
import { getLatch, subscribeLatch, toggleLatch, type Latch } from '../keyLatch';

/** What a key on the bar asks the focused terminal for. */
export type KeyBarKey =
  | 'esc' | 'tab' | 'up' | 'down' | 'left' | 'right'
  | 'home' | 'end' | 'pgup' | 'pgdn' | 'paste'
  /** Text from elsewhere (an Android share), pasted as the clipboard is. */
  | { paste: string };

export const KEYBAR_EVENT = 'bifrossh-keybar';

type Direction = 'up' | 'down' | 'left' | 'right';

/** Drawn rather than typed: the arrow characters come out of whichever font
    has them, each at its own size and weight. */
function ArrowIcon({ direction }: { direction: Direction }) {
  const turn = { up: 0, right: 90, down: 180, left: 270 }[direction];
  return (
    <svg className="keybar-icon" viewBox="0 0 24 24" aria-hidden style={{ transform: `rotate(${turn}deg)` }}>
      <path d="M12 19V5M5 12l7-7 7 7" />
    </svg>
  );
}

function PasteIcon() {
  return (
    <svg className="keybar-icon" viewBox="0 0 24 24" aria-hidden>
      <path d="M9 4H6a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1h-3" />
      <rect x="9" y="2" width="6" height="4" rx="1" />
    </svg>
  );
}

interface BarKey {
  /** What it is called, and what it shows when it has no icon. */
  label: string;
  key: KeyBarKey | { latch: keyof Latch };
  icon?: React.ReactNode;
}

const arrow = (label: string, key: Direction): BarKey =>
  ({ label, key, icon: <ArrowIcon direction={key} /> });

/** Two rows of seven, with the arrows in the T a keyboard has them in. Only
    what a touch keyboard lacks: symbols are on all of them. */
const KEYS: BarKey[] = [
  { label: 'Esc', key: 'esc' },
  { label: 'Tab', key: 'tab' },
  { label: 'Home', key: 'home' },
  arrow('Up', 'up'),
  { label: 'End', key: 'end' },
  { label: 'PgUp', key: 'pgup' },
  { label: 'Shift', key: { latch: 'shift' } },

  { label: 'Ctrl', key: { latch: 'ctrl' } },
  { label: 'Alt', key: { latch: 'alt' } },
  arrow('Left', 'left'),
  arrow('Down', 'down'),
  arrow('Right', 'right'),
  { label: 'PgDn', key: 'pgdn' },
  { label: 'Paste', key: 'paste', icon: <PasteIcon /> },
];

function press(key: KeyBarKey) {
  window.dispatchEvent(new CustomEvent<KeyBarKey>(KEYBAR_EVENT, { detail: key }));
}

/**
 * The keys a touch keyboard does not have, in two rows above it.
 *
 * Pointerdown is cancelled, so a press does not take focus from the
 * terminal and fold the keyboard away under the finger. The keys go to the
 * focused terminal as an event, which turns them into what its modes call
 * for.
 */
export default function TerminalKeyBar() {
  const latch = useSyncExternalStore(subscribeLatch, getLatch);

  return (
    <div className="keybar" onContextMenu={(e) => e.preventDefault()}>
      {KEYS.map(({ label, key, icon }) => {
        if (typeof key === 'object' && 'latch' in key) {
          const on = latch[key.latch];
          return (
            <button
              key={label}
              className={`keybar-key${on ? ' keybar-latched' : ''}`}
              aria-pressed={on}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => toggleLatch(key.latch)}
            >
              {label}
            </button>
          );
        }
        return (
          <button
            key={label}
            className="keybar-key"
            aria-label={icon ? label : undefined}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => press(key)}
          >
            {icon ?? label}
          </button>
        );
      })}
    </div>
  );
}
