/**
 * How people sign in to this instance: /api/admin/sign-in, for administrators.
 *
 * Whoever chooses the provider can sign in as anyone it names, so a change asks
 * the administrator to confirm who they are, as a new API key does. No API key
 * reaches these routes.
 */

import { Router, type Request, type Response } from 'express';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { prisma } from '../config/database';
import { requireAdmin, requireAuth } from '../middleware/auth';
import { asksForPassword, passwordCheckLimiter } from '../middleware/authLimiters';
import { hashingPerAddressWhen } from '../middleware/hashingPerAddress';
import { answeredBusy } from '../services/auth';
import { answeredReplaced, confirmIdentity, type ConfirmedAccount } from '../services/confirmIdentity';
import { whoSent } from '../services/gmNow';
import { discover, endpointsIn, refusedEndpoint } from '../services/openid/provider';
import {
  getSignInConfig,
  openidRedirectUri,
  pinnedFields,
  previewSignInConfig,
  saveSignInSettings,
  type SignInChanges,
  type SignInConfig,
} from '../services/signInSettings';
import { writeAdminLog } from '../services/systemLog';
import { DiscoverSchema, UpdateSignInSettingsSchema } from '../validators/signInSettings';
import { firstIssueMessage } from '../validators/issueMessages';
import { fieldSentence } from '../utils/rules/fieldInWords';
import logger from '../utils/logger';
import { failedTo } from '../utils/failedTo';

const router = Router();
router.use('/sign-in', requireAuth, requireAdmin);

/**
 * Autopopulate makes the server fetch an address the administrator typed.
 * Pressing it a few times while setting a provider up is far below 20 in 15
 * minutes; a script probing other hosts through it is held to that.
 */
export const DISCOVERIES_PER_15_MINUTES = 20;
export const discoveryLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: DISCOVERIES_PER_15_MINUTES,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => `discovery:${req.session?.userId ?? (req.ip ? ipKeyGenerator(req.ip) : 'anonymous')}`,
  message: { error: 'Too Many Requests', message: 'Autopopulate was pressed too many times. Try again in 15 minutes, or enter the endpoints by hand.' },
});

/** What the Admin Panel calls each endpoint. */
const ENDPOINT_LABELS = {
  authorizationEndpoint: 'Authorization endpoint',
  tokenEndpoint: 'Token endpoint',
  userinfoEndpoint: 'Userinfo endpoint',
  jwksUri: 'JWKS URI',
} as const;

/** Whether this administrator has signed in through the provider since its settings last changed, so they are known to work. */
const hasProvenProvider = (req: Request, config: SignInConfig): boolean =>
  req.session.viaOpenid === true && (req.session.signedInAt ?? 0) > config.changedAt.getTime();

/** The settings as the Admin Panel shows them: never the secret, only whether there is one. */
function forAdmin(req: Request, config: SignInConfig) {
  return {
    settings: config.settings,
    clientSecretSet: config.clientSecret !== '',
    openidReady: config.openidReady,
    passwordSignIn: config.passwordSignIn,
    canTurnOffPasswordSignIn: config.openidReady && hasProvenProvider(req, config),
    redirectUri: openidRedirectUri(),
    pinned: pinnedFields(),
  };
}

const refuse = (res: Response, status: number, error: string, message: string) => res.status(status).json({ error, message });

/** With one of these wrong, the provider signs nobody in. */
const DECIDES_WHO_GETS_IN: readonly (keyof SignInChanges)[] = [
  'openidEnabled', 'issuerUrl', 'tokenIssuer', 'authorizationEndpoint', 'tokenEndpoint', 'userinfoEndpoint', 'jwksUri',
  'clientId', 'clientSecret', 'groupsClaim', 'adminGroup', 'userGroup', 'permissionsClaim',
];

/**
 * Why a change could leave nobody able to sign in, or null. Password sign-in
 * goes off only for an administrator who has signed in through the provider
 * since its settings last changed, so they are known to work, and those
 * settings then stay as they are until it is on again.
 */
