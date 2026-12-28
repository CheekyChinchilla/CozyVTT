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
// ============================================

import { useEffect, useEffectEvent, type RefObject } from 'react';
import { isAnyTrapOpen } from '@/hooks/useFocusTrap';

export interface SmallMenu {
  open: boolean;
  menuRef: RefObject<HTMLElement | null>;
  /** The button that opens it. */
  openerRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}

export function useSmallMenu({ open, menuRef, openerRef, onClose }: SmallMenu): void {
  const close = useEffectEvent(() => onClose());

  useEffect(() => {
    if (!open) return;
    const [menu, opener] = [menuRef.current, openerRef.current];
    const inMenu = (el: EventTarget | null) => el instanceof Node && menu !== null && menu.contains(el);
    const ours = (el: EventTarget | null) => inMenu(el) || (el instanceof Node && opener !== null && opener.contains(el));
    const nowhere = () => document.activeElement === null || document.activeElement === document.body;
    /** Whether the menu has had the keyboard, and whether the last key was Tab. */
    let [entered, byTab] = [inMenu(document.activeElement), false];

    // Heard before the page's own keys: a dialog the menu is in would
    // otherwise close on the same press.
    const onKey = (e: KeyboardEvent) => {
      byTab = e.key === 'Tab';
      if (e.key !== 'Escape' || e.isComposing || !(ours(document.activeElement) || nowhere())) return;
      e.preventDefault();
      e.stopPropagation();
      opener?.focus({ preventScroll: true });
      close();
    };
    const onPress = () => { byTab = false; };
    const onFocus = (e: FocusEvent) => {
      if (inMenu(e.target)) entered = true;
      else if (byTab && !ours(e.target) && ours(e.relatedTarget)) close();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPress, true);
    document.addEventListener('focusin', onFocus);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPress, true);
      document.removeEventListener('focusin', onFocus);
      if (entered && (nowhere() || inMenu(document.activeElement))) opener?.focus({ preventScroll: true });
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
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, menuRef]);
}
