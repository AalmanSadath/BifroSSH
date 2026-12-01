/**
 * The entry point, kept small on purpose.
 *
 * The app's pages moved to an origin of their own (see src-tauri/src/origin.rs),
 * and localStorage did not come with them. The first launch after that opens
 * the old origin once to collect what it held, and the new one writes it back
 * here, before the app itself is imported: the store reads its cached theme
 * from localStorage while its modules load, so anything later would be too
 * late for the first paint.
 */
import { originExport, originImport, originMoved } from './ipc';
import { applyEntries, collectEntries } from './originMove';

async function start() {
  if (new URLSearchParams(window.location.search).has('origin-export')) {
    // The backend moves this window on to the app once it has the entries,
    // or after a few seconds without them if this fails.
    await originExport(collectEntries(localStorage)).catch((e: unknown) => {
      console.error('Could not hand localStorage to the new origin', e);
    });
    return;
  }

  try {
    const entries = await originImport();
    if (entries) {
      applyEntries(localStorage, entries);
      await originMoved();
    }
  } catch (e) {
    // The move is retried on the next launch; this one starts without it.
    console.error('Could not finish moving localStorage', e);
  }

  await import('./boot');
}

void start();
