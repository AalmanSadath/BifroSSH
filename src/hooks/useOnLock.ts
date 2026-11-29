import { useEffect, useRef } from 'react';
import { useAppStore } from '../store/appStore';

/**
 * Runs `onLock` each time the vault locks while the component is mounted.
 *
 * A lock with sessions open covers the app rather than unmounting it, so a
 * form left open keeps its state under the overlay: a password typed or
 * loaded from the keychain, a decrypted private key. This is how such a form
 * lets go of it. The callback is read through a ref, so it can close over the
 * latest render without the effect re-running.
 */
export function useOnLock(onLock: () => void) {
  const lockCount = useAppStore((s) => s.lockCount);
  const seen = useRef(lockCount);
  const latest = useRef(onLock);
  latest.current = onLock;
  useEffect(() => {
    if (lockCount === seen.current) return;
    seen.current = lockCount;
    latest.current();
  }, [lockCount]);
}
