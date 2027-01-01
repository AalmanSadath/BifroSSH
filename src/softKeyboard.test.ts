import { beforeEach, describe, expect, it, vi } from 'vitest';

let kb: typeof import('./softKeyboard');
beforeEach(async () => {
  vi.resetModules();
  kb = await import('./softKeyboard');
  kb.pageResized(360, 772);
});

describe('softKeyboard', () => {
  it('is wanted once asked for, until it is put away', () => {
    expect(kb.keyboardWanted()).toBe(false);
    kb.wantKeyboard();
    expect(kb.keyboardWanted()).toBe(true);
    kb.pageResized(360, 433);
    expect(kb.keyboardWanted()).toBe(true);
    kb.pageResized(360, 772);
    expect(kb.keyboardWanted()).toBe(false);
  });

  it('is not wanted once dropped, while it is still on its way down', () => {
    kb.pageResized(360, 433);
    kb.dropKeyboard();
    expect([kb.keyboardWanted(), kb.keyboardUp()]).toEqual([false, true]);
    kb.pageResized(360, 772);
    expect([kb.keyboardWanted(), kb.keyboardUp()]).toEqual([false, false]);
  });

  it('keeps one that another field brought up', () => {
    kb.pageResized(360, 433);
    expect(kb.keyboardWanted()).toBe(true);
  });

  it('does not take turning the phone for a keyboard', () => {
    kb.pageResized(800, 330);
    expect(kb.keyboardWanted()).toBe(false);
  });

  it('tells listeners of a change only', () => {
    const heard = vi.fn();
    kb.onKeyboardChange(heard);
    kb.pageResized(360, 760);
    expect(heard).not.toHaveBeenCalled();
    kb.pageResized(360, 433);
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
