/**
 * Moving localStorage from Tauri's own origin to the app's.
 *
 * See src-tauri/src/origin.rs. These two halves run on either side of that
 * move, and are kept apart from the bootstrap so they can be tested.
 */

/** Every entry in a storage area, in no particular order. */
export function collectEntries(storage: Storage): [string, string][] {
  const entries: [string, string][] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key === null) continue;
    const value = storage.getItem(key);
    if (value !== null) entries.push([key, value]);
  }
  return entries;
}

/**
 * Writes the old origin's entries into this one, leaving any key that is
 * already set alone: whatever the new origin holds was written by this
 * version, which makes it newer than anything the move brings across.
 */
export function applyEntries(storage: Storage, entries: [string, string][]) {
  for (const [key, value] of entries) {
    if (storage.getItem(key) !== null) continue;
    try {
      storage.setItem(key, value);
    } catch {
      // Storage full or unavailable. These are caches and leftovers; the app
      // starts fine without them.
    }
  }
}
