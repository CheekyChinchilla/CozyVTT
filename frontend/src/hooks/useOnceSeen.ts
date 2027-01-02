/**
 * Puts away something shown once, such as a new API key, once there has been
 * time to see it. The button that asked for it has the keyboard and the
 * pointer as it comes, so a second press or a held Enter meant for that button
 * can land on the one that puts it away: such a press does nothing. A step of
 * the setup wizard comes the same way, and takes no press before it is seen.
 */

import { useCallback, useLayoutEffect, useRef } from 'react';

/** Longer than the gap between the two presses of a double press. */
export const SEEN_MS = 600;

/**
 * @param shown What is on the page, or null with nothing shown. Another one
 *   in its place has to be seen for itself.
 * @returns Does its argument, unless `shown` has only just come.
 */
export function useOnceSeen(shown: string | null): (putAway: () => void) => void {
  const cameAt = useRef(Number.NEGATIVE_INFINITY);
  useLayoutEffect(() => {
    if (shown !== null) cameAt.current = performance.now();
  }, [shown]);
  return useCallback((putAway: () => void) => {
    if (performance.now() - cameAt.current >= SEEN_MS) putAway();
  }, []);
}
