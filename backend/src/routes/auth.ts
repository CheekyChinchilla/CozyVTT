import type {} from '../types/express';
import { Router, Request, Response } from 'express';
import type { SessionData } from 'express-session';
import type { Prisma, User } from '@prisma/client';
import qrcode from 'qrcode';
import { registerUser, authenticateUser, sanitizeUser, hashPassword, verifyPassword, RegistrationError, answeredBusy } from '../services/auth';
import { answeredReplaced, confirmIdentity, holdToPassword } from '../services/confirmIdentity';
import { getSignInConfig, ownEmailChangeAllowed } from '../services/signInSettings';
import { rememberMeMaxAge } from '../config/sessionDurations';
import { validatePasswordStrength } from '../utils/validation';
import { EMAIL_LIMITS, isSmtpConfigured, sendPasswordResetEmail } from '../services/email';
import { destroyUserLoginSessions, capLoginSessions } from '../services/sessionStore';
import { accountMayHoldKeys, apiKeysEnabledOnInstance } from '../services/apiKeys';
import { voidOutstandingResetLinks, issueResetToken, findResetTokenRow, RESET_LINK_TTL_MS } from '../services/passwordResetTokens';
import { setPassword } from '../services/setPassword';
import { endLiveSockets, announceRosterChange } from '../websocket/utils';
import { generateBackupCodes, hashBackupCodes, verifyBackupCode } from '../utils/backupCodes';
import { destroySession, regenerateSession, saveSession } from '../utils/session';
import { markOf } from '../utils/sealed';
import { acceptTotp, forgetTotpSteps, newTotpSecret, totpSetupUri, type AcceptedTotp } from '../utils/totp';
import { requireAuth, withinSignInLimitOr401 } from '../middleware/auth';
import { signInRefusalOf } from '../middleware/oneAfterAnother';
import { prisma } from '../config/database';
import { whoSent, writeAsSender } from '../services/gmNow';
import { getSystemSettings, getAppearanceSettings } from '../services/systemSettings';
import { rateLimit } from 'express-rate-limit';
import { failureLimiter } from '../middleware/failureLimiter';
import { passwordCheckLimiter, accountLoginLimiter, accountLoginKey, mfaAccountLimiter } from '../middleware/authLimiters';
import { hashingPerAddress, hashingPerAddressWhen } from '../middleware/hashingPerAddress';
import logger from '../utils/logger';
import { inBackground } from '../utils/backgroundWork';
import { deleteAccount, removePersonalFilesAfterwards, runsCampaignsMessage } from '../services/accountDeletion';
import { aRestoreOvertook, beforeALiveChange, changeThatWaits, LIVE_CHANGE, notMade, refuseWhereARestoreOvertook, theServerFor } from '../services/changeThatWaits';
import { restoresInProgress } from '../services/restoreState';
import { adminMfaDeadline, restartAdminMfaGrace } from '../services/adminMfaPolicy';
import {
  parseBody,
  LoginBodySchema,
  RegisterBodySchema,
  ForgotPasswordBodySchema,
  ResetPasswordBodySchema,
  ChangePasswordBodySchema,
  PasswordBodySchema,
  MfaVerifyBodySchema,
  MfaDisableBodySchema,
  MfaVerifyLoginBodySchema,
} from '../validators/auth';
import { failedTo } from '../utils/failedTo';

/** 400 for a body `parseBody` refused. */
const invalid = (res: Response, message: string) => res.status(400).json({ error: 'Validation Error', message });

/** The answer to a wrong password, the same whether or not the address has an account. */
export const WRONG_PASSWORD = { error: 'Authentication Failed', message: 'Invalid email or password' };

/**
 * Which password someone proved, to be compared with the one the account has
 * later; null for an account that has none. A keyed digest of the stored hash,
 * so a session can hold it without holding the hash. The account's row has
 * nothing else that says so: its `updatedAt` changes with every sign-in.
 */
export function passwordMark(passwordHash: string | null): string | null {
  return passwordHash === null ? null : markOf('password-proved', passwordHash);
}

/** What a sign-in was made with. */
interface ProvedBy {
  rememberMe?: boolean;
  /** The password it proved (`passwordMark`), or null where it proved none: the provider vouched for the person. */
  passwordMark: string | null;
}

/** What a completed sign-in's session holds beside whose it is, and what it was made with. */
interface SignedIn extends Pick<Partial<SessionData>, 'viaOpenid'>, ProvedBy {
  /** Whether it gave a two-factor code, or needs none: one through the provider, where the instance leaves two-factor sign-in to that. */
  pastTwoFactor: boolean;
}

/**
 * Sign `user` in, once they have proved who they are: a password sign-in, the
 * code step of a two-factor one, one through the provider, a registration that
 * signs the person in, and the setup wizard. The session is a fresh one
 * (session fixation), stamped with when it was made, so the guards can end it
 * after the remember-me window however active it stays. The account's
 * `lastLoginAt` is stamped, which the Admin Panel shows and which decides
 * whether an invitation is still for it (Resend Invite, an invited
 * administrator's two-factor days), and its oldest sessions beyond the cap go.
 *
 * Neither the account's stamp nor the cap may stop a sign-in, so a failure of
 * either is logged and it goes on, and the stamp is given up soon where
 * something else has the account's row. An account left unstamped is stamped
 * by its next GET /api/auth/me.
 *
 * Whether the password must be changed is kept in the session here, for every
 * sign-in, so that the password gate need not look for it at the first
 * request (middleware/passwordChange.ts).
 *
 * False where the account is gone, no longer has the password that was
 * proved, must change it by now, or asks for a two-factor code that this
 * sign-in gave none of: each can happen while the sign-in is made, and the
 * guards ask the session and not the account, so the session is ended and the
 * caller answers as for a wrong password. It is asked once the session is
 * stored. A deletion, a change of password, a reset and turning two-factor
 * sign-in on commit first and then end the sessions there are, so whichever
 * comes second finds the other: a session stored before they end them is ended
 * by them, and one stored after that finds here what they committed. The
 * session is stored once more as the sign-in is answered, which brings back
 * none that was ended since (PgSession in config/session.ts).
 *
 * Throws DatabaseReplaced where a restore overtook it, with the session ended:
 * everyone signs in again once a backup is restored, and what was proved here
 * was asked of the account there was. Asked once the session is stored, which
 * waits for its table while that is replaced and is then one of the restored
 * database, and again once the account is read, which may be the restored one.
 */
