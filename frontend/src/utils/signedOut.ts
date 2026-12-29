/**
 * A change refused because the browser is no longer signed in.
 *
 * While something typed waits to be sent the page stays put on a 401 (see
 * services/unsavedWork), and a notice by it says what happened and how to
 * carry on (components/common/SignedOutNotice). Signing in again in another
 * tab shares the session with this one, and Save then works.
 */

import { isSignedOut } from '@/services/unsavedWork';
import { apiErrorStatus, signInHasEnded } from './errors';

export function isSignedOutSave(err: unknown): boolean {
  return apiErrorStatus(err) === 401;
}

/** Marks the notice, for whoever pressed a button far below it. */
export const NOTICE_MARK = 'data-signed-out-notice';

/**
 * Whether the notice already says why this was refused, so the form that sent
 * it says nothing of its own: a refusal and "Failed to save" beside the notice
 * read as two faults. The notice is brought into view, as a form's button can
 * be a long way below it.
 */
export function saidByNotice(err: unknown): boolean {
  if (!isSignedOut() || !signInHasEnded(err)) return false;
  // Once it is drawn: the refusal that brings it up is still being answered here.
  setTimeout(() => {
    const notices = document.querySelectorAll(`[${NOTICE_MARK}]`);
    // A dialog's comes after the page's under it.
    notices[notices.length - 1]?.scrollIntoView?.({ block: 'nearest' });
  }, 0);
  return true;
}
