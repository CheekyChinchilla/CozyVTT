import type { KeyboardEvent, MouseEvent } from 'react';

/** The keys that open an element's menu: the menu key, and Shift+F10 where a keyboard has none. */
export const isMenuKey = (event: KeyboardEvent<Element>): boolean => event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10');

/** Where a menu opened from the keyboard goes, which gives no point of its own: under the element. */
export function pointUnder(element: Element): { clientX: number; clientY: number } {
  const box = element.getBoundingClientRect();
  return { clientX: box.left, clientY: box.bottom };
}

/**
 * Where a contextmenu event opens a menu, and whether the keyboard made it.
 * An event with no point is the keyboard's. A browser may send its menu key's
 * event with a point on the element, so a row that opens a menu answers the
 * key itself (`isMenuKey`), before that event comes.
 */
export function menuPoint(event: MouseEvent<Element>): { clientX: number; clientY: number; byKeyboard: boolean } {
  if (event.clientX === 0 && event.clientY === 0 && event.target instanceof Element) return { ...pointUnder(event.target), byKeyboard: true };
  return { clientX: event.clientX, clientY: event.clientY, byKeyboard: false };
}