export async function signIn(req: Request, user: Pick<User, 'id' | 'platformRole' | 'mustChangePassword'>, { rememberMe, passwordMark: proved, pastTwoFactor, ...rest }: SignedIn): Promise<boolean> {
  await regenerateSession(req);
  Object.assign(req.session, rest);
  req.session.userId = user.id;
  req.session.platformRole = user.platformRole;
  req.session.mustChangePassword = user.mustChangePassword;
  req.session.signedInAt = Date.now();
  if (rememberMe) req.session.cookie.maxAge = rememberMeMaxAge;
  try {
    await changeThatWaits(theServerFor(user.id), (tx) => tx.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } }), LIVE_CHANGE);
  } catch (err) {
    logger.error('Failed to stamp the account\'s last sign-in', { err, userId: user.id });
  }
  let stands = false;
  try {
    await saveSession(req);
    refuseWhereARestoreOvertook();
    const account = await prisma.user.findUnique({ where: { id: user.id }, select: { passwordHash: true, mustChangePassword: true, mfaEnabled: true } });
    refuseWhereARestoreOvertook();
    stands = account !== null && (proved === null || passwordMark(account.passwordHash) === proved)
      && account.mustChangePassword === user.mustChangePassword && (pastTwoFactor || !account.mfaEnabled);
  } finally {
    if (!stands) await destroySession(req);
  }
  if (!stands) {
    logger.warn('A sign-in ended: its account was deleted, its password replaced, or its two-factor sign-in turned on, meanwhile', { userId: user.id });
    return false;
  }
  const { sessionID } = req;
  inBackground('the oldest sign-ins past the cap removed', async () => {
    try {
      await capLoginSessions(user.id, sessionID);
    } catch (err) {
      logger.error('Failed to cap login sessions', { err, userId: user.id });
    }
  });
  return true;
}

/**
 * The signed-in user as the client sees them: sanitised, plus the date by
 * which an administrator without MFA must set it up (services/adminMfaPolicy),
 * null for everyone else, which the pages show as a banner, and how many MFA
 * backup codes are left (null with MFA off), which the profile shows. Only
 * the count leaves the server, never the codes' hashes.
 *
 * When the deadline cannot be read, the field is left out and the pages show
 * no banner: a transient database error never stops a sign-in or the page
 * load, as the two-factor gate lets the request through (middleware/adminMfa).
 */
export async function clientUser(user: Parameters<typeof sanitizeUser>[0]) {
  let deadline: { adminMfaDeadline: string | null } | Record<string, never>;
  try {
    const date = await adminMfaDeadline(user);
    deadline = { adminMfaDeadline: date ? date.toISOString() : null };
  } catch (error) {
    logger.warn('Could not read the administrator two-factor deadline; answering without it', { err: error, userId: user.id });
    deadline = {};
  }
  // Whether this person may change their own email address, by the rule
  // PUT /api/users/:id refuses by; the session's role is the account's, since
  // a role change ends its sessions. Left out when the sign-in settings cannot
  // be read, and Profile then offers the form, which the server still guards.
  let emailChange: { emailChangeAllowed: boolean } | Record<string, never>;
  try {
    emailChange = { emailChangeAllowed: ownEmailChangeAllowed(user.platformRole === 'ADMIN', await getSignInConfig()) };
  } catch (error) {
    logger.warn('Could not read the sign-in settings; answering without whether the email may be changed', { err: error, userId: user.id });
    emailChange = {};
  }
  return {
    ...sanitizeUser(user),
    ...deadline,
    mfaBackupCodesRemaining: user.mfaEnabled ? user.mfaBackupCodes.length : null,
    // Without one, the pages confirm a change through the sign-in provider.
    hasPassword: user.passwordHash !== null,
    providerConnected: user.oidcSubject !== null,
    // Whether this account may make and use API keys now: the instance allows
    // them, and the account is an administrator or has been given them. The
    // pages show the API key settings only when it may.
    apiKeysAllowed: accountMayHoldKeys(user) && (await apiKeysEnabledOnInstance()),
    ...emailChange,
  };
}

/**
 * How long the code step may follow the password step. A pending sign-in sat
 * on the ordinary rolling cookie, so any request carrying it kept it alive and
 * a password proved once could be turned into a sign-in whenever a code came
 * to hand. Five minutes is many times what typing a code takes; after it the
 * person starts again with their password.
 */
export const MFA_PENDING_MAX_AGE_MS = 5 * 60 * 1000;

/** The code on GET /me's 401 while a sign-in waits for its two-factor code. */
export const MFA_PENDING = 'MFA_PENDING';

/** Whether a sign-in is waiting for its code and still may have it: in time, and with what its first step proved. */
function mfaStepOpen(req: Request): boolean {
  const { mfaPending, mfaPendingAt: since, mfaPasswordMark, viaOpenid } = req.session;
  return mfaPending === true && since !== undefined && Date.now() - since <= MFA_PENDING_MAX_AGE_MS
    && (viaOpenid === true || mfaPasswordMark !== undefined);
}

/**
 * Leave a fresh session at the code step: the first factor is proved, and
 * nothing is signed in yet. A password it proved can be replaced before the
 * code comes, so the session keeps which one it was for `signIn` to compare.
 * It is stored here, and ended where a restore overtook it, as signIn does.
 */
export async function holdForMfa(req: Request, userId: string, { rememberMe, passwordMark: proved, viaOpenid }: Omit<SignedIn, 'pastTwoFactor'>): Promise<void> {
  // A privilege transition: a fresh id before the session carries any weight.
  await regenerateSession(req);
  req.session.mfaPending = true;
  req.session.mfaPendingUserId = userId;
  req.session.mfaRememberMe = rememberMe;
  req.session.mfaPendingAt = Date.now();
  if (proved !== null) req.session.mfaPasswordMark = proved;
  if (viaOpenid) req.session.viaOpenid = true;
  let held = false;
  try {
    await saveSession(req);
    refuseWhereARestoreOvertook();
    held = true;
  } finally {
    if (!held) await destroySession(req);
  }
}

/**
 * Make a backup code good again that was spent on a sign-in a restore
 * overtook. Where that restore fails, the account is the one it was spent
 * from, and has it back once the restore is over, but only as it was `left`:
 * none that was made anew or turned off since. Where the database is
 * replaced, the account has the codes the backup holds.
 */
function giveBackupCodeBack({ id, mfaSecret }: Pick<User, 'id' | 'mfaSecret'>, code: string, left: string[]): void {
  inBackground('a backup code given back after a sign-in that was not made', async () => {
    await restoresInProgress.finished();
    if (aRestoreOvertook()) return;
    await changeThatWaits(theServerFor(id), (tx) => tx.user.updateMany({
      where: { id, mfaEnabled: true, mfaSecret, mfaBackupCodes: { equals: left } }, data: { mfaBackupCodes: [...left, code] },
    }));
  });
}

/**
 * How long after issuing a reset link forgot-password issues no other for the
 * same account. The route is limited per requesting address, so anyone with a
 * few addresses could ask for a reset for one victim every few seconds: each
 * request voided the link before it and sent another email. Within this time
 * the answer is the same, nothing is sent and the link already sent keeps
 * working. Five minutes is well past a slow mail server, and a person who
 * asks twice has a link that works in their inbox.
 */
