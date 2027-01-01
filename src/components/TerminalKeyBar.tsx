import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getLatch, subscribeLatch, toggleLatch, type Latch } from '../keyLatch';
import { createKeyRepeat } from '../keyRepeat';
import { keyboardUp, onKeyboardChange } from '../softKeyboard';

/** What a key on the bar asks the focused terminal for. */
export type KeyBarKey =
  | 'esc' | 'tab' | 'up' | 'down' | 'left' | 'right'
  | 'home' | 'end' | 'pgup' | 'pgdn' | 'keyboard'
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

/** With an arrow under it for which way the keyboard will go. */
function KeyboardIcon() {
  const up = useSyncExternalStore(onKeyboardChange, keyboardUp);
  return (
    <svg className="keybar-icon" viewBox="0 0 24 24" aria-hidden>
      <rect x="2" y="3" width="20" height="12" rx="2" />
      <path d="M6 7h.01M10 7h.01M14 7h.01M18 7h.01M8 11h8" />
      <path d={up ? 'M9 19l3 3 3-3' : 'M9 22l3-3 3 3'} />
    </svg>
  );
}

interface BarKey {
  /** What it is called, and what it shows when it has no icon. */
  label: string;
  key: KeyBarKey | { latch: keyof Latch };
  icon?: React.ReactNode;
  /** Keeps going while held, as the keys that move do on a keyboard. */
  repeats?: boolean;
}

const arrow = (label: string, key: Direction): BarKey =>
  ({ label, key, icon: <ArrowIcon direction={key} />, repeats: true });

/** Two rows of seven, with the arrows in the T a keyboard has them in. Only
    what a touch keyboard lacks: symbols are on all of them. */
const KEYS: BarKey[] = [
  { label: 'Esc', key: 'esc' },
  { label: 'Tab', key: 'tab' },
  { label: 'Home', key: 'home' },
  arrow('Up', 'up'),
  { label: 'End', key: 'end' },
  { label: 'PgUp', key: 'pgup', repeats: true },
  { label: 'Shift', key: { latch: 'shift' } },

  { label: 'Ctrl', key: { latch: 'ctrl' } },
  { label: 'Alt', key: { latch: 'alt' } },
  arrow('Left', 'left'),
  arrow('Down', 'down'),
  arrow('Right', 'right'),
  { label: 'PgDn', key: 'pgdn', repeats: true },
  { label: 'Keyboard', key: 'keyboard', icon: <KeyboardIcon /> },
];

function press(key: KeyBarKey) {
  window.dispatchEvent(new CustomEvent<KeyBarKey>(KEYBAR_EVENT, { detail: key }));
}

/** A click this soon after a finger lifted is that same touch. */
const SAME_TOUCH_MS = 500;

/**
 * The keys a touch keyboard does not have, in two rows above it.
 *
 * Pointerdown is cancelled, so a press does not take focus from the
 * terminal and fold the keyboard away under the finger. The keys go to the
 * focused terminal as an event, which turns them into what its modes call
 * for.
 *
 * Most act on click. The ones that repeat act on the press itself, since a
 * long press never becomes a click; the click a short one does become is
 * dropped, while one that came from no touch (TalkBack) still counts.
 */
export default function TerminalKeyBar() {
  const latch = useSyncExternalStore(subscribeLatch, getLatch);
  const [repeat] = useState(createKeyRepeat);
  const liftedAt = useRef(-Infinity);

  // Whatever hides the page can take the finger's release with it, and the
  // key would go on by itself in a shell nobody is looking at.
  useEffect(() => {
    const stop = () => repeat.stop();
    window.addEventListener('blur', stop);
    document.addEventListener('visibilitychange', stop);
    return () => {
      stop();
      window.removeEventListener('blur', stop);
      document.removeEventListener('visibilitychange', stop);
    };
  }, [repeat]);

  const release = () => {
    repeat.stop();
    liftedAt.current = performance.now();
  };

  return (
    <div className="keybar" onContextMenu={(e) => e.preventDefault()}>
      {KEYS.map(({ label, key, icon, repeats }) => {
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
            onPointerDown={(e) => {
              e.preventDefault();
              if (repeats) repeat.start(() => press(key));
            }}
            onPointerUp={repeats ? release : undefined}
            onPointerCancel={repeats ? release : undefined}
            onLostPointerCapture={repeats ? release : undefined}
            onClick={() => {
              if (repeats && performance.now() - liftedAt.current < SAME_TOUCH_MS) return;
              press(key);
            }}
          >
            {icon ?? label}
          </button>
        );
      })}
    </div>
  );
}
