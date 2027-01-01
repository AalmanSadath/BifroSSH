import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REPEAT_DELAY_MS, REPEAT_FAST_AFTER_MS, REPEAT_MS, createKeyRepeat } from './keyRepeat';

describe('key repeat', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('fires once for a tap', () => {
    const fire = vi.fn();
    const repeat = createKeyRepeat();
    repeat.start(fire);
    vi.advanceTimersByTime(REPEAT_DELAY_MS - 1);
    repeat.stop();
    vi.advanceTimersByTime(5000);
    expect(fire).toHaveBeenCalledTimes(1);
  });

  it('repeats while held, and stops', () => {
    const fire = vi.fn();
    const repeat = createKeyRepeat();
    repeat.start(fire);
    vi.advanceTimersByTime(REPEAT_DELAY_MS + 2 * REPEAT_MS);
    expect(fire).toHaveBeenCalledTimes(4);
    repeat.stop();
    vi.advanceTimersByTime(5000);
    expect(fire).toHaveBeenCalledTimes(4);
  });

  it('speeds up once held a while', () => {
    const fire = vi.fn();
    const repeat = createKeyRepeat();
    repeat.start(fire);
    vi.advanceTimersByTime(REPEAT_DELAY_MS + 600);
    const slow = fire.mock.calls.length;
    vi.advanceTimersByTime(REPEAT_FAST_AFTER_MS);
    fire.mockClear();
    vi.advanceTimersByTime(600);
    expect(fire.mock.calls.length).toBeGreaterThan(slow * 1.5);
    repeat.stop();
  });

  it('drops the last key when another starts', () => {
    const first = vi.fn();
    const second = vi.fn();
    const repeat = createKeyRepeat();
    repeat.start(first);
    repeat.start(second);
    vi.advanceTimersByTime(REPEAT_DELAY_MS);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);
    repeat.stop();
  });
});
