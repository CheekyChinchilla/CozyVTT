// ============================================
// The keys of a small menu
//
// `useSmallMenu` is for one drawn beside the button that opens it, over what
// is below: a card's actions, a list of modes, a sheet's colours. Escape
// closes it with the keyboard back on its button, and Tab past either end
// closes it, where it stayed open over the page with the keyboard gone from
// it. A choice that closes it puts the keyboard back on the button as well:
// the item that had it is gone.
//
// `useMenuOnBody` is for one drawn on the body (components/ui/FloatingLayer),
// which Tab would reach only after everything on the page, and leave for the
// browser's own controls. Tab from the page goes into it, and Tab past either
// end leaves it for where it was opened from.
//
// In both the arrow keys go through the items, round the ends, and Home and
// End to the first and the last.
// ============================================

import { useEffect, useEffectEvent, useLayoutEffect, useRef, type RefObject } from 'react';
import { isAnyTrapOpen } from '@/hooks/useFocusTrap';
import { ARROW_STEPS } from '@/utils/tabKeys';

/** An input the arrows do nothing in: any other, such as a slider or a text box, keeps them. */
const ARROWS_FREE = 'input:is([type="checkbox"], [type="color"])';
const ITEMS = `:is(button, ${ARROWS_FREE}):not(:disabled)`;

/**
 * Moves the keyboard from one of a menu's items to another by the key
 * pressed: an arrow, Home or End, and from the menu's button (`opener`) into
 * it by Down and Up. The press is used up, so the map does not also hear it.
 * Any other key, and a control with a use of its own for the arrows, is left.
 */
export function moveInMenu(e: KeyboardEvent, menu: HTMLElement | null, opener: HTMLElement | null = null): void {
  if (menu === null || e.defaultPrevented || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
  const items = [...menu.querySelectorAll<HTMLElement>(ITEMS)];
  const at = items.findIndex((item) => item === document.activeElement);
  const fromOpener = at < 0 && opener !== null && opener === document.activeElement;
  if (items.length === 0 || (at < 0 && !fromOpener)) return;
  const step = ARROW_STEPS[e.key];
  let next: number;
  if (fromOpener) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    next = e.key === 'ArrowDown' ? 0 : items.length - 1;
  } else if (step !== undefined) next = (at + step + items.length) % items.length;
  else if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = items.length - 1;
  else return;
  e.preventDefault();
  e.stopPropagation();
  items[next].focus();
}

const nowhere = () => document.activeElement === null || document.activeElement === document.body;

/** The small menus open now, each with the button that opened it. */
const openMenus = new Map<HTMLElement, HTMLElement>();

/** The button that opened the small menu an item is in, or null for a control in none. */
export function openerOfMenu(item: Element): HTMLElement | null {
  return [...openMenus].find(([menu]) => menu.contains(item))?.[1] ?? null;
}

export interface SmallMenu {
  open: boolean;
  menuRef: RefObject<HTMLElement | null>;
  /** The button that opens it. */
  openerRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}

export function useSmallMenu({ open, menuRef, openerRef, onClose }: SmallMenu): void {
  const close = useEffectEvent(() => onClose());

  // Whether the menu has had the keyboard, and has not lost it to the browser.
  const heldRef = useRef(false);

  // With the item that had the keyboard gone, it is on the button before a
  // dialog round the menu looks for a focus that is lost.
  useLayoutEffect(() => {
    if (!open) return;
    const opener = openerRef.current;
    return () => { if (heldRef.current && nowhere()) opener?.focus({ preventScroll: true }); };
  }, [open, openerRef]);

  useEffect(() => {
    if (!open) return;
    const [menu, opener] = [menuRef.current, openerRef.current];
    const inMenu = (el: EventTarget | null) => el instanceof Node && menu !== null && menu.contains(el);
    const ours = (el: EventTarget | null) => inMenu(el) || (el instanceof Node && opener !== null && opener.contains(el));
    /** Whether a Tab is moving the keyboard now. */
    let byTab = false;
    heldRef.current = inMenu(document.activeElement);
    if (menu !== null && opener !== null) openMenus.set(menu, opener);

    // Heard before the page's own keys: a dialog the menu is in would
    // otherwise close on the same press.
    const onKey = (e: KeyboardEvent) => {
      byTab = e.key === 'Tab';
      moveInMenu(e, menu, opener);
      if (e.key !== 'Escape' || e.isComposing || !(ours(document.activeElement) || nowhere())) return;
      e.preventDefault();
      e.stopPropagation();
      opener?.focus({ preventScroll: true });
      close();
    };
    const onPress = () => { byTab = false; };
    const onFocus = (e: FocusEvent) => {
      if (inMenu(e.target)) heldRef.current = true;
      else if (byTab && !ours(e.target) && ours(e.relatedTarget)) close();
      byTab = false;
    };
    // Tab past the last stop of the page goes to the browser's own controls,
    // and no element of the page takes the focus.
    const onBlur = (e: FocusEvent) => {
      if (!byTab || e.relatedTarget !== null || !ours(e.target)) return;
      heldRef.current = false;
      close();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPress, true);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', onBlur);
    return () => {
      if (menu !== null) openMenus.delete(menu);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPress, true);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', onBlur);
      if (heldRef.current && (nowhere() || inMenu(document.activeElement))) opener?.focus({ preventScroll: true });
    };
  }, [open, menuRef, openerRef]);
}

export interface MenuOnBody {
  open: boolean;
  menuRef: RefObject<HTMLElement | null>;
  /** Closes it, putting the keyboard back where it was opened from if it is in the menu. */
  onLeave: () => void;
}

export function useMenuOnBody({ open, menuRef, onLeave }: MenuOnBody): void {
  const leave = useEffectEvent(() => onLeave());

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // A dialog opened over it has the key.
      if (e.key !== 'Tab' || e.defaultPrevented || isAnyTrapOpen()) return;
      const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
      const at = items.findIndex((item) => item === document.activeElement);
      const outside = at < 0;
      if (outside && !e.shiftKey && items.length > 0) {
        e.preventDefault();
        items[0].focus();
        return;
      }
      if (!outside && at !== (e.shiftKey ? 0 : items.length - 1)) return;
      // Forward, the browser goes on from where the menu was opened; back
      // from the first item, the keyboard stays there.
      if (!outside && e.shiftKey) e.preventDefault();
      leave();
    };
    // Before the map's own keys, which move a token by the arrows.
    const onArrow = (e: KeyboardEvent) => moveInMenu(e, menuRef.current);
    document.addEventListener('keydown', onArrow, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onArrow, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, menuRef]);
}
