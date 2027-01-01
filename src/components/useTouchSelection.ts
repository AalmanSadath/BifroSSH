import { useEffect, useRef, useState, type RefObject } from 'react';
import type { Terminal } from '@xterm/xterm';
import { extend, gridOf, wordAt, type Range } from '../touchSelect';

/** How long a finger stays put before it is selecting, a little under what
    Android waits before its own long press. */
const LONG_PRESS_MS = 450;
/** How far it may drift and still be staying put. */
const SLOP_PX = 10;
/** A finger this near the top or bottom scrolls while it selects. */
const EDGE_PX = 28;
const EDGE_SCROLL_MS = 60;

/** Where the terminal's cells are on the page. */
export function cellMetrics(term: Terminal) {
  const rect = term.element?.querySelector('.xterm-screen')?.getBoundingClientRect();
  if (!rect || rect.width === 0 || rect.height === 0) return null;
  return { rect, cellWidth: rect.width / term.cols, cellHeight: rect.height / term.rows };
}

/**
 * The offset under a point, in `touchSelect`'s terms: the cell it is in, or
 * with `edge` the nearest gap between two. Points outside are brought in.
 */
export function offsetAt(term: Terminal, x: number, y: number, edge = false): number | null {
  const m = cellMetrics(term);
  if (!m) return null;
  const across = (x - m.rect.left) / m.cellWidth;
  const col = Math.max(0, Math.min(edge ? term.cols : term.cols - 1, edge ? Math.round(across) : Math.floor(across)));
  const row = Math.max(0, Math.min(term.rows - 1, Math.floor((y - m.rect.top) / m.cellHeight)));
  return (term.buffer.active.viewportY + row) * term.cols + col;
}

/** The selection as offsets, or null when there is none. */
export function selectionRange(term: Terminal): Range | null {
  const pos = term.getSelectionPosition();
  if (!pos) return null;
  return { start: pos.start.y * term.cols + pos.start.x, end: pos.end.y * term.cols + pos.end.x };
}

export function selectRange(term: Terminal, range: Range) {
  term.select(range.start % term.cols, Math.floor(range.start / term.cols), range.end - range.start);
}

/** A finger moving one end of the selection. */
export interface SelectionDrag {
  begin(anchor: Range, x: number, y: number): void;
  move(x: number, y: number): void;
  end(): void;
}

function createDrag(termRef: RefObject<Terminal | null>): SelectionDrag {
  let anchor: Range | null = null;
  let point = { x: 0, y: 0 };
  /** Holding still near an edge is not asking to scroll. */
  let moved = false;
  let timer: ReturnType<typeof setInterval> | null = null;

  const update = () => {
    const term = termRef.current;
    if (!term || !anchor) return;
    let to = offsetAt(term, point.x, point.y, true);
    if (to === null) return;
    const { cols } = term;
    if (to % cols !== 0 && gridOf(term).char(to % cols, Math.floor(to / cols)) === null) to++;
    selectRange(term, extend(anchor, to));
  };

  const atEdge = () => {
    const term = termRef.current;
    const m = term && cellMetrics(term);
    if (!term || !m || !moved) return;
    const step = point.y < m.rect.top + EDGE_PX ? -1 : point.y > m.rect.bottom - EDGE_PX ? 1 : 0;
    if (step === 0) return;
    const before = term.buffer.active.viewportY;
    term.scrollLines(step);
    if (term.buffer.active.viewportY !== before) update();
  };

  const end = () => {
    anchor = null;
    if (timer !== null) clearInterval(timer);
    timer = null;
  };

  return {
    begin(from, x, y) {
      end();
      anchor = from;
      point = { x, y };
      moved = false;
      timer = setInterval(atEdge, EDGE_SCROLL_MS);
    },
    move(x, y) {
      point = { x, y };
      moved = true;
      update();
    },
    end,
  };
}

