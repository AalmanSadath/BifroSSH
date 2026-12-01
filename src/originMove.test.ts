import { describe, expect, it } from 'vitest';
import { applyEntries, collectEntries } from './originMove';

describe('origin move', () => {
  it('collects every entry', () => {
    localStorage.clear();
    localStorage.setItem('bifrossh_app_theme', 'light');
    localStorage.setItem('bifrossh_window_frame', 'native');
    expect(collectEntries(localStorage).sort()).toEqual([
      ['bifrossh_app_theme', 'light'],
      ['bifrossh_window_frame', 'native'],
    ]);
  });

  it('collects nothing from an empty origin', () => {
    localStorage.clear();
    expect(collectEntries(localStorage)).toEqual([]);
  });

  it('writes entries without overwriting what is already set', () => {
    localStorage.clear();
    localStorage.setItem('bifrossh_app_theme', 'amoled');
    applyEntries(localStorage, [
      ['bifrossh_app_theme', 'light'],
      ['bifrossh_window_frame', 'native'],
    ]);
    expect(localStorage.getItem('bifrossh_app_theme')).toBe('amoled');
    expect(localStorage.getItem('bifrossh_window_frame')).toBe('native');
  });
});
