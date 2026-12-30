import { useEffect } from 'react';
import { isFocusOnNothing, isShown } from '@/utils/focusLost';

/** Long enough for a component that places the focus itself to have done so. */
const SETTLE_MS = 50;

const canHaveFocus = (element: Element) => element.isConnected && !element.matches(':disabled') && isShown(element);

/** An element with all that it is in, the nearest first. */
const withParents = (element: Element | null): Element[] => (element ? [element, ...withParents(element.parentElement)] : []);

/**
 * Puts the focus somewhere near once the control that had it has left the
 * page, or its own press has turned it off, where the component says nothing:
 * on what came in its place, the row beside the one that went, or what it was
 * in, or else the window on top or the page's main part. A screen reader stays
 * there, and Tab goes on from there.
 *
 * For the app as a whole, once. Another page places the focus itself
 * (useFocusOnArrival).
 */
export function useFocusFallback(): void {
  useEffect(() => {
    let last: { control: Element; path: string } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const onFocus = ({ target }: FocusEvent) => { last = target instanceof Element ? { control: target, path: window.location.pathname } : null; };
    // Taken off a control that could keep it, by a press on the page: that is meant. One that is fading out could not.
    const onBlur = () => queueMicrotask(() => { if (last && canHaveFocus(last.control) && isFocusOnNothing()) last = null; });

    const observer = new MutationObserver((changes) => {
      if (last === null || (last.control.isConnected && !last.control.matches('button:disabled'))) return;
      const lost = last;
      const { control, path } = lost;
      // A browser takes the focus off a button that is off only as it next draws.
      const isElsewhere = () => !isFocusOnNothing() && document.activeElement !== control;
      if (isElsewhere()) return;
      last = null;
      const change = changes.find(({ removedNodes }) => [...removedNodes].some((node) => node.contains(control)));
      const went = [...(change?.removedNodes ?? [])].find((node) => node.contains(control));
      const came = changes.find(({ target, previousSibling, addedNodes }) => target === change?.target && previousSibling === change.previousSibling && addedNodes.length > 0)?.addedNodes[0];
      // Never a control, which a key held down would press.
      const inPlace = came instanceof HTMLElement && came.tabIndex < 0 ? [came] : [];
      const beside = [change?.nextSibling, change?.previousSibling].filter((node) => went !== control && node?.nodeName === went?.nodeName);
      const around = withParents(change?.target instanceof Element ? change.target : control.parentElement);
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (isElsewhere() || window.location.pathname !== path) return;
        if (canHaveFocus(control)) last = lost;
        const near = [control, ...(came ? inPlace : beside), ...around].find((node): node is HTMLElement => node instanceof HTMLElement && node.closest('main, aside, [role="dialog"]') !== null && canHaveFocus(node));
        const place = near ?? [...document.querySelectorAll<HTMLElement>('main, [role="dialog"]')].filter(isShown).pop();
        if (place && place.tabIndex < 0) place.tabIndex = -1;
        place?.focus({ preventScroll: true });
      }, SETTLE_MS);
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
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
