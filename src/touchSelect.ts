/**
 * The arithmetic behind touch on the terminal: which cell a finger is on,
 * the word around it, and how far a tap moves the shell's cursor.
 *
 * Places are kept as offsets, `row * cols + column` with rows counted from
 * the top of the scrollback, so a range over several rows is two numbers.
 * An offset is the edge before its cell; a range ends at the edge after its
 * last one.
 */

import type { Terminal } from '@xterm/xterm';

export interface Grid {
  cols: number;
  /** Rows in the buffer, scrollback included. */
  rows: number;
  /** What a cell holds: '' for an empty one, and null for the second half of
      a wide character, which belongs to the cell before it. */
  char(col: number, row: number): string | null;
  /** Whether a row carries on from the one above. */
  wrapped(row: number): boolean;
  /** Whether a cell is a suggestion the shell drew rather than text typed. */
  ghost(col: number, row: number): boolean;
}

export interface Range {
  start: number;
  end: number;
}

export function gridOf(term: Terminal): Grid {
  const buf = term.buffer.active;
  const cell = buf.getNullCell();
  const at = (col: number, row: number) => buf.getLine(row)?.getCell(col, cell);
  return {
    cols: term.cols,
    rows: buf.length,
    char: (col, row) => {
      const c = at(col, row);
      if (!c) return '';
      return c.getWidth() === 0 ? null : c.getChars();
    },
    wrapped: (row) => buf.getLine(row)?.isWrapped ?? false,
    // fish and zsh-autosuggestions both draw theirs in bright black, and fish
    // in #555555 where it can.
    ghost: (col, row) => {
      const c = at(col, row);
      if (!c) return false;
      return (c.isFgPalette() && c.getFgColor() === 8) || (c.isFgRGB() && c.getFgColor() === 0x555555);
    },
  };
}

const isBlank = (ch: string | null) => ch === '' || (ch !== null && ch.trim() === '');

/** What ends a word: spaces, quotes, brackets and the lines programs draw.
    Not / . - : @ and the like, so a path, address or option comes whole. */
const isBreak = (ch: string | null) => isBlank(ch) || (ch !== null && /[()[\]{}<>'"`,;|│┃─]/.test(ch));

/** The word under a cell, across wrapped rows; one cell when there is none. */
export function wordAt(grid: Grid, offset: number): Range {
  const { cols } = grid;
  const char = (o: number) => grid.char(o % cols, Math.floor(o / cols));
  /** Whether `o` and the cell before it are on one line. */
  const joined = (o: number) => o % cols !== 0 || grid.wrapped(o / cols);

  let at = offset;
  while (at > 0 && char(at) === null) at--;
  let start = at;
  let end = at + 1;
  if (!isBreak(char(at))) {
    while (start > 0 && joined(start) && !isBreak(char(start - 1))) start--;
    while (end < grid.rows * cols && joined(end) && !isBreak(char(end))) end++;
  }
  while (end % cols !== 0 && char(end) === null) end++;
  return { start, end };
}

/**
 * The range from a fixed one to where the finger is now, whichever side of it
 * that is. The fixed range is the word a long press landed on, or, for a
 * handle, the empty range at the other end. Never empty.
 */
export function extend(anchor: Range, to: number): Range {
  const start = Math.min(anchor.start, to);
  const end = Math.max(anchor.end, to);
  return end > start ? { start, end } : { start, end: start + 1 };
}

/** The edge after the last thing on the screen or above it. */
export function textEnd(grid: Grid): number {
  for (let row = grid.rows - 1; row >= 0; row--) {
    for (let col = grid.cols - 1; col >= 0; col--) {
      if (!isBlank(grid.char(col, row) ?? 'x')) return row * grid.cols + col + 1;
    }
  }
  return 0;
}

/** Characters between two places, a wide one counting once. */
function charsBetween(grid: Grid, start: number, end: number): number {
  let count = 0;
  for (let o = start; o < end; o++) {
    if (grid.char(o % grid.cols, Math.floor(o / grid.cols)) !== null) count++;
  }
  return count;
}

/**
 * The line being typed: the rows it is on, and how far along it the cursor
 * can go. Held to the text, because Right at the end of a line is how fish
 * and zsh accept a suggestion, and to `from`, the end of the prompt, where it
 * is known.
 */
function typedLine(grid: Grid, cursor: number, from?: number) {
  const { cols } = grid;
  let first = Math.floor(cursor / cols);
  let last = first;
  while (first > 0 && grid.wrapped(first)) first--;
  while (last + 1 < grid.rows && grid.wrapped(last + 1)) last++;

  let end = cursor;
  for (let o = (last + 1) * cols - 1; o >= cursor; o--) {
    const [col, row] = [o % cols, Math.floor(o / cols)];
    if (!isBlank(grid.char(col, row) ?? 'x') && !grid.ghost(col, row)) {
      end = o + 1;
      break;
    }
  }
  const start = Math.min(cursor, Math.max(first * cols, from ?? 0));
  return { rowsStart: first * cols, rowsEnd: (last + 1) * cols, start, end };
}

/** How many characters the shell's cursor can move each way on its line. */
export function cursorRoom(grid: Grid, cursor: number, from?: number): { left: number; right: number } {
  const { start, end } = typedLine(grid, cursor, from);
  return { left: charsBetween(grid, start, cursor), right: charsBetween(grid, cursor, end) };
}

/**
 * How many characters the shell's cursor moves to reach a tap: negative for
 * left, null when the tap is not on the line being typed. In characters
 * rather than cells, since one arrow crosses a wide character whole.
 */
export function cursorMove(grid: Grid, cursor: number, tap: number, from?: number): number | null {
  const { rowsStart, rowsEnd, start, end } = typedLine(grid, cursor, from);
  if (tap < rowsStart || tap > rowsEnd) return null;
  const target = Math.max(start, Math.min(end, tap));
  return target < cursor ? -charsBetween(grid, target, cursor) : charsBetween(grid, cursor, target);
}
