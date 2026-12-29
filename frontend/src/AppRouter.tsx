import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BrowserRouter, UNSAFE_NavigationContext as NavigationContext, createPath, parsePath, useLocation, type Navigator, type To } from 'react-router';
import { offTheSheetEntry, onSheetEntry } from '@/components/campaign/compact/sheetHistory';
import { forgetGonePage, isPageGone } from '@/services/gonePage';
import { isMovePending, rememberMove } from '@/services/movedByApp';
import { beginLoadingAway, leavePageWith } from '@/services/pageLeave';
import { reloadPage } from '@/services/pageLoad';
import { cameByBackOrForward, cameByForward, pageAt, placeInTab } from '@/services/tabHistory';

/** Where a person goes from a page that is gone with nothing of the app's before it. */
const HOME = '/dashboard';

const pathOf = (to: To): string | undefined => (typeof to === 'string' ? parsePath(to) : to).pathname;

/** Whether `to` is the page the browser is on, such as a change to its search alone. */
function isThisPage(to: To): boolean {
  const pathname = pathOf(to);
  return !pathname || pathname === window.location.pathname;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** The page one Back away from this one, where a move in the app came from it. The router keeps a move's state under `usr`. */
function pageBeneath(): string | undefined {
  const entry: unknown = window.history.state;
  const state = isObject(entry) ? entry.usr : undefined;
  return isObject(state) && typeof state.cameFrom === 'string' ? state.cameFrom : undefined;
}

const cameFrom = (state: unknown, page: string | undefined): unknown =>
  page === undefined || (state != null && !isObject(state)) ? state : { ...state, cameFrom: page };

/** How far along the history, by `step` at a time, the nearest page is that is not gone. */
function nearest(step: 1 | -1): { delta: number; address: string; sameDocument: boolean } | undefined {
  let delta: number = step;
  let page = pageAt(delta);
  while (page && isPageGone(page.path)) {
    delta += step;
    page = pageAt(delta);
  }
  return page && { delta, address: page.address, sameDocument: page.sameDocument };
}

/** Goes `delta` entries along, with what the person was told where that loads a page. */
function travel(navigator: Navigator, delta: number, sameDocument: boolean): void {
  if (!sameDocument) {
    rememberMove();
    beginLoadingAway();
  }
  navigator.go(delta);
}

/**
 * The router's own way of moving, asking whatever holds work on the page
 * first (services/pageLeave.ts). A move from a sheet's or a dialog's history
 * entry takes its place, so Back from the next page comes straight back.
 *
 * A move that is to leave nothing of the page behind, as every redirect of
 * the app's own is and any move from a page that is gone
 * (services/gonePage.ts), takes that page's place. Where the page beneath is
 * the one it is to, it goes back to it instead, so that the page is not there
 * twice and one Back from it is the page before both.
 */
function askingFirst(navigator: Navigator): Navigator {
  /** Where a redirect is going back to, until it is there: drawn again meanwhile, it would go back once more. */
  let goingBackTo: string | undefined;
  const inPlace = (to: To, state: unknown, options: Parameters<Navigator['push']>[2]) => {
    const address = createPath(typeof to === 'string' ? parsePath(to) : to);
    if (goingBackTo === address) return;
    // The browser's list knows the pages before a full load too (services/tabHistory.ts).
    const beneath = pageAt(-1) ? nearest(-1) : { delta: -1, address: pageBeneath(), sameDocument: true };
    if (beneath?.address !== address) {
      navigator.replace(to, cameFrom(state, pageBeneath()), options);
      return;
    }
    goingBackTo = address;
    const arrived = () => { goingBackTo = undefined; };
    window.addEventListener('popstate', arrived, { once: true, capture: true });
    window.addEventListener('pageshow', arrived, { once: true });
    travel(navigator, beneath.delta, beneath.sameDocument);
  };
  const leave = (to: To, state: unknown, options: Parameters<Navigator['push']>[2], how: 'push' | 'replace') => leavePageWith(() => {
    const pathname = pathOf(to);
    if (pathname) forgetGonePage(pathname);
    if (isPageGone()) offTheSheetEntry(() => inPlace(to, state, options));
    // Beneath a sheet's entry is the page's own.
    else if (onSheetEntry()) navigator.replace(to, cameFrom(state, window.location.pathname), options);
    else if (how === 'push') navigator.push(to, cameFrom(state, window.location.pathname), options);
    else inPlace(to, state, options);
  });
  return {
    createHref: navigator.createHref,
    createURL: navigator.createURL,
    encodeLocation: navigator.encodeLocation,
    push: (to, state, options) => {
      if (isThisPage(to)) navigator.push(to, cameFrom(state, window.location.pathname), options);
      else leave(to, state, options, 'push');
    },
    replace: (to, state, options) => {
      if (isThisPage(to)) navigator.replace(to, cameFrom(state, pageBeneath()), options);
      else leave(to, state, options, 'replace');
    },
    go: (delta) => leavePageWith(() => navigator.go(delta)),
  };
}

/**
 * On past a page that is gone, which Back or Forward has come to: the same
 * way, or back again where Forward has nothing after it. With nothing of the
 * app's before it, the dashboard takes its place.
 */
function passOver(navigator: Navigator, forward: boolean): void {
  const next = (forward ? nearest(1) : undefined) ?? nearest(-1);
  if (next) travel(navigator, next.delta, next.sameDocument);
  else navigator.replace(HOME);
}

/**
 * Keeps Back and Forward from opening a page that is gone, which may be
 * further back in the history as well: it was drawn, refused, and left again
 * for the dashboard. Only where the browser lists the tab's pages, since a
 * step past one that is not the app's would leave the app.
 */
function PassOverGonePages({ navigator }: { navigator: Navigator }) {
  const { pathname, key } = useLocation();
  const at = useRef({ pathname, place: placeInTab() });
  useLayoutEffect(() => { at.current = { pathname, place: placeInTab() }; }, [pathname, key]);
  useLayoutEffect(() => {
    const onTravel = (event: PopStateEvent) => {
      const place = placeInTab();
      if (place === undefined || window.location.pathname === at.current.pathname || !isPageGone()) return;
      // Neither the router nor an open sheet hears of it.
      event.stopImmediatePropagation();
      passOver(navigator, at.current.place !== undefined && place > at.current.place);
    };
    const onShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      if (isPageGone() && placeInTab() !== undefined) passOver(navigator, cameByForward());
      // Kept by the browser as it was, before what the person is to be told.
      else if (isMovePending()) reloadPage();
    };
    window.addEventListener('popstate', onTravel, true);
    window.addEventListener('pageshow', onShow);
    return () => {
      window.removeEventListener('popstate', onTravel, true);
      window.removeEventListener('pageshow', onShow);
    };
  }, [navigator]);
  return null;
}

