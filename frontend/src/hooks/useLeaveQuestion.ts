/**
 * Asks before the page is left with unsaved changes in an editor on it: by
 * the page's own ways out (useLeavePage), the browser's Back, and a reload or
 * a closed tab, which the browser words itself (useLeaveGuard). Show the
 * question while `asking`, and give `answer` what was chosen.
 *
 * `holdBack` false leaves the browser's Back to a window that closes on it,
 * and asks as it does.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLeaveGuard } from './useLeaveGuard';

export interface LeaveQuestion {
  asking: boolean;
  answer: (leave: boolean) => void;
}

export function useLeaveQuestion(unsaved: boolean, { holdBack = true }: { holdBack?: boolean } = {}): LeaveQuestion {
  const [asking, setAsking] = useState(false);
  const resolve = useRef<((leave: boolean) => void) | null>(null);

  const ask = useCallback(() => new Promise<boolean>((answered) => {
    resolve.current = answered;
    setAsking(true);
  }), []);
  useLeaveGuard(unsaved, ask, { holdBack });

  const answer = useCallback((leave: boolean) => {
    setAsking(false);
    resolve.current?.(leave);
    resolve.current = null;
  }, []);
  // Saved with the question up: there is nothing left to ask about.
  useEffect(() => {
    if (!unsaved) answer(false);
  }, [unsaved, answer]);

  return { asking, answer };
}
