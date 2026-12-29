// ============================================
// A page whose campaign is gone for the person on it
//
// Removed from a campaign, left it, or its campaign deleted: Back must not
// lead to it again. Whoever learns of it says so here, and the app's router
// (AppRouter.tsx) puts the next page in its place, whichever way it is left.
// ============================================

let gone: string | null = null;

/** The page the browser is on can no longer be used. */
export function markPageGone(): void {
  gone = window.location.pathname;
}

/** The page is being read again, so whether it can be used is not known. */
export function forgetGonePage(): void {
  gone = null;
}

/** Whether the page being left is one of these. Asked once for each: the next page is not. */
export function takeGonePage(): boolean {
  const isGone = gone === window.location.pathname;
  gone = null;
  return isGone;
}