function lockoutRisk(req: Request, changes: SignInChanges, before: SignInConfig, next: SignInConfig): string | null {
  const turningOff = changes.passwordSignIn === false;
  if (turningOff && !next.openidReady) return 'Set up the OpenID Connect provider before turning off password sign-in.';
  // Also when the change itself would turn passwords off, by completing a
  // provider while the setting that waits for one is already off.
  const off = !next.settings.passwordSignIn && (!before.passwordSignIn || !next.passwordSignIn);
  if (off && DECIDES_WHO_GETS_IN.some((field) => field in changes)) {
    return 'Change the OpenID Connect provider while password sign-in is on, so there is a way in if the provider stops working.';
  }
  if (turningOff && !hasProvenProvider(req, before)) {
    return 'Sign out and in again through the OpenID Connect provider, so you know it works, before turning off password sign-in.';
  }
  return null;
}

/** GET /api/admin/sign-in */
router.get('/sign-in', async (req: Request, res: Response) => {
  try {
    return res.json(forAdmin(req, await getSignInConfig()));
  } catch (error) {
    logger.error('Error reading the sign-in settings', { err: error });
    return refuse(res, 500, 'Internal Server Error', failedTo('read the sign-in settings'));
  }
});

/**
 * PUT /api/admin/sign-in
 * Changes the fields sent and leaves the rest.
 */
router.put('/sign-in', hashingPerAddressWhen(asksForPassword), passwordCheckLimiter, async (req: Request, res: Response) => {
  const parsed = UpdateSignInSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    return refuse(res, 400, 'Validation Error', firstIssueMessage(parsed.error, 'Invalid settings'));
  }
  const { currentPassword, ...sent } = parsed.data;
  try {
    const before = await getSignInConfig();
    const changes = Object.fromEntries(
      Object.entries(sent).filter(([field, value]) => field === 'clientSecret' || value !== before.settings[field as keyof typeof before.settings]),
    ) as SignInChanges;
    const changed = Object.keys(changes);

    const pinned = pinnedFields().find((field) => changed.includes(field));
    if (pinned) return refuse(res, 400, 'Validation Error', fieldSentence(pinned, 'is set by an environment variable'));
    const risk = lockoutRisk(req, changes, before, await previewSignInConfig(changes));
    if (risk) return refuse(res, 409, 'Conflict', risk);

    let confirmedBy: ConfirmedAccount | undefined;
    if (changed.length > 0) {
      const user = await prisma.user.findUniqueOrThrow({ where: { id: req.session.userId! }, select: { id: true, passwordHash: true } });
      const confirmed = await confirmIdentity(req, user, currentPassword, {
        missing: 'Enter your current password to change how people sign in',
        wrong: 'Current password is incorrect',
      });
      if (!confirmed.ok) {
        if (confirmed.wrongPassword) passwordCheckLimiter.recordFailure(req);
        return res.status(confirmed.status).json(confirmed.body);
      }
      confirmedBy = user;
    }

    const saved = await saveSignInSettings(whoSent(req), changes, confirmedBy);
    if (changed.length > 0) await writeAdminLog(req.session.userId!, `Updated sign-in settings: ${changed.join(', ')}`, 'WARNING');
    return res.json(forAdmin(req, saved));
  } catch (error) {
    if (answeredReplaced(req, res, error, passwordCheckLimiter, 'Current password is incorrect')) return;
    if (answeredBusy(res, error)) return;
    logger.error('Error updating the sign-in settings', { err: error });
    return refuse(res, 500, 'Internal Server Error', failedTo('update the sign-in settings'));
  }
});

/**
 * POST /api/admin/sign-in/discover
 * The endpoints the provider's discovery document names. Stores nothing.
 */
router.post('/sign-in/discover', discoveryLimiter, async (req: Request, res: Response) => {
  const parsed = DiscoverSchema.safeParse(req.body);
  if (!parsed.success) return refuse(res, 400, 'Validation Error', firstIssueMessage(parsed.error, 'Enter the address of the provider'));
  let found: ReturnType<typeof endpointsIn>;
  try {
    found = endpointsIn(await discover(parsed.data.issuerUrl, true));
  } catch (error) {
    logger.warn('Could not read an OpenID Connect discovery document', { err: error });
    return refuse(res, 502, 'Provider Error', 'That address did not answer with a discovery document. The server log says why.');
  }
  const refused = refusedEndpoint(found);
  if (refused) {
    return refuse(res, 502, 'Provider Error', `The provider's discovery document gives the ${ENDPOINT_LABELS[refused.name]} as an address this server cannot use: it ${refused.refusal}${refused.refusal.endsWith('.') ? '' : '.'}`);
  }
  return res.json(found);
});

export default router;