export const RESET_LINK_COOLDOWN_MS = 5 * 60 * 1000;

// ============================================
// MFA Helpers
// ============================================

const router = Router();

const PASSWORD_SIGN_IN_OFF = 'Signing in with a password is turned off on this server.';

/**
 * Rate limiting for endpoints that check a credential: 5 wrong answers per 15
 * minutes per address, shared by sign-in, password reset and the MFA changes.
 *
 * Only a wrong answer counts, recorded by the route where it finds one: a
 * wrong password, a wrong code, a reset link that is not valid. A correct
 * answer never moves you towards a lockout, and nor does a refusal. Correct
 * sign-ins from one address (a household, a club, every visitor behind a
 * proxy that hides their addresses) never lock it, though only two may be
 * checked at once (middleware/hashingPerAddress); see
 * middleware/failureLimiter for how wrong ones sent together are still held
 * to five.
 *
 * Exported for the tests, which mount it on a bare app.
 */
export const credentialLimiter = failureLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // 5 wrong answers per window
  message: 'Too many authentication attempts, please try again later',
});

/**
 * Rate limiting for endpoints whose *success* is the thing worth limiting.
 *
 * `/forgot-password` answers 200 whether or not the address exists — deliberately,
 * so it cannot be used to discover who has an account — and sends an email on the
 * way. Skipping successful requests there would leave the send path with no limit
 * at all, turning it into a way to mail somebody repeatedly. So every request
 * counts here, which is the behaviour every one of these endpoints had before.
 */
export const emailDispatchLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // 5 requests per window, successful or not
  message: { error: 'Rate Limited', message: 'Too many password reset requests, please try again later' },
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Rate limiting for creating accounts.
 *
 * Registration is not a credential check: there is no wrong answer to repeat,
 * and the thing worth limiting is how many accounts one client can create. It
 * shared the credential limiter for a while, which skips successful requests —
 * so only *failed* registrations counted, and an instance with open
 * registration could be filled with accounts by anyone who could reach it.
 *
 * More generous than the credential limiter because a household behind one
 * address may legitimately sign several people up in a sitting, and nothing
 * here is a lockout: it delays a stranger rather than shutting anyone out of an
 * account they already have.
 */
export const accountCreationLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10, // 10 accounts per hour per address, successful or not
  message: { error: 'Rate Limited', message: 'Too many accounts created from this address, please try again later' },
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * MFA setup verification: 5 failed codes per 15 minutes. `skipSuccessfulRequests`
 * so entering the right code never counts against you, and nor does a 429 or
 * any 503: no code was found wrong, but the change was not made for want of
 * its turn (notMadeAnswer), or too many passwords were being hashed, and the
 * page says to send it again. Its own window, separate from login, so
 * enrolling does not spend a login budget.
 */
export const mfaSetupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: { error: 'Rate Limited', message: 'Too many MFA verification attempts, please try again later' },
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_req, { statusCode }) => statusCode < 400 || statusCode === 429 || statusCode === 503,
});

/**
 * The code step of a sign-in: 5 wrong codes per 15 minutes per address, on
 * its own window. Only a wrong code or backup code counts, recorded by the
 * route, as the password step does: counting on arrival refused the sixth of
 * six correct codes sent together from one address, and left it counted.
 */
export const mfaLoginLimiter = failureLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: 'Too many MFA login attempts, please try again later',
});

/**
 * Whether a code step sends a backup code, which is checked against its
 * Argon2 hashes; a six-digit code is checked without hashing. A token that
 * is not empty is used first, as the route does.
 */
function sendsBackupCode(req: Request): boolean {
  const body: unknown = req.body;
  if (typeof body !== 'object' || body === null) return false;
  const { token, backupCode } = body as Record<string, unknown>;
  return !(typeof token === 'string' && token !== '') && typeof backupCode === 'string' && backupCode !== '';
}

/**
 * POST /api/auth/register
 * Register a new user account
 * First user automatically becomes ADMIN
 */
router.post('/register', hashingPerAddress, accountCreationLimiter, async (req: Request, res: Response) => {
  const body = parseBody(RegisterBodySchema, req.body);
  if (!body.ok) return invalid(res, body.message);
  const { email, password, displayName } = body.data;

  try {

    // Check if this is the very first user (first admin setup bypasses all restrictions)
    const userCount = await prisma.user.count();
    const isFirstUser = userCount === 0;

    if (!isFirstUser) {
      // Enforce system settings for all subsequent registrations
      const settings = await getSystemSettings();

      if (!settings.allowRegistration || !(await getSignInConfig()).passwordSignIn) {
        return res.status(403).json({
          error: 'Registration Disabled',
          message: 'Registration is currently disabled. Please contact an administrator.',
        });
      }

      // Register user with approval status based on settings
      const user = await registerUser({
        email,
        password,
        displayName,
        isApproved: !settings.requireAdminApproval,
      });

      if (settings.requireAdminApproval) {
        // Pending approval — do NOT create a session
        return res.status(201).json({
          message: 'Registration submitted. Your account is pending admin approval.',
          pendingApproval: true,
        });
      }

      // Auto-approved registration — create session and log in.
      if (!(await signIn(req, user, { passwordMark: passwordMark(user.passwordHash), pastTwoFactor: false }))) return res.status(401).json(WRONG_PASSWORD);

      // Signed in, so answered as a sign-in is: the page then knows whether
      // this person may change their email address and make API keys.
      return res.status(201).json({
        message: 'User registered successfully',
        user: await clientUser(user),
      });
    }

    // First user — no restrictions, register as normal
    const user = await registerUser({ email, password, displayName });

    if (!(await signIn(req, user, { passwordMark: passwordMark(user.passwordHash), pastTwoFactor: false }))) return res.status(401).json(WRONG_PASSWORD);

    return res.status(201).json({
      message: 'User registered successfully',
      user: await clientUser(user),
    });
  } catch (error) {
    if (answeredBusy(res, error)) return;
    // Only a refusal of what was sent is explained; anything else is the
    // server's, and its text stays in the log.
    if (error instanceof RegistrationError) {
      return res.status(400).json({
        error: 'Registration Failed',
        message: error.message,
      });
    }
    logger.error('Error in register', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: failedTo('create the account', 'It may have been made all the same, so try to sign in before you register again.'),
    });
  }
});

/**
 * POST /api/auth/login
 * Authenticate user and create session
 */
