/**
 * Signing in through an OpenID Connect provider: /api/auth/openid.
 *
 * The authorization code flow with PKCE, a nonce and a client secret. What a
 * sign-in needs when the browser comes back travels with the browser, in an
 * encrypted cookie that lasts ten minutes: so it can only be finished in the
 * browser that started it, and nothing is kept on the server meanwhile.
 *
 * These are pages the browser is sent to, so a failure goes to the sign-in
 * page, or to the page that asked when a signed-in person was confirming a
 * change or connecting their account, with a short code it has a sentence for. Nothing the provider or the
 * address says is ever shown as text: anyone can make such a link.
 */

import type { } from '../types/express';
import { Router, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../config/database';
import { holdForMfa, passwordMark, signIn } from './auth';
import { requireAuth } from '../middleware/auth';
import { passwordCheckLimiter } from '../middleware/authLimiters';
import { hashingPerAddress } from '../middleware/hashingPerAddress';
import { signInRefusal } from '../middleware/oneAfterAnother';
import { answeredBusy } from '../services/auth';
import { DatabaseReplaced } from '../services/changeThatWaits';
import { confirmIdentity, PasswordReplaced } from '../services/confirmIdentity';
import { getSignInConfig, type SignInConfig } from '../services/signInSettings';
import { SignInRefused, accountFor, connectAccount } from '../services/openid/account';
import { authorizationUrl, identityFor, randomText, type ProviderIdentity } from '../services/openid/provider';
import { seal, unseal } from '../utils/sealed';
import { saveSession } from '../utils/session';
import { isSameOriginPath } from '../utils/validation';
import { ConnectProviderSchema } from '../validators/signInSettings';
import logger from '../utils/logger';
import { failedTo } from '../utils/failedTo';
import { Refused } from '../utils/refused';

const router = Router();

const FLOW_COOKIE = 'cozyvtt.openid';
const FLOW_PATH = '/api/auth/openid';
const FLOW_MS = 10 * 60 * 1000;
/** How far the provider's clock and ours may differ. */
const CLOCK_TOLERANCE_MS = 30 * 1000;

/** Auto-launch and a retry or two are a handful of these. */
export const openidLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  message: { error: 'Rate Limited', message: 'Too many sign-in attempts, please try again later' },
  standardHeaders: true,
  legacyHeaders: false,
});

const FlowSchema = z.object({
  state: z.string(),
  nonce: z.string(),
  verifier: z.string(),
  startedAt: z.number(),
  /** The page to open afterwards. */
  next: z.string(),
  /** Set when a signed-in person is confirming a change: their account. */
  confirming: z.string().optional(),
  /** Set when a signed-in person is connecting their account to the provider. */
  connecting: z.string().optional(),
  /** Which password they gave for that (`passwordMark`), null where the account had none. */
  connectingMark: z.string().nullable().optional(),
});
type Flow = z.infer<typeof FlowSchema>;

const cookieOptions = (req: Request) => ({ httpOnly: true, sameSite: 'lax', secure: req.secure, path: FLOW_PATH }) as const;

/** The sign-in this browser started, if it is still good. */
function flowFrom(req: Request): Flow | null {
  const sent = (req.headers.cookie ?? '').split(';').map((pair) => pair.trim()).find((pair) => pair.startsWith(`${FLOW_COOKIE}=`));
  const text = sent && unseal(FLOW_COOKIE, sent.slice(FLOW_COOKIE.length + 1));
  if (!text) return null;
  const flow = FlowSchema.safeParse(JSON.parse(text));
  return flow.success && Date.now() - flow.data.startedAt <= FLOW_MS ? flow.data : null;
}

/** Where a sign-in goes back to: a path on this site, or the dashboard. */
function nextPage(value: unknown): string {
  if (typeof value !== 'string' || value.length > 1024 || !isSameOriginPath(value)) return '/dashboard';
  // Parsing removes dot segments, so `/.//host` would come out as `//host`.
  const url = URL.parse(value, 'http://here');
  return url && url.origin === 'http://here' && !url.pathname.startsWith('//') ? `${url.pathname}${url.search}${url.hash}` : '/dashboard';
}

