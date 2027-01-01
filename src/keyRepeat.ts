/**
 * A held key on the extra-key bar repeating, as a held key on a keyboard does.
 *
 * Fires once at the press, waits, then repeats, faster once it has been held
 * a while so a long command line can be crossed.
 */

export const REPEAT_DELAY_MS = 400;
export const REPEAT_MS = 60;
export const REPEAT_FAST_MS = 30;
/** How long a key is held before it speeds up. */
export const REPEAT_FAST_AFTER_MS = 1500;

export interface KeyRepeat {
  /** Fires `fire` now and keeps firing it until `stop`. */
  start(fire: () => void): void;
  stop(): void;
}

export function createKeyRepeat(): KeyRepeat {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const stop = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  return {
    start(fire) {
      stop();
      let held = REPEAT_DELAY_MS;
      const again = () => {
        const wait = held >= REPEAT_FAST_AFTER_MS ? REPEAT_FAST_MS : REPEAT_MS;
        held += wait;
        timer = setTimeout(again, wait);
        fire();
      };
      timer = setTimeout(again, REPEAT_DELAY_MS);
      fire();
    },
    stop,
  };
}