router.post('/login', hashingPerAddress, credentialLimiter, accountLoginLimiter, async (req: Request, res: Response) => {
  const body = parseBody(LoginBodySchema, req.body);
  if (!body.ok) return invalid(res, body.message);
  const { email, password, rememberMe } = body.data;

  try {
    if (!(await getSignInConfig()).passwordSignIn) {
      return res.status(403).json({ error: 'Password Sign-In Off', message: PASSWORD_SIGN_IN_OFF });
    }

    // Authenticate user
    const user = await authenticateUser({
      email,
      password,
      rememberMe,
    });

    // The same answer, and the same counts, whether or not the address has an account.
    const refused = () => {
      credentialLimiter.recordFailure(req);
      accountLoginLimiter.recordFailure(req);
      return res.status(401).json(WRONG_PASSWORD);
    };
    if (!user) return refused();

    // Check if the account is pending admin approval
    if (!user.isApproved) {
      return res.status(403).json({
        error: 'Account Pending Approval',
        message: 'Your account is pending admin approval. Please contact an administrator.',
      });
    }

    const proved = passwordMark(user.passwordHash);
    if (user.mfaEnabled) {
      await holdForMfa(req, user.id, { rememberMe: !!rememberMe, passwordMark: proved });

      return res.status(200).json({
        mfaRequired: true,
        message: 'MFA verification required. Please enter your TOTP code.',
      });
    }

    // No MFA - create full session. `mustChangePassword` gates every other API
    // call until the password is replaced.
    if (!(await signIn(req, user, { rememberMe, passwordMark: proved, pastTwoFactor: false }))) return refused();

    // Return sanitized user with mustChangePassword flag
    return res.status(200).json({
      message: 'Login successful',
      user: await clientUser(user),
      mustChangePassword: user.mustChangePassword,
    });
  } catch (error) {
    if (answeredBusy(res, error)) return;
    logger.error('Error in login', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: failedTo('sign you in'),
    });
  }
});

/**
 * POST /api/auth/logout
 * Destroy session and log out user
 */
router.post('/logout', (req: Request, res: Response) => {
  // Read before the session is gone: the sign-in's own live connections end
  // with it, and another sign-in of the same account (another device) stays.
  const { userId } = req.session;
  const sessionId = req.sessionID;
  req.session.destroy((err) => {
    if (err) {
      return res.status(500).json({
        error: 'Logout Failed',
        message: failedTo('sign you out', 'You may still be signed in here, so try again in a moment.'),
      });
    }
    if (userId) void endLiveSockets(userId, 'You signed out.', { onlySessionId: sessionId });

    res.clearCookie('cozyvtt.sid');
    return res.status(200).json({
      message: 'Logout successful',
    });
  });
});

/**
 * GET /api/auth/me
 * Get current authenticated user (fetches from DB to include avatarUrl and other profile fields)
 */
router.get('/me', async (req: Request, res: Response) => {
  if (!req.session.userId) {
    return res.status(401).json({
      error: 'Unauthorized',
      // A sign-in through the provider reaches the code step by a page load,
      // so the pages learn from here that it is waiting.
      ...(mfaStepOpen(req) && { code: MFA_PENDING }),
      message: 'Not authenticated',
    });
  }
  // A sign-in past REMEMBER_ME_MAX_AGE is answered and ended as the guarded
  // routes do.
  if (!withinSignInLimitOr401(req, res)) return;

  try {
    const user = await prisma.user.findUnique({
      where: { id: req.session.userId },
    });

    if (!user) {
      req.session.destroy(() => {});
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'User not found',
      });
    }

    // An account signed in before every completed sign-in was stamped (the
    // setup wizard's administrator, anyone who registered) has no stamp until
    // its owner signs in again, which can be the whole remember-me window
    // away. Every page reads this route at load, so a live session stamps it
    // here, once: the write is conditional on the stamp still being empty, and
    // an account with one costs nothing beyond this read.
    if (user.lastLoginAt === null) {
      const now = new Date();
      try {
        const stamped = await changeThatWaits(theServerFor(user.id), (tx) => tx.user.updateMany({ where: { id: user.id, lastLoginAt: null }, data: { lastLoginAt: now } }), LIVE_CHANGE);
        if (stamped.count > 0) user.lastLoginAt = now;
      } catch (err) {
        logger.error('Failed to stamp the account\'s last sign-in', { err, userId: user.id });
      }
    }

    return res.status(200).json({
      user: await clientUser(user),
    });
  } catch (error) {
    logger.error('Error in GET /me', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: failedTo('check who is signed in'),
    });
  }
});

/**
 * Issues a password reset link for an existing account and sends it, unless a
 * link was issued within the cooldown.
 */
async function issueResetLinkFor(user: { id: string; email: string; displayName: string; passwordHash: string | null }): Promise<void> {
  // An account the provider alone signs in does not gain a password by email,
  // which would go on working after the provider stopped letting it in. With
  // the provider turned off, a link is its way back.
  if (user.passwordHash === null && (await getSignInConfig()).openidReady) return;

  // A link issued within the cooldown is left as it is: nothing new is
  // sent and nothing is voided, so one inbox cannot be flooded or have
  // its link pulled from under it by repeated requests.
  const recent = await prisma.passwordResetToken.findFirst({
    where: { userId: user.id, used: false, expiresAt: { gt: new Date() }, createdAt: { gt: new Date(Date.now() - RESET_LINK_COOLDOWN_MS) } },
    select: { id: true },
  });
  if (recent) return;

  const token = await changeThatWaits(theServerFor(user.id), async (tx) => {
    // Rows that can never be used again go, so the table does not grow by
    // one row per request for ever.
    await tx.passwordResetToken.deleteMany({
      where: { userId: user.id, OR: [{ used: true }, { expiresAt: { lt: new Date() } }] },
    });
    // Only the newest link works. This also voids a pending invitation,
    // whose replacement goes to the same address. The row holds the
    // token's hash; the token itself goes only into the email.
    await voidOutstandingResetLinks(user.id, tx);
    return issueResetToken(user.id, RESET_LINK_TTL_MS, tx);
  });

  // Not awaited: waiting for the mail server only for a known address
  // would let the response time tell which addresses have accounts.
  if (isSmtpConfigured()) {
    inBackground('the password reset email', async () => {
      try {
        await sendPasswordResetEmail(user.email, token, user.displayName, EMAIL_LIMITS.backgroundMs);
      } catch (emailError) {
        logger.error('Failed to send password reset email', { err: emailError });
      }
    });
  }
}

/**
 * The accounts a reset link is being issued for after their answer went. A
 * request for one of them finds the link on its way and issues no other.
 */
const issuingResetLinks = new Set<string>();

/**
 * POST /api/auth/forgot-password
 * Request a password reset email
 * Always returns 200 to prevent email enumeration
 */
