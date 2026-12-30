// ============================================
// Work on the page that leaving would lose: an editor's unsaved changes, or a
// secret shown once (common/ShownOnceGuard.tsx).
//
// Two things ask about it, and each hold is for one of them:
// - a move to another page. The app's router (AppRouter.tsx) and signing out
//   (contexts/AuthContext.tsx) ask every hold with a question first. The
//   browser's Back and a reload are held in hooks/useLeaveGuard.ts;
// - a request refused for want of a session, which sends the page to sign in.
//   While a hold without a question is there the page stays where it is, and
//   the editors say the browser was signed out, so the changes can be saved
//   once it signs in again in another tab.
// ============================================

import { offTheSheetEntry } from '@/components/campaign/compact/sheetHistory';
import { beginLoadingAway, loadPage } from '@/services/pageLoad';
import { reportSignedOut } from '@/services/signInEnded';
import { isPublicPath } from '@/utils/publicRoutes';

/** Asked before the page is left: true to let it go, false to stay. */
export type LeaveGuard = () => Promise<boolean>;

interface Hold {
  ask?: LeaveGuard;
}

const holds = new Set<Hold>();
const releaseListeners = new Set<() => void>();
/** A move already asked about is under way, so the router lets it through. */
let going = false;

const questions = (): LeaveGuard[] => [...holds].flatMap(({ ask }) => (ask ? [ask] : []));

/** Whether something keeps the page where it is when the sign-in is lost. */
export function hasUnsavedWork(): boolean {
  return [...holds].some(({ ask }) => !ask);
}

/** Keeps the page where it is when the sign-in is lost. Returns the release. */
export function holdUnsavedWork(): () => void {
  const hold: Hold = {};
  holds.add(hold);
  return () => {
    if (holds.delete(hold) && !hasUnsavedWork()) releaseListeners.forEach((listener) => listener());
  };
}

/** Asks `ask` before the page is left. Returns the release. */
export function registerLeaveGuard(ask: LeaveGuard): () => void {
  const hold: Hold = { ask };
  holds.add(hold);
  return () => {
    holds.delete(hold);
  };
}

/** Signed out: nothing on the page can be kept any more, so nothing asks. */
export function forgetLeaveGuards(): void {
  holds.forEach((hold) => {
    if (hold.ask) holds.delete(hold);
  });
}

/**
 * Hears each time the last hold without a question is released: saved,
 * discarded, or its editor gone. Another may be taken in the same moment, so
 * ask `hasUnsavedWork` again before acting on it. Returns the way to stop
 * hearing.
 */
export function onUnsavedWorkReleased(listener: () => void): () => void {
  releaseListeners.add(listener);
  return () => {
    releaseListeners.delete(listener);
  };
}

/**
 * Holds the page until `reading` has ended. For the account read again as the
 * server hands over a secret: its refusal may come before the secret is on
 * the page to hold it there.
 */
export function holdWhile(reading: Promise<unknown>): void {
  const release = holdUnsavedWork();
  void reading.finally(release);
}

/** Whether every question lets the page go, asked one at a time until one says no. */
export async function mayLeavePage(): Promise<boolean> {
  for (const ask of questions()) {
    // A question that fails to answer keeps the page.
    if (!(await ask().catch(() => false))) return false;
  }
  return true;
}

/** Leaves the page with `go`: at once with nothing to ask, otherwise once every question has let it. */
export function leavePageWith(go: () => void): void {
  if (going || questions().length === 0) {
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

/** Leave with a full page load of `url`, asked about as any other move is, and once. An open dialog's history entry comes off first. */
export function leavePageToLoad(url: string): void {
  leavePageWith(() => {
    offTheSheetEntry(() => {
      beginLoadingAway();
      loadPage(url);
    });
  });
}

/** What a 401 on this page does. */
export function handleUnauthorized(pathname: string, goToSignIn: () => void): void {
  // Expected on a page anyone may open: nobody has signed in yet.
  if (isPublicPath(pathname)) return;
  if (hasUnsavedWork()) reportSignedOut();
  else goToSignIn();
}
