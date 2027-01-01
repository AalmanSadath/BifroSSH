import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Terminal } from '@xterm/xterm';
import { attachAndroidInput, type AndroidInput } from './androidInput';
import { applyLatch, getLatch, toggleLatch } from './keyLatch';
import { PAD } from './imeEdit';

let root: HTMLElement;
let box: HTMLTextAreaElement;
let sent: string[];
let pasted: string[];
let room: { left: number; right: number } | null;
let input: AndroidInput;
let realKey: () => void;

/** The keyboard deleting `gone` characters before the caret and typing `text`. */
function ime(text: string, gone = 0) {
  const at = box.selectionStart;
  box.value = box.value.slice(0, at - gone) + text + box.value.slice(at);
  box.setSelectionRange(at - gone + text.length, at - gone + text.length);
  box.dispatchEvent(new Event('input', { bubbles: true }));
}

function slide(by: number) {
  const to = box.selectionStart + by;
  box.setSelectionRange(to, to);
  document.dispatchEvent(new Event('selectionchange'));
}

const compose = (type: string) => box.dispatchEvent(new Event(type, { bubbles: true }));

beforeEach(() => {
  vi.useFakeTimers();
  root = document.createElement('div');
  box = document.createElement('textarea');
  root.append(box);
  document.body.append(root);
  sent = [];
  pasted = [];
  room = null;
  const term = {
    textarea: box,
    element: root,
    modes: { applicationCursorKeysMode: false },
    input: (data: string) => sent.push(applyLatch(data)),
    onKey: (fn: () => void) => { realKey = fn; return { dispose() {} }; },
  } as unknown as Terminal;
  input = attachAndroidInput(term, { room: () => room, paste: (t) => pasted.push(t) });
  box.focus();
});

afterEach(() => {
  input.dispose();
  root.remove();
  vi.useRealTimers();
});

describe('attachAndroidInput', () => {
  it('sends letters as they come, and a swapped word as its difference', () => {
    for (const ch of 'wrold') ime(ch);
    ime('world ', 5);
    expect(sent.join('')).toBe('wrold' + '\x7f'.repeat(4) + 'orld ');
  });

  it('keeps typing that comes as a composition from xterm', () => {
    const seen = vi.fn();
    box.addEventListener('compositionstart', seen);
    box.addEventListener('input', seen);
    compose('compositionstart');
    ime('l');
    ime('ls', 1);
    compose('compositionend');
    expect(sent).toEqual(['l', 's']);
    expect(seen).not.toHaveBeenCalled();
  });

  it('slides no further than the text', () => {
    room = { left: 2, right: 0 };
    slide(1);
    slide(-1);
    slide(-1);
    slide(-1);
    slide(1);
    slide(1);
    slide(1);
    expect(sent).toEqual(['\x1b[D', '\x1b[D', '\x1b[C', '\x1b[C']);
  });

  it('types where the slide left the cursor', () => {
    for (const ch of 'gt') ime(ch);
    slide(-1);
    ime('i');
    expect(sent).toEqual(['g', 't', '\x1b[D', 'i']);
  });

  it('starts over after a latched Ctrl, so the letter is not deleted later', () => {
    toggleLatch('ctrl');
    ime('c');
    expect(sent).toEqual(['\x03']);
    expect(getLatch().ctrl).toBe(false);
    expect(box.value).toBe(' '.repeat(PAD * 2));
  });

  it('sends nothing for what xterm does to the box', () => {
    ime('ls');
    box.value = '';
    document.dispatchEvent(new Event('selectionchange'));
    expect(sent).toEqual(['ls']);
    expect(box.value.length).toBe(PAD * 2);
    box.value = '';
    realKey();
    expect(box.value.length).toBe(PAD * 2);
  });

  it('takes a line break as Enter, and several lines as a paste', () => {
    ime('\n');
    ime('a\nb\n');
    expect(sent).toEqual(['\r']);
    expect(pasted).toEqual(['a\nb\n']);
  });

  it('leaves the box alone while a word is being composed', () => {
    compose('compositionstart');
    ime('ls');
    input.reset();
    expect(box.value).toContain('ls');
    compose('compositionend');
    vi.runAllTimers();
    expect(box.value).not.toContain('ls');
  });

  it('puts back padding a long slide used up', () => {
    slide(-PAD + 10);
    vi.advanceTimersByTime(600);
    expect(box.selectionStart).toBe(PAD);
  });
});
