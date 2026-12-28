import { useCallback, useEffect, useRef } from 'react';

/**
 * Where the keyboard goes when a press takes away the control it was on,
 * such as a panel's Close. Call what this answers in the handler that does
 * it, with the ids of controls to try in order: the first on the page has the
 * focus once the change is drawn, unless something else has it by then.
 */
export function useFocusNext(): (...ids: string[]) => void {
  const next = useRef<string[] | null>(null);
  // After every render: the one that draws the change is the one after the call.
  useEffect(() => {
    if (next.current === null) return;
    const ids = next.current;
    next.current = null;
    if (document.activeElement !== null && document.activeElement !== document.body) return;
    ids.map((id) => document.getElementById(id)).find((control) => control !== null)?.focus();
  });
  return useCallback((...ids: string[]) => { next.current = ids; }, []);
}
