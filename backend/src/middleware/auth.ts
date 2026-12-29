import { Request, Response, NextFunction } from 'express';
import type { SessionData } from 'express-session';
import { PlatformRole } from '@prisma/client';
import { NOT_AN_ADMIN_MESSAGE } from '../services/platformAdmins';
import { sessionIsSignedIn, notSignedInMessage, sessionHasAgedOut, agedOutMessage } from '../services/signedIn';
import { endLiveSockets } from '../websocket/utils';

/**
 * The three guards share one idea of "signed in" (services/signedIn): a user
 * id with no two-factor step left to finish. requireAdmin and requireRole used
 * to check the user id alone, so they rested on always being paired with
 * requireAuth; each now refuses a pending session by itself.
 */

/** Why a request was refused, as it is answered. */
export interface Refusal<Status extends number = number> { status: Status; error: string; code?: string; message: string }

export function sendRefusal(res: Response, { status, error, code, message }: Refusal): Response {
  return res.status(status).json({ error, code, message });
}

/** The code on the 401 for a sign-in older than the remember-me window. */
export const SIGN_IN_EXPIRED = 'SIGN_IN_EXPIRED';
/**
 * The code on the 401 for a session that is not signed in. A route that asks
 * for the password or a code answers 401 for a wrong one too, and a page has
 * to tell the two apart.
 */
export const NOT_SIGNED_IN = 'NOT_SIGNED_IN';

/** What a request is answered whose session is not signed in, or still waits for its two-factor code. */
export const notSignedIn = (session: Partial<SessionData> | null | undefined, message = notSignedInMessage(session)): Refusal<401> =>
  ({ status: 401, error: 'Unauthorized', code: NOT_SIGNED_IN, message });
/** What a request is answered whose sign-in is older than the remember-me window. */
export const signInTooOld = (): Refusal<401> => ({ status: 401, error: 'Unauthorized', code: SIGN_IN_EXPIRED, message: agedOutMessage() });

/**
 * For a session that is signed in: 401, ending the session, once the sign-in
 * is older than the remember-me window; true when the request may go on. The
 * guards below ask it, and so does GET /api/auth/me, which answers a session
 * that is not signed in by itself.
 */
export function withinSignInLimitOr401(req: Request, res: Response): boolean {
  // A sign-in ends REMEMBER_ME_MAX_AGE after it was made, however active.
  // One from before the field existed is stamped now, so an upgrade signs
  // nobody out; it then has the full window from here.
  if (req.session.signedInAt === undefined) {
    req.session.signedInAt = Date.now();
  } else if (sessionHasAgedOut(req.session)) {
    // Its live connections end with it, before the sweep would reach them.
    if (req.session.userId) void endLiveSockets(req.session.userId, agedOutMessage(), { onlySessionId: req.sessionID });
    // The code lets the pages carry the sentence to the sign-in page.
    req.session.destroy(() => {
      sendRefusal(res, signInTooOld());
    });
    return false;
  }
  return true;
}

/** 401 unless the session is signed in; true when the guard may go on. */
function signedInOr401(req: Request, res: Response): boolean {
  if (!sessionIsSignedIn(req.session)) {
    sendRefusal(res, notSignedIn(req.session));
    return false;
  }
  return withinSignInLimitOr401(req, res);
}

/**
 * Require user to be authenticated.
 * Rejects sessions that are mid-MFA-flow (mfaPending).
 * Returns 401 if not logged in.
 */
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!signedInOr401(req, res)) return;
  return next();
}

/**
 * Require user to be a platform admin.
 * Returns 401 if not logged in, 403 if not admin.
 */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!signedInOr401(req, res)) return;

  if (req.session.platformRole !== 'ADMIN') {
    return res.status(403).json({
      error: 'Forbidden',
      message: NOT_AN_ADMIN_MESSAGE,
    });
  }

  return next();
}

/**
 * Require specific platform role
 */
export function requireRole(role: PlatformRole) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!signedInOr401(req, res)) return;

    if (req.session.platformRole !== role) {
      return res.status(403).json({
        error: 'Forbidden',
        message: `This resource requires ${role} role`,
      });
    }

    return next();
  };
}