/** `page` with the code of what went wrong, which it has a sentence for. */
function withError(page: string, code: string): string {
  const url = new URL(page, 'http://here');
  url.searchParams.set('openid_error', code);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Start a sign-in in this browser: its cookie, and the provider's address to go to. */
async function startFlow(
  req: Request,
  res: Response,
  config: SignInConfig,
  about: Pick<Flow, 'next' | 'confirming' | 'connecting' | 'connectingMark'>,
): Promise<string> {
  const flow: Flow = { state: randomText(), nonce: randomText(), verifier: randomText(), startedAt: Date.now(), ...about };
  const url = await authorizationUrl(config, flow, (about.confirming ?? about.connecting) !== undefined);
  res.cookie(FLOW_COOKIE, seal(FLOW_COOKIE, JSON.stringify(flow)), { ...cookieOptions(req), maxAge: FLOW_MS });
  return url;
}

async function sendToProvider(req: Request, res: Response, confirming?: string): Promise<void> {
  const next = nextPage(req.query.next);
  const failed = (code: string) => res.redirect(withError(confirming ? next : '/auth/login', code));
  try {
    const config = await getSignInConfig();
    if (!config.openidReady) return failed('off');
    res.redirect(await startFlow(req, res, config, { next, confirming }));
  } catch (error) {
    logger.error('Could not start a sign-in through the OpenID Connect provider', { err: error });
    failed('provider');
  }
}

/**
 * GET /api/auth/openid
 * What the sign-in page offers. Public.
 */
router.get('/', async (_req: Request, res: Response) => {
  try {
    const config = await getSignInConfig();
    return res.json({
      passwordSignIn: config.passwordSignIn,
      openid: config.openidReady ? { autoLaunch: config.settings.autoLaunch, buttonText: config.settings.buttonText } : null,
    });
  } catch (error) {
    logger.error('Error reading the sign-in settings', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('read the sign-in settings') });
  }
});

/**
 * GET /api/auth/openid/login?next=/page
 * Sends the browser to the provider to sign in.
 */
router.get('/login', openidLimiter, (req: Request, res: Response) => sendToProvider(req, res));

/**
 * GET /api/auth/openid/confirm?next=/page
 * Sends a signed-in person to the provider to sign in again, which confirms
 * their next change (services/confirmIdentity).
 */
router.get('/confirm', openidLimiter, requireAuth, (req: Request, res: Response) => sendToProvider(req, res, req.session.userId));

/**
 * POST /api/auth/openid/connect
 * Answers where to sign in at the provider, to let that account there sign in
 * to this one. Whoever is connected can sign in from then on, so it asks for
 * the current password.
 */
router.post('/connect', requireAuth, hashingPerAddress, passwordCheckLimiter, async (req: Request, res: Response) => {
  const body = ConnectProviderSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: 'Validation Error', message: 'Enter your current password' });
  try {
    const config = await getSignInConfig();
    if (!config.openidReady) return res.status(409).json({ error: 'Conflict', message: 'Signing in through a provider is not set up on this server' });
    const userId = req.session.userId!;
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true } });
    const confirmed = await confirmIdentity(req, user, body.data.currentPassword, {
      missing: 'Enter your current password',
      wrong: 'Current password is incorrect',
    });
    if (!confirmed.ok) {
      if (confirmed.wrongPassword) passwordCheckLimiter.recordFailure(req);
      return res.status(confirmed.status).json(confirmed.body);
    }
    return res.json({ url: await startFlow(req, res, config, { next: '/profile', connecting: userId, connectingMark: passwordMark(user.passwordHash) }) });
  } catch (error) {
    if (answeredBusy(res, error)) return;
    logger.error('Could not start connecting an account to the OpenID Connect provider', { err: error });
    return res.status(502).json({ error: 'Provider Error', message: 'Your sign-in provider could not be reached. Try again later.' });
  }
});

/** Whether `auth_time`, when the provider last took the person's credentials, is before this sign-in was started. */
const signedInEarlier = (authTime: number, flow: Flow): boolean => authTime * 1000 < flow.startedAt - CLOCK_TOLERANCE_MS;

/** Which check a confirmation failed, as the log names it. */
type NotConfirmed = 'other_session' | 'no_auth_time' | 'signed_in_earlier' | 'other_provider_account';

/**
 * Logs a confirmation the provider did not give. The account's id, the path
 * and the check alone: never a token, a claim, an address or the provider's id.
 */
function logNotConfirmed(userId: string, path: 'confirming' | 'connecting', reason: NotConfirmed): void {
  logger.info('Refused a confirmation through the OpenID Connect provider', { userId, path, reason });
}

/**
 * Whether the person who signed in again is the one who asked, and really did
 * sign in: null when they did, or the check that failed.
 */
