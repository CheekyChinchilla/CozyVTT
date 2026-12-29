import { useCallback, useEffect, useEffectEvent, useState } from 'react';

/** Focuses the first of these that is on the page, unless something has the focus. */
function focusFirst(ids: string[]): void {
  if (document.activeElement !== null && document.activeElement !== document.body) return;
  ids.map((id) => document.getElementById(id)).find((control) => control !== null)?.focus();
}

/**
 * Where the keyboard goes when a press takes away the control it was on,
 * such as a panel's Close. Call what this answers in the handler that does
 * it, with the ids of controls to try in order: the first on the page has the
 * focus once the change is drawn, unless something else has it by then.
 *
 * Kept as state, so it is drawn together with the change. In a ref, the
 * effects of something drawn just before took it, with the control not there
 * yet, and the focus stayed on nothing.
 */
export function useFocusNext(): (...ids: string[]) => void {
  const [next, setNext] = useState<string[] | null>(null);
  useEffect(() => {
    if (next !== null) focusFirst(next);
  }, [next]);
  return useCallback((...ids: string[]) => { setNext(ids); }, []);
}

let backAt: string | null = null;

/** Before a page goes back to another: the part of that one which sent the user here has the keyboard on arriving. */
export function focusOnReturnTo(part: string): void {
  backAt = part;
}

/** In that part: the ids of its controls to try in order, as it is first drawn. */
export function useFocusOnReturn(part: string, ...ids: string[]): void {
  const arrive = useEffectEvent(() => {
    if (backAt !== part) return;
    backAt = null;
    focusFirst(ids);
  });
  useEffect(() => { arrive(); }, []);
}
