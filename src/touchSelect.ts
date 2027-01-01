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
