import { describe, expect, it } from 'vitest';
import { extend, textEnd, wordAt, type Grid } from './touchSelect';

/** Rows of text; one starting with `+` carries on from the row above. A wide
    character is written with a `_` after it for its second half, and text
    between ‹ › is a suggestion. */
function grid(cols: number, ...lines: string[]): Grid {
  const rows = lines.map((line) => {
    const wrapped = line.startsWith('+');
    const cells: { ch: string | null; ghost: boolean }[] = [];
    let ghost = false;
    for (const ch of wrapped ? line.slice(1) : line) {
      if (ch === '‹') ghost = true;
      else if (ch === '›') ghost = false;
      else cells.push({ ch: ch === '_' ? null : ch, ghost });
    }
    return { wrapped, cells };
  });
  return {
    cols,
    rows: rows.length,
    char: (col, row) => { const c = rows[row]?.cells[col]; return c ? c.ch : ''; },
    wrapped: (row) => rows[row]?.wrapped ?? false,
    ghost: (col, row) => rows[row]?.cells[col]?.ghost ?? false,
  };
}

describe('wordAt', () => {
  it('takes a path or address whole', () => {
    const g = grid(40, 'cat /etc/ssh/sshd_config'.replace('_', '-'));
    expect(wordAt(g, 8)).toEqual({ start: 4, end: 24 });
  });

  it('stops at quotes and brackets', () => {
    expect(wordAt(grid(20, 'a "word" b'), 4)).toEqual({ start: 3, end: 7 });
  });

  it('follows a wrapped row but not a new one', () => {
    expect(wordAt(grid(5, 'ab cd', '+ef gh'), 5)).toEqual({ start: 3, end: 7 });
    expect(wordAt(grid(5, 'ab cd', 'ef gh'), 5)).toEqual({ start: 5, end: 7 });
  });

  it('takes one cell of a blank', () => {
    expect(wordAt(grid(10, 'a   b'), 2)).toEqual({ start: 2, end: 3 });
  });

  it('keeps wide characters whole from either half', () => {
    const g = grid(10, '日_本_ x');
    expect(wordAt(g, 1)).toEqual({ start: 0, end: 4 });
    expect(wordAt(g, 2)).toEqual({ start: 0, end: 4 });
  });
});

describe('extend', () => {
  it('grows either way from the first word', () => {
    expect(extend({ start: 5, end: 8 }, 12)).toEqual({ start: 5, end: 12 });
    expect(extend({ start: 5, end: 8 }, 2)).toEqual({ start: 2, end: 8 });
    expect(extend({ start: 5, end: 8 }, 6)).toEqual({ start: 5, end: 8 });
  });

  it('lets the handles cross and never goes empty', () => {
    expect(extend({ start: 5, end: 5 }, 3)).toEqual({ start: 3, end: 5 });
    expect(extend({ start: 5, end: 5 }, 9)).toEqual({ start: 5, end: 9 });
    expect(extend({ start: 5, end: 5 }, 5)).toEqual({ start: 5, end: 6 });
  });
});

describe('textEnd', () => {
  it('ignores the empty rows below', () => {
    expect(textEnd(grid(10, 'one', 'two  ', '', ''))).toBe(13);
    expect(textEnd(grid(10, '', ''))).toBe(0);
  });
});
