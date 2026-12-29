import { useEffect } from 'react';
import { requestsOpen } from '@/services/requestsOpen';
import { besideOff } from '@/utils/focusBeside';
import { isFocusOnNothing } from '@/utils/focusLost';

/** How long a control is off, with nothing asked of the server, before it counts as off for good. */
const SETTLE_MS = 100;

/**
 * Keeps the keyboard near a control that turned itself off. A browser drops
 * the focus from a control as it is turned off, and leaves it on nothing.
 *
 * - One that is off while it works (Duplicate, Roll, a Save) has the focus
 *   again once it is on.
 * - One that stays off, as its press left it nothing more to do (the last
 *   Undo, Zoom In at the nearest, Save with all saved, an Add as the list is
 *   full), passes it on once no request is open and no key is down: to its
 *   counterpart or the heading over it (`besideOff`). It takes it back if it
 *   turns on after all, unless a key or the pointer was pressed since.
 *
 * For the app as a whole, once: it watches every control of the page, and
 * acts only while the focus is on nothing.
 */
export function useFocusKeptOverWork(): void {
  useEffect(() => {
    /** What has the focus, or had it as it was turned off. */
    let held: HTMLElement | null = null;
    /** What has the focus in place of `held`, which is off. */
    let standIn: HTMLElement | null = null;
    /** A key down, which a held Enter would press again on whatever has the focus next. */
    let keyIsDown = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const isOff = (el: HTMLElement) => el.matches(':disabled');
    const letGo = () => {
      held = null;
      standIn = null;
      clearTimeout(timer);
    };

    const passOn = () => {
      if (held === null || standIn !== null || !held.isConnected || !isOff(held) || !isFocusOnNothing()) return;
      if (requestsOpen() > 0 || keyIsDown) {
        passOnSoon();
        return;
      }
      standIn = besideOff(held);
      standIn?.focus({ preventScroll: true });
    };
    const passOnSoon = () => {
      clearTimeout(timer);
      timer = setTimeout(passOn, SETTLE_MS);
    };

    const onFocus = (e: FocusEvent) => {
      if (standIn !== null && e.target === standIn) return;
      letGo();
      held = e.target instanceof HTMLElement ? e.target : null;
    };
    // A browser may say that a control turned off has lost the focus. Any other loss is the user's.
    const onBlur = () => { if (held !== null && !isOff(held)) letGo(); };
    const onPress = (e: PointerEvent) => {
      keyIsDown = false;
      if (standIn !== null || (held !== null && isOff(held) && !(e.target instanceof Node && held.contains(e.target)))) letGo();
    };
    const onKeyDown = () => {
      keyIsDown = true;
      if (standIn === null) return;
      // The user goes on from there: it is what has the focus now.
      const from = standIn;
      letGo();
      held = from;
    };
    const onKeyUp = () => { keyIsDown = false; };
    const observer = new MutationObserver(() => {
      if (held === null) return;
      if (!held.isConnected) letGo();
      else if (isOff(held)) passOnSoon();
      else if (isFocusOnNothing() || (standIn !== null && document.activeElement === standIn)) {
        const back = held;
        letGo();
        back.focus({ preventScroll: true });
      }
    });
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', onBlur);
    document.addEventListener('pointerdown', onPress, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('keyup', onKeyUp, true);
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['disabled'] });
    return () => {
      letGo();
      observer.disconnect();
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', onBlur);
      document.removeEventListener('pointerdown', onPress, true);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('keyup', onKeyUp, true);
    };
  }, []);
}
