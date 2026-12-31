import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { isFocusOnNothing } from '@/utils/focusLost';

/** A held Enter presses again whatever has the focus next. */
const ignoreRepeats = (event: KeyboardEvent) => { if (event.repeat) event.preventDefault(); };

/**
 * After a Load more, puts the keyboard on the first row it brought: the button
 * is past them all, or gone. A keyboard that is somewhere else stays there,
 * such as in a search box that kept it through the press. Give `listRef` to the
 * element the `rows` are children of, and call `loadingMore` with the button as
 * it is pressed.
 */
export function useFocusFirstLoaded(rows: number): { listRef: RefObject<HTMLDivElement | null>; loadingMore: (button: Element) => void } {
  const listRef = useRef<HTMLDivElement>(null);
  const pressed = useRef<{ rows: number; button: Element } | null>(null);
  useEffect(() => {
    const from = pressed.current;
    if (from === null || rows <= from.rows) return;
    pressed.current = null;
    const row = listRef.current?.children[from.rows];
    const first = row?.matches('button') ? row : row?.querySelector('button');
    if (!(first instanceof HTMLElement) || !(isFocusOnNothing() || document.activeElement === from.button)) return;
    first.addEventListener('keydown', ignoreRepeats);
    first.focus({ preventScroll: true });
  }, [rows]);
  const loadingMore = useCallback((button: Element) => { pressed.current = { rows, button }; }, [rows]);
  return { listRef, loadingMore };
}
