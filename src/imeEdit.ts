/**
 * What a touch keyboard's edit to the terminal's hidden text box means as
 * keystrokes.
 *
 * A touch keyboard does not press keys. It edits text: it adds letters, swaps
 * a word for another, and moves the caret when a finger slides along the
 * spacebar. The box is a stand-in for the command line, kept with blank
 * padding on both sides of the caret so that there is always something to
 * slide over or delete, even when the shell's line came from its history and
 * the box has never seen it.
 */

export interface Box {
  text: string;
  caret: number;
  /** How much of the start, and of the end, is still padding. */
  lead: number;
  tail: number;
}

export interface Edit {
  /** Characters to move by before deleting: negative for left. */
  move: number;
  /** Characters to delete backwards. */
  remove: number;
  insert: string;
  /** Characters to move by afterwards. */
  then: number;
  /** The box as it is now. */
  box: Box;
}

export const PAD = 200;

export function paddedBox(): Box {
  return { text: ' '.repeat(PAD * 2), caret: PAD, lead: PAD, tail: PAD };
}

/** Whether `at` falls between the two halves of one character. */
const splits = (text: string, at: number) =>
  at > 0 && at < text.length && /[\uD800-\uDBFF]/.test(text[at - 1]) && /[\uDC00-\uDFFF]/.test(text[at]);

/** Characters from one place to another, negative when it is to the left. */
function chars(text: string, from: number, to: number): number {
  const count = [...text.slice(Math.min(from, to), Math.max(from, to))].length;
  return to < from ? -count : count;
}

export function editOf(before: Box, text: string, caret: number): Edit {
  if (text === before.text) {
    return {
      move: chars(text, before.caret, caret), remove: 0, insert: '', then: 0,
      box: { ...before, caret },
    };
  }

  // What the two share at each end. The start is held to the carets, since
  // among repeated characters, padding above all, only the caret tells which
  // one was typed or deleted.
  const old = before.text;
  let start = 0;
  const most = Math.min(before.caret, caret);
  while (start < most && old[start] === text[start]) start++;
  let end = 0;
  const left = Math.min(old.length, text.length) - start;
  while (end < left && old[old.length - 1 - end] === text[text.length - 1 - end]) end++;
  while (splits(old, start) || splits(text, start)) start--;
  while (splits(old, old.length - end) || splits(text, text.length - end)) end--;

  const removedTo = old.length - end;
  const insert = text.slice(start, text.length - end);
  const box: Box = { text, caret, lead: Math.min(before.lead, start), tail: Math.min(before.tail, end) };

  // Padding is not text the shell has. A keyboard holding backspace starts
  // taking whole words, and to it the padding is one long word, so however
  // much of it goes at once is a single backspace.
  const from = Math.max(start, before.lead);
  const to = Math.min(removedTo, old.length - before.tail);
  if (to <= from) {
    const remove = start < before.lead && removedTo > start && start < before.caret ? 1 : 0;
    return { move: 0, remove, insert, then: chars(text, start + insert.length, caret), box };
  }
  return {
    move: chars(old, before.caret, to),
    remove: chars(old, from, to),
    insert,
    then: chars(text, start + insert.length, caret),
    box,
  };
}