router.post('/forgot-password', emailDispatchLimiter, async (req: Request, res: Response) => {
  const body = parseBody(ForgotPasswordBodySchema, req.body);
  if (!body.ok) return invalid(res, body.message);
  const { email } = body.data;

  try {
    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase() },
    });

    // Only a known address reaches the writes that issue a link, so the
    // answer goes before them: waiting would let the time taken tell which
    // addresses have accounts, and a failure in them must not change the
    // answer either. A failure is logged for the administrator. A request
    // while a link is on its way finds it as it would find one just issued.
    if (user && !issuingResetLinks.has(user.id)) {
      issuingResetLinks.add(user.id);
      inBackground('a password reset link issued', async () => {
        try {
          await issueResetLinkFor(user);
        } catch (issueError) {
          logger.error('Failed to issue a password reset link', { err: issueError, userId: user.id });
        } finally {
          issuingResetLinks.delete(user.id);
        }
      });
    }

    // Always return the same response to prevent email enumeration
    if (isSmtpConfigured()) {
      return res.status(200).json({
        message: 'If an account with that email exists, a password reset link has been sent.',
      });
    } else {
      return res.status(200).json({
        message: 'Password reset is not available. Contact your administrator.',
      });
    }
  } catch (error) {
    // The address lookup failed, which fails the same way for every address.
    logger.error('Error in forgot-password', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: failedTo('ask for a password reset'),
    });
  }
});

/**
 * POST /api/auth/reset-password
 * Reset password using a valid token
 */
router.post('/reset-password', hashingPerAddress, credentialLimiter, async (req: Request, res: Response) => {
  const body = parseBody(ResetPasswordBodySchema, req.body);
  if (!body.ok) return invalid(res, body.message);
  const { token, newPassword } = body.data;

  try {
    // Find valid token: by its hash, or as sent for a link issued before
    // tokens were hashed (services/passwordResetTokens).
    const resetToken = await findResetTokenRow(token);

    if (!resetToken || resetToken.used || resetToken.expiresAt < new Date()) {
      credentialLimiter.recordFailure(req);
      return res.status(400).json({
        error: 'Invalid Token',
        message: 'This password reset link is invalid or has expired',
      });
    }

    // Validate password strength
    const passwordValidation = validatePasswordStrength(newPassword);
    if (!passwordValidation.valid) {
      return res.status(400).json({
        error: 'Validation Error',
        message: passwordValidation.errors.join(', '),
      });
    }

    const passwordHash = await hashPassword(newPassword);

    // Claim the link and set the password together. The claim is a
    // conditional write, so of two requests carrying the same link only one
    // finds it unused; the other changes nothing. Yields the account's
    // email, or false when the link had been claimed.
    const account = await changeThatWaits(theServerFor(resetToken.userId), async (tx) => {
      const claim = await tx.passwordResetToken.updateMany({
        where: { id: resetToken.id, used: false, expiresAt: { gt: new Date() } },
        data: { used: true },
      });
      if (claim.count === 0) return false;

      return setPassword(tx, resetToken.userId, passwordHash, { mustChange: false });
    });

    if (account === false) {
      return res.status(400).json({
        error: 'Invalid Token',
        message: 'This password reset link is invalid or has expired',
      });
    }

    // The wrong passwords counted against the account were guesses at the
    // old one; a locked account opens with its new password.
    accountLoginLimiter.forget(accountLoginKey(account.email));

    // An invited administrator's 7 days to set up two-factor authentication
    // counted from the invitation, which also lasts 7 days, so accepting late
    // left almost none. They start again when an invitation link (one that
    // lasts longer than a reset link) sets the password of an account nobody
    // has signed in to, so nobody who has used the account gains a day.
    const wasInvitation = resetToken.expiresAt.getTime() - resetToken.createdAt.getTime() > RESET_LINK_TTL_MS;
    if (wasInvitation && account.platformRole === 'ADMIN' && !account.mfaEnabled && account.lastLoginAt === null) {
      await restartAdminMfaGrace({
        targetUserId: resetToken.userId,
        byUserId: resetToken.userId,
        level: 'INFO',
        message: `${account.email} accepted an invitation to be an administrator; 7 days to set up two-factor authentication start now`,
      });
    }

    // A reset by link is how someone recovers an account they cannot or will
    // not sign in to, so every sign-in opened with the old password ends,
    // live connections included. Nobody is signed in here to keep.
    await destroyUserLoginSessions(resetToken.userId);
    await endLiveSockets(resetToken.userId, 'Your password was reset. Sign in again.');

    return res.status(200).json({
      message: 'Password has been reset successfully',
    });
  } catch (error) {
    if (answeredBusy(res, error)) return;
    logger.error('Error in reset-password', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: failedTo('reset your password', 'It may have been changed all the same, so try to sign in with the new one before you ask for another link.'),
    });
  }
});

/**
 * POST /api/auth/change-password
 * Change password for authenticated user. Wrong current passwords count
 * against passwordCheckLimiter, shared with DELETE /account and an email
 * change: 10 per 15 minutes for the account.
 */
router.post('/change-password', requireAuth, hashingPerAddress, passwordCheckLimiter, async (req: Request, res: Response) => {
  const body = parseBody(ChangePasswordBodySchema, req.body);
  if (!body.ok) return invalid(res, body.message);
  const { currentPassword, newPassword } = body.data;

  try {
    // Get user
    const user = await prisma.user.findUnique({
      where: { id: req.session.userId },
    });

    if (!user) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'User not found',
      });
    }

    if (user.passwordHash === null) {
      return res.status(400).json({
        error: 'No Password',
        message: 'This account has no password: it signs in through your sign-in provider.',
      });
    }

    // Verify current password
    const isValid = await verifyPassword(user.passwordHash, currentPassword);
    if (!isValid) {
      passwordCheckLimiter.recordFailure(req);
      return res.status(401).json({
        error: 'Authentication Failed',
        message: 'Current password is incorrect',
      });
    }

    // Validate new password strength
    const passwordValidation = validatePasswordStrength(newPassword);
    if (!passwordValidation.valid) {
      return res.status(400).json({
        error: 'Validation Error',
        message: passwordValidation.errors.join(', '),
      });
    }

    const passwordHash = await hashPassword(newPassword);
    await writeAsSender(req, async (tx) => {
      await holdToPassword(tx, user);
      await setPassword(tx, user.id, passwordHash, { mustChange: false });
    });

    // Lift the gate for this session immediately (see middleware/passwordChange.ts)
    req.session.mustChangePassword = false;

    // The wrong passwords counted against the account were guesses at the
    // old one; a locked account opens with its new password.
    accountLoginLimiter.forget(accountLoginKey(user.email));

    // Changing a password is how someone recovers an account they think is
    // compromised, so the sessions opened with the old one have to end. This
    // one is kept, so the person doing it is not signed out of the device they
    // are holding.
    await destroyUserLoginSessions(user.id, req.sessionID);
    await endLiveSockets(user.id, 'Your password was changed on another device. Sign in again.', { exceptSessionId: req.sessionID });

    return res.status(200).json({
      message: 'Password changed successfully',
    });
  } catch (error) {
    if (answeredReplaced(req, res, error, passwordCheckLimiter, 'Current password is incorrect')) return;
    if (answeredBusy(res, error)) return;
    logger.error('Error in change-password', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: failedTo('change your password', 'It may have been changed all the same, with your other devices still signed in. Change it again, giving the new one as the current password if the old one is refused.'),
    });
  }
});