async function notConfirmed(req: Request, confirming: string, flow: Flow, identity: ProviderIdentity): Promise<NotConfirmed | null> {
  // The provider was asked meanwhile, and a sign-out ends what this would confirm.
  if (req.session.userId !== confirming || (await signInRefusal(req)) !== null) return 'other_session';
  const authTime = identity.claims.auth_time;
  if (typeof authTime !== 'number') return 'no_auth_time';
  if (signedInEarlier(authTime, flow)) return 'signed_in_earlier';
  const user = await prisma.user.findUnique({ where: { id: confirming }, select: { oidcIssuer: true, oidcSubject: true } });
  return user?.oidcIssuer === identity.issuer && user.oidcSubject === identity.subject ? null : 'other_provider_account';
}

/**
 * GET /api/auth/openid/callback
 * Where the provider sends the browser back to.
 */
router.get('/callback', openidLimiter, async (req: Request, res: Response) => {
  const flow = flowFrom(req);
  // Spent, however the sign-in went.
  res.clearCookie(FLOW_COOKIE, cookieOptions(req));
  const { state, code, error: providerError } = req.query;
  if (!flow || typeof state !== 'string' || state !== flow.state) return res.redirect(withError('/auth/login', 'expired'));

  const failed = (reason: string) => res.redirect(withError(flow.confirming ?? flow.connecting ? flow.next : '/auth/login', reason));
  if (typeof code !== 'string' || code === '') {
    logger.info('The OpenID Connect provider refused a sign-in', { reason: String(providerError).slice(0, 100) });
    return failed(providerError === 'access_denied' ? 'cancelled' : 'provider');
  }

  try {
    const config = await getSignInConfig();
    if (!config.openidReady) return failed('off');
    const identity = await identityFor(config, code, flow);

    if (flow.confirming !== undefined) {
      const reason = await notConfirmed(req, flow.confirming, flow, identity);
      if (reason) {
        logNotConfirmed(flow.confirming, 'confirming', reason);
        return failed('not_confirmed');
      }
      req.session.identityConfirmedAt = Date.now();
      await saveSession(req);
      return res.redirect(flow.next);
    }

    if (flow.connecting !== undefined) {
      if (req.session.userId !== flow.connecting) return failed('expired');
      // Someone already signed in at the provider in this browser is not the
      // person who pressed Connect until they sign in there again. A provider
      // that leaves `auth_time` out is taken at its word: the password has
      // already shown whose account this is.
      const authTime = identity.claims.auth_time;
      if (typeof authTime === 'number' && signedInEarlier(authTime, flow)) {
        logNotConfirmed(flow.connecting, 'connecting', 'signed_in_earlier');
        return failed('not_confirmed');
      }
      // The password they gave, which may have been replaced since.
      const account = await prisma.user.findUnique({ where: { id: flow.connecting }, select: { id: true, passwordHash: true } });
      if (!account || passwordMark(account.passwordHash) !== flow.connectingMark) return failed('expired');
      await connectAccount(req, account, identity);
      return res.redirect(flow.next);
    }

    const user = await accountFor(identity, config.settings);
    if (user.mfaEnabled && !config.settings.skipTwoFactor) {
      await holdForMfa(req, user.id, { rememberMe: false, passwordMark: null, viaOpenid: true });
      return res.redirect(`/auth/mfa-verify?next=${encodeURIComponent(flow.next)}`);
    }
    if (!(await signIn(req, user, { viaOpenid: true, passwordMark: null, pastTwoFactor: config.settings.skipTwoFactor }))) {
      // The account changed while this was made, and the next try finds it as it is by then.
      if ((await prisma.user.count({ where: { id: user.id } })) > 0) return failed('expired');
      // Deleted meanwhile: refused as someone the server has no account for is.
      throw new SignInRefused('no_account');
    }
    return res.redirect(flow.next);
  } catch (error) {
    if (error instanceof PasswordReplaced) return failed('expired');
    if (error instanceof DatabaseReplaced) return failed('restoring');
    if (error instanceof SignInRefused) {
      logger.info('Refused a sign-in through the OpenID Connect provider', { reason: error.reason });
      return failed(error.reason);
    }
    // Signed out while the provider was asked, or while the account's row was waited for: as one who comes back signed out.
    if (error instanceof Refused && error.refusal.status === 401) return failed('expired');
    logger.error('A sign-in through the OpenID Connect provider failed', { err: error });
    return failed('provider');
  }
});

export default router;
