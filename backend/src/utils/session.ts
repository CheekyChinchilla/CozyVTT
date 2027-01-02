import type { Request } from 'express';
import { noteDone } from './whoseWork';

/**
 * Issue a fresh session id, discarding the old one.
 *
 * Called whenever a session moves to a more-privileged state — signing in,
 * completing MFA, registering — so the identifier a request carried before it
 * was authenticated cannot become an authenticated one. `express-session`
 * writes the new fields to a new row; the caller sets them after this resolves.
 */
export function regenerateSession(req: Request): Promise<void> {
  noteDone();
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => (err ? reject(err) : resolve()));
  });
}

/**
 * Write the session to its store now. An answer that sends the browser
 * straight to another page needs it: the next request could arrive before the
 * write express-session makes as the answer ends.
 */
export function saveSession(req: Request): Promise<void> {
  noteDone();
  return new Promise((resolve, reject) => {
    req.session.save((err) => (err ? reject(err) : resolve()));
  });
}

/** End the session, so that the answer gives the browser none. */
export function destroySession(req: Request): Promise<void> {
  noteDone();
  return new Promise((resolve, reject) => {
    req.session.destroy((err) => (err ? reject(err) : resolve()));
  });
}