/**
 * DELETE /api/auth/account
 * Self-service account deletion. Requires password confirmation; a wrong
 * password counts against passwordCheckLimiter.
 */
router.delete('/account', requireAuth, hashingPerAddress, passwordCheckLimiter, async (req: Request, res: Response) => {
  const body = parseBody(PasswordBodySchema, req.body);
  if (!body.ok) return invalid(res, body.message);
  const { password } = body.data;

  try {
    const userId = req.session.userId!;

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      return res.status(404).json({ error: 'Not Found', message: 'User not found' });
    }

    // Verify password
    const confirmed = await confirmIdentity(req, user, password, { missing: 'Password is required', wrong: 'Incorrect password' });
    if (!confirmed.ok) {
      if (confirmed.wrongPassword) passwordCheckLimiter.recordFailure(req);
      return res.status(confirmed.status).json(confirmed.body);
    }

    // See services/accountDeletion.ts for what stays and what goes. The
    // instance must keep an admin (services/platformAdmins), which the
    // deletion checks in its own transaction.
    const deletion = await deleteAccount(userId, whoSent(req), user);
    if (!deletion.deleted && deletion.refused === 'onlyAdmin') {
      return res.status(409).json({
        error: 'Conflict',
        message: 'You are the only admin on this instance. Promote another user to admin before deleting your account.',
      });
    }
    if (!deletion.deleted) {
      return res.status(409).json({ error: 'Conflict', message: runsCampaignsMessage(deletion.runs, 'you') });
    }
    // The deletion ended the account's other sign-ins in its own transaction
    // (services/accountDeletion); the live connections end here.
    await endLiveSockets(userId, 'Your account was deleted.');
    announceRosterChange(userId, deletion.campaignIds, 'member.left');
    removePersonalFilesAfterwards(deletion.personal);

    // Destroy the session
    req.session.destroy(() => {});
    res.clearCookie('cozyvtt.sid');

    return res.status(200).json({ message: 'Account deleted successfully' });
  } catch (error) {
    if (answeredReplaced(req, res, error, passwordCheckLimiter, 'Incorrect password')) return;
    if (answeredBusy(res, error)) return;
    logger.error('Error deleting account', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('delete account') });
  }
});

// ============================================
// MFA Endpoints
// Multi-Factor Authentication
// ============================================

const MFA_ALREADY_ENABLED = { error: 'Bad Request', message: 'MFA is already enabled' } as const;
const DISABLE_MFA_FIRST = { error: 'Bad Request', message: 'MFA is already enabled. Disable it first to set it up again.' } as const;
/** The code on the 400 for a setup that is no longer under way, which the page offers to begin again. */
const MFA_SETUP_ENDED = 'MFA_SETUP_ENDED';
const WRONG_SETUP_CODE = { error: 'Invalid Code', message: 'Invalid verification code. Please try again.' } as const;

/** Make a change of one's own that `code` was given for: one that is told to try again can do so with the same code. */
const changeByCode = <T>(req: Request, code: AcceptedTotp, change: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  writeAsSender(req, change).catch((error: unknown) => {
    if (notMade(error) !== null || signInRefusalOf(error) !== null) code.giveBack();
    throw error;
  });

/**
 * POST /api/auth/mfa/setup
 * Generate TOTP secret and QR code for authenticated user.
 * Stores the secret in DB (not yet enabled until verified).
 * Requires: Authentication + current password. Enrolling an authenticator
 * decides who can sign in from then on, so a session alone is not enough, as
 * with turning MFA off.
 */
router.post('/mfa/setup', requireAuth, hashingPerAddress, credentialLimiter, async (req: Request, res: Response) => {
  const body = parseBody(PasswordBodySchema, req.body);
  if (!body.ok) return invalid(res, body.message);
  const { password } = body.data;

  try {
    const userId = req.session.userId!;

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      return res.status(404).json({ error: 'Not Found', message: 'User not found' });
    }

    if (user.mfaEnabled) return res.status(400).json(DISABLE_MFA_FIRST);

    const confirmed = await confirmIdentity(req, user, password, { missing: 'Password is required', wrong: 'Incorrect password' });
    if (!confirmed.ok) {
      if (confirmed.wrongPassword) credentialLimiter.recordFailure(req);
      return res.status(confirmed.status).json(confirmed.body);
    }

    // Generate TOTP secret
    const secret = newTotpSecret();

    // Store the pending secret (not enabled yet), unless another setup was
    // finished while this waited: that one's secret is in the person's app.
    const { count } = await writeAsSender(req, async (tx) => {
      await holdToPassword(tx, user);
      return tx.user.updateMany({ where: { id: userId, mfaEnabled: false }, data: { mfaSecret: secret } });
    });
    if (count === 0) return res.status(400).json(DISABLE_MFA_FIRST);
    forgetTotpSteps(userId);

    // Generate QR code as a data URL
    const qrCodeUrl = await qrcode.toDataURL(totpSetupUri(secret, user.email));

    return res.status(200).json({
      message: 'MFA setup initiated. Scan the QR code and verify to enable.',
      qrCodeUrl,
      secret,
    });
  } catch (error) {
    if (answeredReplaced(req, res, error, credentialLimiter, 'Incorrect password')) return;
    if (answeredBusy(res, error)) return;
    logger.error('Error in MFA setup', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('setup MFA') });
  }
});

/**
 * POST /api/auth/mfa/verify
 * Verify TOTP token to complete MFA setup. Generates and returns backup codes (shown once).
 * Requires: Authentication + mfaSecret stored on user
 */