/** The page the browser loaded by Back or Forward, where it is gone. One opened by its address is asked for afresh. */
function loadedGonePage(): string | null {
  if (cameByBackOrForward() && placeInTab() !== undefined) return isPageGone() ? window.location.pathname : null;
  forgetGonePage();
  return null;
}

/**
 * Every link, redirect and `navigate` moves by the navigator in this context,
 * so asking here leaves no way out of a page that does not ask. A
 * BrowserRouter has no blocker of its own (useBlocker needs a data router).
 */
function AskBeforeLeaving({ children }: { children: ReactNode }) {
  const router = useContext(NavigationContext);
  const asking = useMemo(() => ({ ...router, navigator: askingFirst(router.navigator) }), [router]);
  const [loadedGone] = useState(loadedGonePage);
  // Once the router itself listens, which it does after its children.
  useEffect(() => {
    if (loadedGone !== null) passOver(router.navigator, cameByForward());
  }, [loadedGone, router]);
  const { pathname } = useLocation();
  return (
    <NavigationContext value={asking}>
      <PassOverGonePages navigator={router.navigator} />
      {!(pathname === loadedGone && isPageGone(pathname)) && children}
    </NavigationContext>
  );
}

/**
 * The router the app runs in.
 *
 * React Router 7 and later wrap each move between pages in a React
 * transition unless told not to. Code that changes state and then navigates,
 * such as signing out and then opening the sign-in page, would then render
 * once more at the old address with the new state: the profile page with no
 * one signed in, which sends the browser to sign in with a return address
 * that replaces the move. Turning transitions off keeps moves as React Router
 * 6 made them: the new page renders at once, and a page still loading shows
 * the spinner.
 */
export default function AppRouter({ children }: { children: ReactNode }) {
  return (
    <BrowserRouter useTransitions={false}>
      <AskBeforeLeaving>{children}</AskBeforeLeaving>
    </BrowserRouter>
  );
}
