import { useEffect, useReducer, useRef } from 'react';
import type { Terminal } from '@xterm/xterm';
import { gridOf, textEnd } from '../touchSelect';
import { cellMetrics, selectRange, selectionRange, type SelectionDrag } from './useTouchSelection';

interface Props {
  term: Terminal;
  drag: SelectionDrag;
  onPaste: () => void;
}

const BAR_HEIGHT = 42;
/** All of what a finger can take it by, not only the part that shows: Android
    gives a touch near a button to the button. */
const HANDLE_HEIGHT = 44;
const GAP = 8;

/**
 * The two handles on a selection made by touch, and the bar that acts on it.
 * xterm draws the selection itself. Placed against the terminal pane, which
 * is the nearest positioned element.
 */
export default function TerminalSelection({ term, drag, onPaste }: Props) {
  const originRef = useRef<HTMLDivElement>(null);
  /** From the finger to the point its handle marks, so a handle taken by its
      middle does not jump to the finger. */
  const gripRef = useRef<{ dx: number; dy: number } | null>(null);
  const [, redraw] = useReducer((n: number) => n + 1, 0);

  // The cells move under the handles: scrolling, output, a zoom, the keyboard
  // opening. Drawn once more on mounting, when the origin has a place.
  useEffect(() => {
    redraw();
    const subscriptions = [term.onRender(redraw), term.onScroll(redraw), term.onResize(redraw), term.onSelectionChange(redraw)];
    return () => subscriptions.forEach((s) => s.dispose());
  }, [term]);

  const origin = originRef.current?.getBoundingClientRect();
  const metrics = cellMetrics(term);
  const range = selectionRange(term);

  /** Where an end of the selection is on the page, at the foot of its row. */
  const place = (offset: number, end: boolean) => {
    if (!metrics) return null;
    let row = Math.floor(offset / term.cols);
    let col = offset % term.cols;
    // The end of a full row is its right edge, not the start of the next.
    if (end && col === 0 && row > 0) {
      row--;
      col = term.cols;
    }
    row -= term.buffer.active.viewportY;
    return {
      row,
      x: metrics.rect.left + col * metrics.cellWidth,
      y: metrics.rect.top + (row + 1) * metrics.cellHeight,
    };
  };

  const start = range && place(range.start, false);
  const end = range && place(range.end, true);

  const handle = (side: 'start' | 'end', at: NonNullable<typeof start>) => {
    const release = () => {
      gripRef.current = null;
      drag.end();
    };
    // Kept while it is scrolled out of sight, since taking it away would take
    // the finger dragging it too.
    const hidden = at.row < 0 || at.row >= term.rows;
    return (
      <div
        key={side}
        className={`term-handle term-handle-${side}`}
        style={{
          left: at.x - origin!.left,
          top: at.y - origin!.top,
          visibility: hidden && !gripRef.current ? 'hidden' : undefined,
        }}
        onPointerDown={(e) => {
          e.preventDefault();
          if (!range || !metrics) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          // Aimed at the middle of the row, not the line under it.
          gripRef.current = { dx: at.x - e.clientX, dy: at.y - metrics.cellHeight / 2 - e.clientY };
          const fixed = side === 'start' ? range.end : range.start;
          drag.begin({ start: fixed, end: fixed }, at.x, at.y - metrics.cellHeight / 2);
        }}
        onPointerMove={(e) => {
          const grip = gripRef.current;
          if (grip) drag.move(e.clientX + grip.dx, e.clientY + grip.dy);
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={release}
      />
    );
  };

  const copy = () => {
    navigator.clipboard.writeText(term.getSelection())
      .then(() => term.clearSelection())
      .catch((e) => console.error('Could not copy the selection', e));
  };

  let barTop = GAP;
  if (origin && metrics && start && end) {
    const paneTop = metrics.rect.top - origin.top;
    const paneBottom = metrics.rect.bottom - origin.top;
    const above = start.y - metrics.cellHeight - origin.top - BAR_HEIGHT - GAP;
    const below = end.y - origin.top + HANDLE_HEIGHT + GAP;
    const wanted = above >= paneTop ? above : below;
    barTop = Math.max(paneTop + GAP, Math.min(paneBottom - BAR_HEIGHT - GAP, wanted));
  }

  // The keyboard stays as it was: a press here must not take focus.
  const keepFocus = (e: React.PointerEvent) => e.preventDefault();

  return (
    <>
      <div ref={originRef} style={{ position: 'absolute', top: 0, left: 0 }} />
      {origin && start && end && (
        <>
          {handle('start', start)}
          {handle('end', end)}
          <div className="term-selection-bar" style={{ top: barTop }} onPointerDown={keepFocus}>
            <button onClick={copy}>Copy</button>
            <button onClick={() => { term.clearSelection(); onPaste(); }}>Paste</button>
            <button onClick={() => selectRange(term, { start: 0, end: Math.max(1, textEnd(gridOf(term))) })}>Select all</button>
          </div>
        </>
      )}
    </>
  );
}
