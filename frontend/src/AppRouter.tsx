import { useContext, useMemo, type ReactNode } from 'react';
import { BrowserRouter, UNSAFE_NavigationContext as NavigationContext, parsePath, type Navigator } from 'react-router';
import { onSheetEntry } from '@/components/campaign/compact/sheetHistory';
import { leavePageWith } from '@/services/unsavedWork';

/**
 * The router's navigator, asking whatever holds work on the page before it is
 * left (services/unsavedWork.ts). A move made on a sheet's or a dialog's history
 * entry takes that entry's place, so Back from the next page comes straight back.
 */
function askingFirst(navigator: Navigator): Navigator {
  const move = (how: 'push' | 'replace'): Navigator['push'] => (to, state, options) => {
    const { pathname } = typeof to === 'string' ? parsePath(to) : to;
    // Only the page's own search or hash changes, so nothing is left.
    if (!pathname || pathname === window.location.pathname) navigator[how](to, state, options);
    else leavePageWith(() => navigator[onSheetEntry() ? 'replace' : how](to, state, options));
  };
  return {
    createHref: navigator.createHref,
    createURL: navigator.createURL,
    encodeLocation: navigator.encodeLocation,
    push: move('push'),
    replace: move('replace'),
    go: (delta) => leavePageWith(() => navigator.go(delta)),
  };
}

/**
 * Every link, redirect and `navigate` moves by the navigator in this context,
 * so asking here covers them all. A BrowserRouter has no blocker of its own
 * (useBlocker needs a data router).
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
