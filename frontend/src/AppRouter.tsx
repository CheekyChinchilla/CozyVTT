import { useContext, useMemo, type ReactNode } from 'react';
import { BrowserRouter, UNSAFE_NavigationContext as NavigationContext, parsePath, type Navigator, type To } from 'react-router';
import { onSheetEntry } from '@/components/campaign/compact/sheetHistory';
import { leavePageWith } from '@/services/pageLeave';

/** Whether `to` is the page the browser is on, such as a change to its search alone. */
function isThisPage(to: To): boolean {
  const { pathname } = typeof to === 'string' ? parsePath(to) : to;
  return !pathname || pathname === window.location.pathname;
}

/**
 * The router's own way of moving, asking whatever holds work on the page
 * first (services/pageLeave.ts). A move from a sheet's or a dialog's history
 * entry takes its place, so Back from the next page comes straight back.
 */
function askingFirst(navigator: Navigator): Navigator {
  return {
    createHref: navigator.createHref,
    createURL: navigator.createURL,
    encodeLocation: navigator.encodeLocation,
    push: (to, state, options) => {
      if (isThisPage(to)) navigator.push(to, state, options);
      else leavePageWith(() => (onSheetEntry() ? navigator.replace : navigator.push)(to, state, options));
    },
    replace: (to, state, options) => {
      if (isThisPage(to)) navigator.replace(to, state, options);
      else leavePageWith(() => navigator.replace(to, state, options));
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
