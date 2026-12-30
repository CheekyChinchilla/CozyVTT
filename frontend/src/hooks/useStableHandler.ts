// ============================================
// A handler that stays the same function from one draw to the next
// ============================================

import { useCallback, useLayoutEffect, useRef } from 'react';

/**
 * One function for the component's whole life that always runs the handler of
 * the latest draw. A memoised row given it is drawn again only when its own
 * data changes; given a handler made at each draw, every row is.
 *
 * For events only: called while drawing, it would run the draw before's.
 */
export function useStableHandler<Args extends unknown[], Result>(
  handler: (...args: Args) => Result
): (...args: Args) => Result {
  const latest = useRef(handler);
  useLayoutEffect(() => {
    latest.current = handler;
  });
  return useCallback((...args: Args) => latest.current(...args), []);
}
