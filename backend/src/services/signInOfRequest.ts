import type { Request } from 'express';
import { sessionMaxAge } from '../config/sessionDurations';

/** The longest a sign-in goes without being renewed below. */
const RENEW_AT_LEAST_EVERY_MS = 10 * 60 * 1000;

/**
 * Keep the sign-in `req` came with from running out for want of another
 * request while this one is under way: it is renewed as a request renews it
 * once answered, now and well within the time it lasts. The store renews a
 * session that is there and makes none, so one that was ended stays ended, and
 * the limit from when it was made (sessionHasAgedOut) is as it was. Returns
 * what stops it. A request made with an API key has no sign-in to keep.
 */
export function keepSignInFromRunningOut(req: Request): () => void {
  if (req.apiKey) return () => undefined;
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
