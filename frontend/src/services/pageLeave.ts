// ============================================
// Asking before the page is left
//
// The app's router (a BrowserRouter) has no way to hold a move to another
// page while something on it asks, so whatever holds work that leaving
// would lose registers here. The app's router (AppRouter.tsx) asks it before
// every move to another page, whichever link or button starts it, and
// signing out (contexts/AuthContext.tsx) asks it too. The browser's own Back
// is held by a history entry instead, and a reload or a closed tab by
// beforeunload (hooks/useLeaveGuard.ts).
// ============================================

import { offTheSheetEntry } from '@/components/campaign/compact/sheetHistory';
import { loadPage } from '@/services/pageLoad';

/** Asked before the page is left: true to let it go, false to stay. */
export type LeaveGuard = () => Promise<boolean>;

const guards = new Set<LeaveGuard>();
/** The page is on its way to a full load that was asked about, so the browser's own question need not follow. */
let loadingAway = false;
/** Longer than the browser takes to ask, which it does before the load begins. */
const LOAD_BEGINS_MS = 1000;
/** A move already asked about is under way, so the router lets it through. */
let going = false;

/** Register a guard; returns the function that removes it. */
export function registerLeaveGuard(guard: LeaveGuard): () => void {
  guards.add(guard);
  return () => {
    guards.delete(guard);
  };
}

/** Signed out: nothing on the page can be kept any more, so nothing asks. */
export function forgetLeaveGuards(): void {
  guards.clear();
}

/**
 * Whether every guard lets the page go. They are asked one at a time, in the
 * order they registered, until one says no.
 */
export async function mayLeavePage(): Promise<boolean> {
  for (const guard of [...guards]) {
    // A guard that fails to answer keeps the page.
    if (!(await guard().catch(() => false))) return false;
  }
  return true;
}

/**
 * Leave the page with `go` once every guard has let it: at once with none
 * registered, after each has answered with some, and not at all when one
 * says no.
 */
export function leavePageWith(go: () => void): void {
  if (going || guards.size === 0) {
    go();
    return;
  }
  void mayLeavePage().then((leave) => {
    if (!leave) return;
    going = true;
    try {
      go();
    } finally {
      going = false;
    }
  });
}

/** The page is on its way to a full load. */
export function beginLoadingAway(): void {
  loadingAway = true;
  setTimeout(() => { loadingAway = false; }, LOAD_BEGINS_MS);
}

/** Leave with a full page load of `url`, asked about as any other move is, and once. An open dialog's history entry comes off first. */
export function leavePageToLoad(url: string): void {
  leavePageWith(() => {
    offTheSheetEntry(() => {
      beginLoadingAway();
      loadPage(url);
    });
  });
}

export const isLoadingAway = (): boolean => loadingAway;
