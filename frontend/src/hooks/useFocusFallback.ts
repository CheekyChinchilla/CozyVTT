import { useEffect } from 'react';
import { isFocusOnNothing, isShown } from '@/utils/focusLost';

/** Long enough for a component that places the focus itself to have done so. */
const SETTLE_MS = 50;

/**
 * Puts the focus somewhere near once the control that had it has left the
 * page, where the component that took it away says nothing: on the row beside
 * the one that went, or what it was in, or else the window on top or the
 * page's main part. A screen reader stays there, and Tab goes on from there.
 *
 * For the app as a whole, once. Another page places the focus itself
 * (useFocusOnArrival).
 */
export function useFocusFallback(): void {
  useEffect(() => {
    let last: { control: Element; path: string } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const onFocus = ({ target }: FocusEvent) => { last = target instanceof Element ? { control: target, path: window.location.pathname } : null; };
    // Taken off a control that stays, by a press on the page: that is meant.
    const onBlur = () => queueMicrotask(() => { if (last?.control.isConnected && isFocusOnNothing()) last = null; });

    const observer = new MutationObserver((changes) => {
      if (last === null || last.control.isConnected || !isFocusOnNothing()) return;
      const { control, path } = last;
      last = null;
      const change = changes.find(({ removedNodes }) => [...removedNodes].some((node) => node.contains(control)));
      const went = [...(change?.removedNodes ?? [])].find((node) => node.contains(control));
      const beside = [change?.nextSibling, change?.previousSibling].filter((node) => went !== control && node?.nodeName === went?.nodeName);
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!isFocusOnNothing() || window.location.pathname !== path) return;
        const near = [...beside, change?.target].find((node): node is HTMLElement => node instanceof HTMLElement && node.closest('main, [aria-modal="true"], aside') !== null && isShown(node));
        const place = near ?? [...document.querySelectorAll<HTMLElement>('main, [aria-modal="true"]')].filter(isShown).pop();
        if (place && !place.hasAttribute('tabindex')) place.tabIndex = -1;
        place?.focus({ preventScroll: true });
      }, SETTLE_MS);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', onBlur);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', onBlur);
    };
  }, []);
}
