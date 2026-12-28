import type { Request } from 'express';
import type { SessionData } from 'express-session';
import { sessionMaxAge } from '../config/sessionDurations';
import logger from '../utils/logger';
import { sessionIsSignedIn } from './signedIn';

/**
 * The sign-in a request came with, for one that takes long and ends in what
 * cannot be undone. The guards ask for it as the request arrives; by the time
 * its work is done it may have been ended, by signing out, a new password or
 * an administrator.
 */

/** Thrown where the sign-in a request came with has ended meanwhile. */
export class SignInEnded extends Error {
  constructor() {
    super('The sign-in this was asked with has ended');
  }
}

/** Thrown where the session store could not say whether it has. */
export class SignInUnread extends Error {
  constructor() {
    super('The session store could not be read');
  }
}

/** What a restore answers for SignInUnread, with 503. */
export const SIGN_IN_UNREAD_MESSAGE = 'The server could not check that you are still signed in, so nothing was restored. Try again in a moment.';

/** Ask the session store that the sign-in `req` came with is still there and still its user's. Throws SignInEnded or SignInUnread otherwise. */
export async function askForSignIn(req: Request): Promise<void> {
  const stored = await new Promise<SessionData | null>((resolve, reject) => {
    req.sessionStore.get(req.sessionID, (err: unknown, found) => {
      if (!err) return resolve(found ?? null);
      logger.error('Could not read the session store to ask for a sign-in again', { err });
      return reject(new SignInUnread());
    });
  });
  if (!sessionIsSignedIn(stored) || stored.userId !== req.session.userId) throw new SignInEnded();
}

/** The longest a sign-in goes without being renewed below. */
const RENEW_AT_LEAST_EVERY_MS = 10 * 60 * 1000;

/**
 * Keep the sign-in `req` came with from running out for want of another
 * request while this one is under way: it is renewed as a request renews it
 * once answered, now and well within the time it lasts. The store renews a
 * session that is there and makes none, so one that was ended stays ended, and
 * the limit from when it was made (sessionHasAgedOut) is as it was. Returns
 * what stops it.
 */
export function keepSignInFromRunningOut(req: Request): () => void {
  const renew = (): void => {
    req.session.touch();
    req.sessionStore.touch?.(req.sessionID, req.session);
  };
  renew();
  const lasts = req.session.cookie.originalMaxAge ?? sessionMaxAge;
  const timer = setInterval(renew, Math.min(RENEW_AT_LEAST_EVERY_MS, lasts / 3));
  timer.unref();
  return () => { clearInterval(timer); };
}
