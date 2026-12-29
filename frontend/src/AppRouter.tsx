import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BrowserRouter, UNSAFE_NavigationContext as NavigationContext, parsePath, useLocation, type Navigator, type To } from 'react-router';
import { isSheetsMove, offTheSheetEntry, onSheetEntry } from '@/components/campaign/compact/sheetHistory';
import { forgetGonePage, isPageGone, pageOf } from '@/services/gonePage';
import { isMovePending } from '@/services/movedByApp';
import { leavePageWith } from '@/services/pageLeave';
import { reloadPage } from '@/services/pageLoad';
import { endPress, forgetKeptPress, isPassedOver, land, landByMove, isLeft, landByRedirect, pressThatLoaded, startPage, touchPage, type Landing, type Press } from '@/services/passOver';
import { notePage, placeInTab } from '@/services/tabHistory';

/** Where a person goes from a page that is gone with nothing of the app's before it. */
const HOME = '/dashboard';

/** Longer than a page passed over takes to give way to the next. */
const STOPPED_MS = 5000;

const pathOf = (to: To): string | undefined => (typeof to === 'string' ? parsePath(to) : to).pathname;

/** Whether `to` is the page the browser is on, such as a change to its search alone. */
function isThisPage(to: To): boolean {
  const pathname = pathOf(to);
  return !pathname || pathname === window.location.pathname;
}

type Move = Parameters<Navigator['push']>;

/** A redirect of the app's own takes the page's place, unless the Back or Forward that led to the page goes on instead. */
function redirect(navigator: Navigator, ...[to, state, options]: Move): void {
  const pathname = pathOf(to) ?? window.location.pathname;
  const landing = landByRedirect(pathname);
  if (landing === 'passed') return;
  if (landing === 'replaced') {
    redirect(navigator, HOME);
    return;
  }
  forgetGonePage(pathname);
  navigator.replace(to, state, options);
  notePage();
}

/**
 * The router's own way of moving, asking whatever holds work on the page
 * first (services/pageLeave.ts). A move from a sheet's or a dialog's history
 * entry takes its place, so Back from the next page comes straight back, and
 * so does one from a page that is gone (services/gonePage.ts).
 */
function askingFirst(navigator: Navigator): Navigator {
  const put = (...[to, state, options]: Move) => {
    navigator.replace(to, state, options);
    notePage();
  };
  const leave = (...[to, state, options]: Move) => {
    const pathname = pathOf(to);
    if (pathname) forgetGonePage(pathname);
    endPress();
    if (isPageGone()) offTheSheetEntry(() => put(to, state, options));
    else if (onSheetEntry()) put(to, state, options);
    else {
      navigator.push(to, state, options);
      notePage(true);
    }
  };
  const sendOn = (...[to, state, options]: Move) => {
    if (isPageGone()) offTheSheetEntry(() => redirect(navigator, to, state, options));
    else redirect(navigator, to, state, options);
  };
  return {
    createHref: navigator.createHref,
    createURL: navigator.createURL,
    encodeLocation: navigator.encodeLocation,
    push: (...move) => {
      if (!isThisPage(move[0])) leavePageWith(() => leave(...move));
      else {
        navigator.push(...move);
        notePage(true);
      }
    },
    replace: (...move) => {
      if (isThisPage(move[0])) put(...move);
      else leavePageWith(() => sendOn(...move));
    },
    go: (delta) => leavePageWith(() => navigator.go(delta)),
  };
}

/** Does what services/passOver.ts makes of the entry Back or Forward has come to, and says whether the page there is shown. */
function settle(navigator: Navigator, landing: Landing): boolean {
  if (landing === 'replaced') redirect(navigator, HOME);
  return landing === 'shown';
}

/** Keeps Back and Forward from showing the same page again, or one that is gone (services/passOver.ts). */
function PassOver({ navigator, onTravelled }: { navigator: Navigator; onTravelled: () => void }) {
  const { pathname, key } = useLocation();
  const at = useRef({ pathname, place: placeInTab() });
  useLayoutEffect(() => { at.current = { pathname, place: placeInTab() }; }, [pathname, key]);
  useLayoutEffect(() => {
    const onTravel = (event: PopStateEvent) => {
      const { pathname: left, place } = at.current;
      at.current.place = placeInTab();
      // Off a sheet's own entry, which only closes the sheet.
      if (isSheetsMove() && pageOf(window.location.pathname) === pageOf(left)) return;
      // Where the page is not shown, neither the router nor an open sheet hears of it.
      if (settle(navigator, landByMove(left, place))) onTravelled();
      else event.stopImmediatePropagation();
    };
    const onShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      const press = pressThatLoaded(true);
      forgetKeptPress();
      startPage(press);
      // Kept by the browser as it was, before what the person is to be told.
      if ((!press || settle(navigator, land(press))) && isMovePending()) reloadPage();
    };
    window.addEventListener('popstate', onTravel, true);
    window.addEventListener('pageshow', onShow);
    window.addEventListener('pagehide', isLeft);
    const PRESSES = ['pointerdown', 'keydown', 'click'] as const;
    for (const press of PRESSES) window.addEventListener(press, touchPage, true);
    return () => {
      window.removeEventListener('popstate', onTravel, true);
      window.removeEventListener('pageshow', onShow);
      window.removeEventListener('pagehide', isLeft);
      for (const press of PRESSES) window.removeEventListener(press, touchPage, true);
    };
  }, [navigator, onTravelled]);
  return null;
}

/** The press of Back or Forward that loaded the page. One opened by its address is asked for afresh. */
function pageLoads(): Press | null {
  const press = pressThatLoaded();
  if (press === null) forgetGonePage();
  startPage(press);
  return press;
}

/**
 * Every link, redirect and `navigate` moves by the navigator in this context,
 * so asking here leaves no way out of a page that does not ask. A
 * BrowserRouter has no blocker of its own (useBlocker needs a data router).
 */
function AskBeforeLeaving({ children }: { children: ReactNode }) {
  const router = useContext(NavigationContext);
  const [press] = useState(pageLoads);
  const { key } = useLocation();
  const [loadedAt] = useState(key);
  // A page to be passed over is not drawn, and draws once the press has come to rest on it after all.
  const [rests, setRests] = useState(() => press === null || !isPassedOver(press));
  // A redirect that gave way to the press has the same place to send the person
  // on to from the next entry, such as the page again with a sheet's entry on
  // it: it is drawn already, and only a navigator it has not used makes it act.
  const [travels, setTravels] = useState(0);
  const onTravelled = useCallback(() => {
    setTravels((times) => times + 1);
    setRests(true);
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new one for each travel
  const asking = useMemo(() => ({ ...router, navigator: askingFirst(router.navigator) }), [router, travels]);
  // Before a redirect of the page's own, which may have the press kept again.
  useLayoutEffect(forgetKeptPress, []);
  // Once the router itself listens, which it does after its children.
  useEffect(() => {
    if (press === null || rests) return undefined;
    if (settle(router.navigator, land(press))) {
      setRests(true);
      return undefined;
    }
    // Stopped by the person on its way on, it would stay empty.
    const timer = setTimeout(setRests, STOPPED_MS, true);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the page is loaded
  }, []);
  return (
    <NavigationContext value={asking}>
      <PassOver navigator={router.navigator} onTravelled={onTravelled} />
      {(rests || key !== loadedAt) && children}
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
