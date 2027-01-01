/**
 * Typing from a touch keyboard into a terminal.
 *
 * Takes over from xterm's own handling, which expects the caret at the end of
 * its hidden text box and a composition that only ever grows. A keyboard that
 * swapped a word got the old and the new one sent together, and a slide along
 * the spacebar was not seen at all. Here every change to the box is worked
 * out as an edit (see imeEdit) and sent as the keys that make it, as it
 * happens. Hardware keys and Enter still go to xterm.
 */

import type { Terminal } from '@xterm/xterm';
import { getLatch } from './keyLatch';
import { PAD, editOf, paddedBox } from './imeEdit';
import { dropKeyboard, keyboardUp, keyboardWanted, onKeyboardChange, wantKeyboard } from './softKeyboard';

/** The caret arrows that `count` characters take, in the mode the program set. */
export function cursorKeys(term: Terminal, count: number): string {
  const intro = term.modes.applicationCursorKeysMode ? '\x1bO' : '\x1b[';
  return (intro + (count < 0 ? 'D' : 'C')).repeat(Math.abs(count));
}

export interface AndroidInput {
  /** The shell's line moved on without the keyboard: start the box over. */
  reset(): void;
  /** Brings the keyboard up; false when it has been asked for already. */
  open(): boolean;
  /** Puts the keyboard away if it is up, and brings it up if not. */
  toggle(): void;
  dispose(): void;
}

interface Options {
  /** How far the cursor can go each way, or null when nobody can tell. */
  room(): { left: number; right: number } | null;
  paste(text: string): void;
}

/** A slide with a pause this long has let the shell catch up, so the room is
    measured again. It also is when padding used up is put back. */
const SETTLED_MS = 500;

export function attachAndroidInput(term: Terminal, { room, paste }: Options): AndroidInput {
  const box = term.textarea!;
  const root = term.element!;

  // A keyboard must not rewrite a command as a typo. autocomplete=off asks for
  // that, but some keyboards ignore it in web pages; none corrects an address,
  // and those also get a / beside the spacebar.
  box.setAttribute('autocomplete', 'off');
  // With none, the box has the focus and no keyboard (see softKeyboard).
  const setMode = () => {
    const mode = keyboardWanted() ? 'url' : 'none';
    if (box.getAttribute('inputmode') !== mode) box.setAttribute('inputmode', mode);
  };
  setMode();
  box.setAttribute('enterkeyhint', 'enter');

  let state = paddedBox();
  let composing = false;
  let owed = false;
  let settle: ReturnType<typeof setTimeout> | undefined;
  /** What is left of the room for the slide under way. */
  let slide: { left: number; right: number } | null = null;

  const reset = () => {
    // Changing the text under a composition would lose it.
    if (composing) {
      owed = true;
      return;
    }
    owed = false;
    slide = null;
    state = paddedBox();
    box.value = state.text;
    box.setSelectionRange(state.caret, state.caret);
  };

  const settled = () => {
    slide = null;
    const { text, caret } = state;
    if (document.activeElement === box && Math.min(caret, text.length - caret) < PAD / 2) reset();
  };

  /** Held to the text, as a tap is: Right at its end takes a suggestion. */
  const slideBy = (count: number) => {
    slide ??= room() ?? { left: Infinity, right: Infinity };
    const by = Math.max(-slide.left, Math.min(slide.right, count));
    slide = { left: slide.left + by, right: slide.right - by };
    if (by) term.input(cursorKeys(term, by), true);
  };

  const read = () => {
    // A stretch picked out by the keyboard, on its way to being deleted or
    // replaced. The cursor stays where it is until that happens.
    if (box.selectionStart !== box.selectionEnd) return;
    const edit = editOf(state, box.value, box.selectionEnd);
    state = edit.box;
    clearTimeout(settle);
    settle = setTimeout(settled, SETTLED_MS);

    if (!edit.remove && !edit.insert) {
      if (edit.move) slideBy(edit.move);
      return;
    }
    slide = null;
    const { ctrl, alt, shift } = getLatch();
    const before = cursorKeys(term, edit.move) + '\x7f'.repeat(edit.remove);
    if (/[\r\n]/.test(edit.insert) && edit.insert.length > 1) {
      // From the keyboard's clipboard. Pasted, so the shell can tell.
      if (before) term.input(before, true);
      paste(edit.insert);
      reset();
      return;
    }
    const insert = edit.insert.replace('\n', '\r');
    term.input(before + insert + cursorKeys(term, edit.then), true);
    // A latched modifier made something else of it, and Enter ended the
    // line: either way the box no longer holds what the shell does.
    if (ctrl || alt || shift || insert === '\r') reset();
  };

  const onInput = (e: Event) => {
    if (e.target !== box) return;
    e.stopPropagation();
    read();
  };

  const onSelection = () => {
    if (document.activeElement !== box) return;
    // Text that changed with no input event was put there by xterm.
    if (box.value !== state.text) reset();
    else read();
  };

  const onComposition = (e: Event) => {
    if (e.target !== box) return;
    e.stopPropagation();
    composing = e.type !== 'compositionend';
    // After the input event some keyboards send behind it.
    if (!composing && owed) setTimeout(() => { if (owed) reset(); });
  };

  /** 229 is a keyboard saying an edit is coming, not a key. */
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target === box && e.keyCode === 229) e.stopPropagation();
  };

  const onFocus = (e: FocusEvent) => {
    if (e.target !== box) return;
    composing = false;
    reset();
  };

  reset();

  // On the element around the box, in the capture phase, so that all of this
  // comes before xterm's listeners on the box itself.
  root.addEventListener('input', onInput, true);
  root.addEventListener('compositionstart', onComposition, true);
  root.addEventListener('compositionupdate', onComposition, true);
  root.addEventListener('compositionend', onComposition, true);
  root.addEventListener('keydown', onKeyDown, true);
  root.addEventListener('focusin', onFocus);
  document.addEventListener('selectionchange', onSelection);
  const stopMode = onKeyboardChange(setMode);
  // A real key, which xterm has handled. It empties the box on some of them.
  const keys = term.onKey(() => {
    composing = false;
    reset();
  });

  const open = () => {
    if (keyboardWanted()) return false;
    wantKeyboard();
    // Android looks at the mode when a field takes the focus.
    box.blur();
    term.focus();
    return true;
  };

  return {
    reset,
    open,
    toggle() {
      const up = keyboardUp();
      // Also when it was asked for and never came, so that it can be again.
      dropKeyboard();
      if (!up) open();
    },
    dispose() {
      stopMode();
      clearTimeout(settle);
      root.removeEventListener('input', onInput, true);
      root.removeEventListener('compositionstart', onComposition, true);
      root.removeEventListener('compositionupdate', onComposition, true);
      root.removeEventListener('compositionend', onComposition, true);
      root.removeEventListener('keydown', onKeyDown, true);
      root.removeEventListener('focusin', onFocus);
      document.removeEventListener('selectionchange', onSelection);
      keys.dispose();
    },
  };
}
