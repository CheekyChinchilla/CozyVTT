/**
 * What the two Roll... menus share to keep their rows on their rolls while
 * the list changes under an open menu: the character menu follows its
 * character, and the creature menu holds the page's token and a number
 * changed in it, so rolls come and go while either is open.
 */

import { useCallback, useLayoutEffect, useRef, type FocusEvent, type RefObject } from 'react';

/**
 * A key for each of `items` that stays with it while the list changes around
 * it: its own name, and how many before it have the same name, so a row
 * keeps its roll when a different roll before it comes or goes. A row keyed
 * by its place would put the next roll under the button the focus is on.
 */
export function lastingKeys<T>(items: readonly T[], nameOf: (item: T) => string): string[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const name = nameOf(item);
    const before = seen.get(name) ?? 0;
    seen.set(name, before + 1);
    return `${name}\u0000${before}`;
  });
}

/**
 * Keeps the keyboard's focus inside a menu's dialog when the control that
 * held it goes, such as the row of a roll no longer listed: the focus would
 * otherwise fall to the page behind the dialog, out of its trap. It is put
 * on the dialog itself (which needs `tabIndex={-1}`), where Enter does
 * nothing, and not on a neighbouring roll. Returns the dialog's `onFocus`,
 * which notes the control that last took the focus.
 */
export function useFocusKeptInDialog(dialogRef: RefObject<HTMLElement | null>, active: boolean): (event: FocusEvent) => void {
  const lastFocused = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (active && dialog !== null && lost && lastFocused.current !== null && !lastFocused.current.isConnected) dialog.focus();
  });
  return useCallback((event: FocusEvent) => { lastFocused.current = event.target; }, []);
}
