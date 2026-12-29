import { useContext, useMemo, type ReactNode } from 'react';
import { BrowserRouter, UNSAFE_NavigationContext as NavigationContext, parsePath, type Navigator, type To } from 'react-router';
import { offTheSheetEntry, onSheetEntry } from '@/components/campaign/compact/sheetHistory';
import { takeGonePage } from '@/services/gonePage';
import { leavePageWith } from '@/services/pageLeave';

/** Whether `to` is the page the browser is on, such as a change to its search alone. */
function isThisPage(to: To): boolean {
  const { pathname } = typeof to === 'string' ? parsePath(to) : to;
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

/** Whether `to` is the page at `path` and nothing more. */
const isPage = (to: To, path: string | undefined): boolean => {
  const { pathname, search, hash } = typeof to === 'string' ? parsePath(to) : to;
  return path !== undefined && pathname === path && !search && !hash;
};

/**
 * The router's own way of moving, asking whatever holds work on the page
 * first (services/pageLeave.ts). A move from a sheet's or a dialog's history
 * entry takes its place, so Back from the next page comes straight back. A
 * move from a page that is gone (services/gonePage.ts) takes that page's
 * place, or goes back to the page beneath where that is the one it is to, so
 * one Back from there is the page before both.
 */
function askingFirst(navigator: Navigator): Navigator {
  const leave = (to: To, state: unknown, options: Parameters<Navigator['push']>[2], how: 'push' | 'replace') => leavePageWith(() => {
    if (takeGonePage()) {
      offTheSheetEntry(() => {
        const beneath = pageBeneath();
        if (isPage(to, beneath)) navigator.go(-1);
        else navigator.replace(to, cameFrom(state, beneath), options);
      });
      return;
    }
    // Beneath a sheet's entry is the page's own.
    if (how === 'push' || onSheetEntry()) (onSheetEntry() ? navigator.replace : navigator.push)(to, cameFrom(state, window.location.pathname), options);
    else navigator.replace(to, cameFrom(state, pageBeneath()), options);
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
 * Every link, redirect and `navigate` moves by the navigator in this context,
 * so asking here leaves no way out of a page that does not ask. A
 * BrowserRouter has no blocker of its own (useBlocker needs a data router).
 */
function AskBeforeLeaving({ children }: { children: ReactNode }) {
  const router = useContext(NavigationContext);
  const asking = useMemo(() => ({ ...router, navigator: askingFirst(router.navigator) }), [router]);
  return <NavigationContext value={asking}>{children}</NavigationContext>;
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
