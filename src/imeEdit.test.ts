import { describe, expect, it } from 'vitest';
import { PAD, editOf, paddedBox, type Box } from './imeEdit';

/** A box with `typed` in it and the caret `back` from its end. */
function box(typed: string, back = 0): Box {
  const pad = ' '.repeat(PAD);
  return { text: pad + typed + pad, caret: PAD + typed.length - back, lead: PAD, tail: PAD };
}

function edit(before: Box, after: Box) {
  const { move, remove, insert, then } = editOf(before, after.text, after.caret);
  return { move, remove, insert, then };
}

const none = { move: 0, remove: 0, insert: '', then: 0 };

describe('editOf', () => {
  it('types', () => {
    expect(edit(box(''), box('l'))).toEqual({ ...none, insert: 'l' });
    expect(edit(box('l'), box('ls'))).toEqual({ ...none, insert: 's' });
    expect(edit(box('git '), box('git status'))).toEqual({ ...none, insert: 'status' });
  });

  it('types a space among the padding, once each', () => {
    expect(edit(box('ls'), box('ls '))).toEqual({ ...none, insert: ' ' });
    expect(edit(box('ls '), box('ls  '))).toEqual({ ...none, insert: ' ' });
  });

  it('types and deletes in the middle of a line', () => {
    expect(edit(box('gt', 1), box('git', 1))).toEqual({ ...none, insert: 'i' });
    expect(edit(box('giit', 1), box('git', 1))).toEqual({ ...none, remove: 1 });
  });

  it('deletes the character before the caret among repeated ones', () => {
    expect(edit(box('aaa'), box('aa'))).toEqual({ ...none, remove: 1 });
    expect(edit(box('a  '), box('a '))).toEqual({ ...none, remove: 1 });
  });

  it('replaces only what differs in a word', () => {
    expect(edit(box('echo wrold'), box('echo world '))).toEqual({ ...none, remove: 4, insert: 'orld ' });
  });

  it('replaces a word away from the caret and comes back', () => {
    expect(edit(box('teh cat'), box('the cat'))).toEqual({ move: -4, remove: 2, insert: 'he', then: 4 });
  });

  it('moves the caret both ways', () => {
    expect(edit(box('hello'), box('hello', 3))).toEqual({ ...none, move: -3 });
    expect(edit(box('hello', 3), box('hello', 1))).toEqual({ ...none, move: 2 });
  });

  it('counts an emoji as one character, and never half of one', () => {
    expect(edit(box('a😀'), box('a😀', 2))).toEqual({ ...none, move: -1 });
    expect(edit(box('a😀'), box('a'))).toEqual({ ...none, remove: 1 });
    // These two share their first half.
    expect(edit(box('😀'), box('😁'))).toEqual({ ...none, remove: 1, insert: '😁' });
  });

  it('takes a backspace over the padding as one, however much went', () => {
    const start = paddedBox();
    for (const gone of [1, 7, PAD]) {
      const { move, remove, insert, then } = editOf(start, start.text.slice(gone), PAD - gone);
      expect({ move, remove, insert, then }).toEqual({ ...none, remove: 1 });
    }
  });

  it('deletes only the real text when a deletion runs into the padding', () => {
    const before = box('ls');
    const after = before.text.slice(0, PAD - 5) + before.text.slice(PAD + 2);
    const { remove } = editOf(before, after, PAD - 5);
    expect(remove).toBe(2);
  });

  it('keeps count of the padding as it is typed into', () => {
    const slid = editOf(paddedBox(), paddedBox().text, PAD - 5).box;
    const text = slid.text.slice(0, PAD - 5) + 'x' + slid.text.slice(PAD - 5);
    const typed = editOf(slid, text, PAD - 4);
    expect(typed.insert).toBe('x');
    expect(typed.box.lead).toBe(PAD - 5);
    expect(editOf(typed.box, slid.text, PAD - 5).remove).toBe(1);
  });
});
