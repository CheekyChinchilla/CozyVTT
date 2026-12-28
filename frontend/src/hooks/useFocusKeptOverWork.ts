import { useEffect } from 'react';

/**
 * Gives the keyboard back to a control that turned itself off while it worked
 * (Duplicate, Roll, a Save). A browser drops the focus from a control as it is
 * turned off, and leaves it on nothing when it is on again.
 *
 * For the app as a whole, once: it watches every control of the page. The
 * focus goes back only to the control that lost it this way, once it is on
 * again, and only if nothing else has been focused or pressed since.
 */
export function useFocusKeptOverWork(): void {
  useEffect(() => {
    /** What has the focus, or had it as it was turned off. */
    let held: HTMLElement | null = null;
    const isOff = (el: HTMLElement) => el.matches(':disabled');
    const nowhere = () => document.activeElement === null || document.activeElement === document.body;

    const onFocus = (e: FocusEvent) => { held = e.target instanceof HTMLElement ? e.target : null; };
    // A browser may say that a control turned off has lost the focus. Any other loss is the user's.
    const onBlur = () => { if (held !== null && !isOff(held)) held = null; };
    const onPress = (e: PointerEvent) => {
      if (held !== null && isOff(held) && !(e.target instanceof Node && held.contains(e.target))) held = null;
    };
    const observer = new MutationObserver(() => {
      if (held === null || isOff(held)) return;
      if (!held.isConnected) held = null;
      else if (nowhere()) held.focus({ preventScroll: true });
    });
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', onBlur);
    document.addEventListener('pointerdown', onPress, true);
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['disabled'] });
    return () => {
      observer.disconnect();
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', onBlur);
      document.removeEventListener('pointerdown', onPress, true);
    };
  }, []);
}