/**
 * Selecting text with a finger, which xterm does only with a mouse. A long
 * press takes the word under it, and dragging on from there takes more; the
 * handles TerminalSelection draws adjust it after.
 *
 * `selectingRef` is set while the finger is selecting, for useTouchScroll to
 * leave that finger alone. This hook has to come after that one, so its
 * touchend still finds it set. A tap while something is selected only clears
 * it; any other tap goes to `onTap`, and then on to xterm as before.
 *
 * Returns whether anything is selected, and what the handles drag with.
 */
export function useTouchSelection(
  containerRef: RefObject<HTMLDivElement | null>,
  termRef: RefObject<Terminal | null>,
  selectingRef: RefObject<boolean>,
  onTap: (x: number, y: number) => void,
  enabled: boolean,
  resetKey: string,
): { selected: boolean; drag: SelectionDrag } {
  const [selected, setSelected] = useState(false);
  const [drag] = useState(() => createDrag(termRef));
  const onTapRef = useRef(onTap);
  onTapRef.current = onTap;

  useEffect(() => {
    const container = containerRef.current;
    const term = termRef.current;
    if (!enabled || !container || !term) return;
    let from: { x: number; y: number } | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const settle = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      from = null;
    };

    const onStart = (e: TouchEvent) => {
      settle();
      if (e.touches.length !== 1) {
        drag.end();
        selectingRef.current = false;
        return;
      }
      const { clientX: x, clientY: y } = e.touches[0];
      from = { x, y };
      timer = setTimeout(() => {
        timer = null;
        const at = offsetAt(term, x, y);
        if (at === null) return;
        selectingRef.current = true;
        const word = wordAt(gridOf(term), at);
        selectRange(term, word);
        // Said here as well: xterm does not announce a selection the same as
        // the last one, even when that was cleared in between.
        setSelected(term.hasSelection());
        drag.begin(word, x, y);
      }, LONG_PRESS_MS);
    };

    const onMove = (e: TouchEvent) => {
      const { clientX: x, clientY: y } = e.touches[0];
      if (selectingRef.current) {
        e.preventDefault();
        // The finger wobbling where it landed leaves the word as it is.
        if (from && Math.hypot(x - from.x, y - from.y) <= SLOP_PX) return;
        from = null;
        drag.move(x, y);
      } else if (from && Math.hypot(x - from.x, y - from.y) > SLOP_PX) {
        settle();
      }
    };

    const onEnd = (e: TouchEvent) => {
      const tap = timer !== null ? from : null;
      settle();
      if (selectingRef.current) {
        // No click after it, which would clear what was just selected and
        // open the keyboard.
        if (e.cancelable) e.preventDefault();
        drag.end();
        selectingRef.current = false;
      } else if (tap && e.type === 'touchend') {
        if (term.hasSelection()) {
          e.preventDefault();
          term.clearSelection();
        } else {
          onTapRef.current(tap.x, tap.y);
        }
      }
    };

    // Android's own long press comes just after ours and takes the focus, which
    // folds the keyboard away, and the resize that causes drops the selection.
    const onFocusOut = (e: FocusEvent) => {
      if (selectingRef.current && e.target === term.textarea) term.focus();
    };

    const changed = term.onSelectionChange(() => setSelected(term.hasSelection()));
    container.addEventListener('touchstart', onStart, { passive: true });
    container.addEventListener('touchmove', onMove, { passive: false });
    container.addEventListener('touchend', onEnd, { passive: false });
    container.addEventListener('touchcancel', onEnd);
    container.addEventListener('focusout', onFocusOut);
    return () => {
      settle();
      drag.end();
      selectingRef.current = false;
      changed.dispose();
      container.removeEventListener('touchstart', onStart);
      container.removeEventListener('touchmove', onMove);
      container.removeEventListener('touchend', onEnd);
      container.removeEventListener('touchcancel', onEnd);
      container.removeEventListener('focusout', onFocusOut);
    };
  }, [containerRef, termRef, selectingRef, drag, enabled, resetKey]);

  return { selected, drag };
}
