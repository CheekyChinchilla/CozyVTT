import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { takeLoadedByApp } from '@/services/pageLoad';
import { isFocusOnNothing, isShown } from '@/utils/focusLost';

/** Long enough for a page that places the focus itself to have done so as it is drawn. */
const SETTLE_MS = 50;

/**
 * Puts the keyboard on the title of a page the person arrives at.
 *
 * A move between pages in the app takes away the control that had the focus,
 * and leaves it on nothing: a screen reader said nothing of the new page, and
 * the next Tab started from the top of the browser's own. It is so for a page
 * changed for the person (removed from a campaign, an address they may not
 * open) as for a link they pressed, so one rule serves both: the focus goes to
 * the page's h1 as soon as it is drawn.
 *
 * Nothing moves where the new page, or a window over it, has the focus
 * already, once a key or the pointer is pressed, or on the page the browser
 * loaded, which it starts at its top itself. A page the app sent the person on
 * to is another, whether or not the one they asked for was ever drawn, and by
 * a full load too.
 */
export function useFocusOnArrival(): void {
  const { pathname } = useLocation();
  const [loadedByApp] = useState(takeLoadedByApp);
  /** The page the browser loaded, until another is arrived at. */
  const loaded = useRef<string | null>(loadedByApp ? null : pathname);
  useEffect(() => {
    if (loaded.current === pathname) return undefined;
    loaded.current = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const title = () => [...document.querySelectorAll('h1')].find(isShown);
    const look = () => {
      if (timer !== undefined || !title()) return;
      timer = setTimeout(arrive, SETTLE_MS);
    };
    const observer = new MutationObserver(look);
    const stop = () => {
      observer.disconnect();
      clearTimeout(timer);
      document.removeEventListener('keydown', stop, true);
      document.removeEventListener('pointerdown', stop, true);
    };
    const arrive = () => {
      timer = undefined;
      const heading = title();
      // Drawn and gone again, as a loading page's may be.
      if (!heading) return;
      stop();
      const focused = document.activeElement;
      if (!(isFocusOnNothing() || (focused && !isShown(focused)))) return;
      if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    };
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
    document.addEventListener('keydown', stop, true);
    document.addEventListener('pointerdown', stop, true);
    look();
    return stop;
  }, [pathname]);
}