router.post('/mfa/verify', requireAuth, hashingPerAddress, mfaSetupLimiter, async (req: Request, res: Response) => {
  const body = parseBody(MfaVerifyBodySchema, req.body);
  if (!body.ok) return invalid(res, body.message);
  const { token } = body.data;

  try {
    const userId = req.session.userId!;

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      return res.status(404).json({ error: 'Not Found', message: 'User not found' });
    }

    if (!user.mfaSecret) {
      return res.status(400).json({
        error: 'Bad Request',
        code: MFA_SETUP_ENDED,
        message: 'This two-factor setup has ended. Start it again.',
      });
    }

    if (user.mfaEnabled) return res.status(400).json(MFA_ALREADY_ENABLED);

    // Verify TOTP token (once: see utils/totp)
    const code = acceptTotp(userId, user.mfaSecret, token);
    if (!code) return res.status(401).json(WRONG_SETUP_CODE);

    // Generate 10 backup codes
    const plainCodes = generateBackupCodes();
    const hashedCodes = await hashBackupCodes(plainCodes);

    // Enable MFA and save hashed backup codes, with the secret the code is of:
    // another setup may have replaced it, or been finished, meanwhile.
    const { mfaSecret } = user;
    const now = await changeByCode(req, code, async (tx) => {
      const { count } = await tx.user.updateMany({
        where: { id: userId, mfaEnabled: false, mfaSecret },
        data: {
          mfaEnabled: true,
          mfaBackupCodes: hashedCodes,
        },
      });
      return count > 0 ? 'enabled' : tx.user.findUnique({ where: { id: userId }, select: { mfaEnabled: true } });
    });
    if (now !== 'enabled') return now?.mfaEnabled ? res.status(400).json(MFA_ALREADY_ENABLED) : res.status(401).json(WRONG_SETUP_CODE);

    // Turning the second factor on is a change to how the account is
    // protected, often made because something looked wrong, so the sessions
    // opened without it end. This one is kept, as when MFA is turned off.
    await destroyUserLoginSessions(userId, req.sessionID);
    await endLiveSockets(userId, 'Two-factor authentication was turned on from another device. Sign in again.', { exceptSessionId: req.sessionID });

    return res.status(200).json({
      message: 'MFA enabled successfully. Save these backup codes securely - they will not be shown again.',
      backupCodes: plainCodes,
    });
  } catch (error) {
    if (answeredBusy(res, error)) return;
    logger.error('Error in MFA verify', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('verify MFA token', 'MFA may have been turned on all the same: reload the page, and if it is on, make new backup codes.') });
  }
});

/**
 * POST /api/auth/mfa/verify-login
 * Verify TOTP or backup code during login MFA flow.
 * Requires: mfaPending session state (set by /login when user has MFA enabled)
 */
router.post('/mfa/verify-login', hashingPerAddressWhen(sendsBackupCode), mfaLoginLimiter, mfaAccountLimiter, async (req: Request, res: Response) => {
  try {
    if (!req.session.mfaPending || !req.session.mfaPendingUserId) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'No MFA verification pending. Please log in first.',
      });
    }

    // Too long since the password step: the pending sign-in ends here, and
    // the person proves the password again. A pending session from before
    // this check existed has no time and counts as expired.
    if (!mfaStepOpen(req)) {
      req.session.mfaPending = undefined;
      req.session.mfaPendingUserId = undefined;
      req.session.mfaRememberMe = undefined;
      req.session.mfaPendingAt = undefined;
      req.session.mfaPasswordMark = undefined;
      return res.status(401).json({
        error: 'Sign-In Expired',
        message: 'Your sign-in timed out at the code step. Sign in again with your password.',
      });
    }

    const body = parseBody(MfaVerifyLoginBodySchema, req.body);
    if (!body.ok) return invalid(res, body.message);
    const { token, backupCode } = body.data;

    const user = await prisma.user.findUnique({
      where: { id: req.session.mfaPendingUserId },
    });

    if (!user || !user.mfaEnabled || !user.mfaSecret) {
      return res.status(401).json({ error: 'Unauthorized', message: 'Invalid MFA state' });
    }

    let backupCodeUsed = false;
    let remainingBackupCodes: number | undefined;
    /** Makes the code good again, where a restore overtook the sign-in it was given for. */
    let giveBack: () => void;

    if (token) {
      // Verify TOTP token. A code that has been accepted once, here or when
      // MFA was turned on, is refused: see utils/totp.
      const accepted = acceptTotp(user.id, user.mfaSecret, token);

      if (!accepted) {
        mfaLoginLimiter.recordFailure(req);
        mfaAccountLimiter.recordFailure(req);
        return res.status(401).json({
          error: 'Invalid Code',
          message: 'Invalid authentication code. Please try again.',
        });
      }
      ({ giveBack } = accepted);
    } else {
      // Verify backup code against the Argon2 hashes on record.
      const matchIndex = await verifyBackupCode(backupCode ?? '', user.mfaBackupCodes);
      if (matchIndex === -1) {
        mfaLoginLimiter.recordFailure(req);
        mfaAccountLimiter.recordFailure(req);
        return res.status(401).json({
          error: 'Invalid Code',
          message: 'Invalid backup code. Please try again.',
        });
      }

      // Spend exactly the hash that matched, and only if it is still there.
      // The Argon2 checks above take a moment, and another sign-in may have
      // spent this code, or another one, since the list was read: writing
      // that list back would let this code work twice, or bring the other one
      // back. So the removal is one conditional statement, and no row
      // changed means the code was spent in the meantime.
      const matched = user.mfaBackupCodes[matchIndex];
      const spent = await changeThatWaits(theServerFor(user.id), (tx) => tx.$queryRaw<{ left: string[] }[]>`
        UPDATE "User"
        SET "mfaBackupCodes" = array_remove("mfaBackupCodes", ${matched})
        WHERE id = ${user.id} AND ${matched} = ANY("mfaBackupCodes")
        RETURNING "mfaBackupCodes" AS "left"
      `, beforeALiveChange());
      if (spent.length === 0) {
        mfaLoginLimiter.recordFailure(req);
        mfaAccountLimiter.recordFailure(req);
        return res.status(401).json({
          error: 'Invalid Code',
          message: 'Invalid backup code. Please try again.',
        });
      }

      const [{ left }] = spent;
      backupCodeUsed = true;
      remainingBackupCodes = left.length;
      giveBack = () => { giveBackupCodeBack(user, matched, left); };
    }

    // MFA passed — create full session, which has nothing of the pending one
    // but what that says of the sign-in.
    const { mfaRememberMe: rememberMe, viaOpenid, mfaPasswordMark: proved = null } = req.session;
    const signedIn = await signIn(req, user, { rememberMe, viaOpenid, passwordMark: proved, pastTwoFactor: true }).catch((error: unknown) => {
      // Certainly not made, as in changeByCode. After any other error it may have been, and the code stays used.
      if (notMade(error) !== null) giveBack();
      throw error;
    });
    if (!signedIn) {
      // The code was right and the password no longer is, so it counts where a
      // wrong password does.
      credentialLimiter.recordFailure(req);
      accountLoginLimiter.recordFailure(req, accountLoginKey(user.email));
      return res.status(401).json(WRONG_PASSWORD);
    }

    // Typed rather than `any` because the backup-code fields below are added
    // conditionally: with `any` a typo in one of those names would have compiled
    // and silently dropped the warning a user needs to see.
    const response: {
      message: string;
      user: Awaited<ReturnType<typeof clientUser>>;
      mustChangePassword: boolean;
      backupCodeUsed?: boolean;
      remainingBackupCodes?: number;
      warning?: string;
    } = {
      message: 'Login successful',
      user: await clientUser(user),
      mustChangePassword: user.mustChangePassword,
    };

    // The row was read before the backup code was spent, so its list still
    // holds that code: the count is the one the removal returned.
    if (remainingBackupCodes !== undefined) {
      response.user.mfaBackupCodesRemaining = remainingBackupCodes;
    }

    if (backupCodeUsed) {
      response.backupCodeUsed = true;
      response.remainingBackupCodes = remainingBackupCodes;
      if (remainingBackupCodes !== undefined && remainingBackupCodes <= 3) {
        response.warning = `You have ${remainingBackupCodes} backup code${remainingBackupCodes !== 1 ? 's' : ''} remaining. Regenerate them in your profile settings.`;
      }
    }

    return res.status(200).json(response);
  } catch (error) {
    if (answeredBusy(res, error)) return;
    logger.error('Error in MFA verify-login', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('verify MFA', 'Try again in a moment, with a new code.') });
  }
});

const ADMINS_KEEP_MFA = { error: 'Forbidden', message: 'Admin accounts must keep MFA enabled.' } as const;

/**
 * POST /api/auth/mfa/disable
 * Disable MFA. Requires current password and valid TOTP token.
 * Admins cannot disable MFA
 * Requires: Authentication
 */
router.post('/mfa/disable', requireAuth, hashingPerAddress, credentialLimiter, async (req: Request, res: Response) => {
  const body = parseBody(MfaDisableBodySchema, req.body);
  if (!body.ok) return invalid(res, body.message);
  const { password, token } = body.data;

  try {
    const userId = req.session.userId!;

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      return res.status(404).json({ error: 'Not Found', message: 'User not found' });
    }

    // Admins must keep MFA enabled
    if (user.platformRole === 'ADMIN') return res.status(403).json(ADMINS_KEEP_MFA);

    if (!user.mfaEnabled || !user.mfaSecret) {
      return res.status(400).json({ error: 'Bad Request', message: 'MFA is not enabled' });
    }

    // Verify password
    const confirmed = await confirmIdentity(req, user, password, { missing: 'Password is required', wrong: 'Incorrect password' });
    if (!confirmed.ok) {
      if (confirmed.wrongPassword) credentialLimiter.recordFailure(req);
      return res.status(confirmed.status).json(confirmed.body);
    }

    // Verify TOTP token (once: see utils/totp)
    const code = acceptTotp(user.id, user.mfaSecret, token);

    if (!code) {
      credentialLimiter.recordFailure(req);
      return res.status(401).json({ error: 'Invalid Code', message: 'Invalid authentication code' });
    }

    // Disable MFA, unless they were made an administrator meanwhile
    const disabled = await changeByCode(req, code, async (tx) => {
      await holdToPassword(tx, user);
      return tx.user.updateMany({
        where: { id: userId, platformRole: { not: 'ADMIN' } },
        data: {
          mfaEnabled: false,
          mfaSecret: null,
          mfaBackupCodes: [],
        },
      });
    });
    if (disabled.count === 0) return res.status(403).json(ADMINS_KEEP_MFA);
    forgetTotpSteps(userId);

    // Turning the second factor off is a change to how the account is
    // protected, so the sessions opened while it was on end with it. This one
    // is kept, as with a password change.
    await destroyUserLoginSessions(user.id, req.sessionID);
    await endLiveSockets(user.id, 'Two-factor authentication was turned off on another device. Sign in again.', { exceptSessionId: req.sessionID });

    return res.status(200).json({ message: 'MFA disabled successfully' });
  } catch (error) {
    if (answeredReplaced(req, res, error, credentialLimiter, 'Incorrect password')) return;
    if (answeredBusy(res, error)) return;
    logger.error('Error disabling MFA', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('disable MFA', 'It may be off all the same, so reload the page to see before you try again.') });
  }
});

/**
 * POST /api/auth/mfa/backup-codes
 * Regenerate backup codes. Requires current password.
 * Requires: Authentication + MFA enabled
 */
router.post('/mfa/backup-codes', requireAuth, hashingPerAddress, credentialLimiter, async (req: Request, res: Response) => {
  const body = parseBody(PasswordBodySchema, req.body);
  if (!body.ok) return invalid(res, body.message);
  const { password } = body.data;

  try {
    const userId = req.session.userId!;

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      return res.status(404).json({ error: 'Not Found', message: 'User not found' });
    }

    if (!user.mfaEnabled) {
      return res.status(400).json({ error: 'Bad Request', message: 'MFA is not enabled' });
    }

    // Verify password
    const confirmed = await confirmIdentity(req, user, password, { missing: 'Password is required', wrong: 'Incorrect password' });
    if (!confirmed.ok) {
      if (confirmed.wrongPassword) credentialLimiter.recordFailure(req);
      return res.status(confirmed.status).json(confirmed.body);
    }

    // Generate new backup codes
    const plainCodes = generateBackupCodes();
    const hashedCodes = await hashBackupCodes(plainCodes);

    await writeAsSender(req, async (tx) => {
      await holdToPassword(tx, user);
      await tx.user.update({ where: { id: userId }, data: { mfaBackupCodes: hashedCodes } });
    });

    return res.status(200).json({
      message: 'Backup codes regenerated. Save these securely - they will not be shown again.',
      backupCodes: plainCodes,
    });
  } catch (error) {
    if (answeredReplaced(req, res, error, credentialLimiter, 'Incorrect password')) return;
    if (answeredBusy(res, error)) return;
    logger.error('Error regenerating backup codes', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('regenerate backup codes', 'The codes you had may not work any more, so try again to be shown new ones.') });
  }
});

/**
 * GET /api/auth/registration-status
 * Returns whether public self-registration is currently enabled.
 * Used by the frontend to show/hide the register link on the login page.
 * No authentication required — this is intentionally public information.
 */
router.get('/registration-status', async (_req: Request, res: Response) => {
  try {
    const userCount = await prisma.user.count();
    if (userCount === 0) {
      // Setup wizard is first — registration is implicitly available
      return res.status(200).json({ allowRegistration: true });
    }
    const settings = await getSystemSettings();
    const { passwordSignIn } = await getSignInConfig();
    return res.status(200).json({ allowRegistration: settings.allowRegistration && passwordSignIn });
  } catch {
    // Safe fallback: hide registration link on error
    return res.status(200).json({ allowRegistration: false });
  }
});

/**
 * GET /api/auth/appearance
 * Returns the instance's appearance settings (name, theme, font, branding).
 * No authentication required — the login page needs to render with the correct theme.
 */
router.get('/appearance', async (_req: Request, res: Response) => {
  try {
    const appearance = await getAppearanceSettings();
    return res.status(200).json(appearance);
  } catch {
    return res.status(200).json({
      instanceName: 'CozyVTT',
      themeId: 'cozy-default',
      customThemeColors: null,
      fontId: 'default',
      customLogoUrl: null,
      customFaviconUrl: null,
      customMascotUrl: null,
    });
  }
});

/**
 * GET /api/auth/ping
 * Session keepalive — extends the rolling session cookie without fetching user data.
 * Called periodically by the frontend during active gameplay to prevent mid-session expiry.
 */
router.get('/ping', requireAuth, (_req: Request, res: Response) => {
  res.status(200).json({ ok: true });
});

export default router;
