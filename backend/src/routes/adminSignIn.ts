/**
 * How people sign in to this instance: /api/admin/sign-in, for administrators.
 *
 * Whoever chooses the provider can sign in as anyone it names, so a change asks
 * the administrator to confirm who they are, as a new API key does. No API key
 * reaches these routes.
 */

import { Router, type Request, type Response } from 'express';
import { prisma } from '../config/database';
import { requireAdmin, requireAuth } from '../middleware/auth';
import { asksForPassword, passwordCheckLimiter } from '../middleware/authLimiters';
import { hashingPerAddressWhen } from '../middleware/hashingPerAddress';
import { answeredBusy } from '../services/auth';
import { confirmIdentity } from '../services/confirmIdentity';
import { discover, endpointsIn } from '../services/openid/provider';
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
import logger from '../utils/logger';

const router = Router();
router.use('/sign-in', requireAuth, requireAdmin);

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
    return refuse(res, 500, 'Internal Server Error', 'Failed to read the sign-in settings');
  }
});

/**
 * PUT /api/admin/sign-in
 * Changes the fields sent and leaves the rest.
 */
router.put('/sign-in', hashingPerAddressWhen(asksForPassword), passwordCheckLimiter, async (req: Request, res: Response) => {
  const parsed = UpdateSignInSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return refuse(res, 400, 'Validation Error', `${issue.path.join('.') || 'settings'}: ${issue.message}`);
  }
  const { currentPassword, ...sent } = parsed.data;
  try {
    const before = await getSignInConfig();
    const changes = Object.fromEntries(
      Object.entries(sent).filter(([field, value]) => field === 'clientSecret' || value !== before.settings[field as keyof typeof before.settings]),
    ) as SignInChanges;
    const changed = Object.keys(changes);

    const pinned = pinnedFields().find((field) => changed.includes(field));
    if (pinned) return refuse(res, 400, 'Validation Error', `${pinned}: is set by an environment variable`);
    const risk = lockoutRisk(req, changes, before, await previewSignInConfig(changes));
    if (risk) return refuse(res, 409, 'Conflict', risk);

    if (changed.length > 0) {
      const user = await prisma.user.findUniqueOrThrow({ where: { id: req.session.userId! }, select: { passwordHash: true } });
      const confirmed = await confirmIdentity(req, user, currentPassword, {
        missing: 'Enter your current password to change how people sign in',
        wrong: 'Current password is incorrect',
      });
      if (!confirmed.ok) {
        if (confirmed.wrongPassword) passwordCheckLimiter.recordFailure(req);
        return res.status(confirmed.status).json(confirmed.body);
      }
    }

    const saved = await saveSignInSettings(changes);
    if (changed.length > 0) await writeAdminLog(req.session.userId!, `Updated sign-in settings: ${changed.join(', ')}`, 'WARNING');
    return res.json(forAdmin(req, saved));
  } catch (error) {
    if (answeredBusy(res, error)) return;
    logger.error('Error updating the sign-in settings', { err: error });
    return refuse(res, 500, 'Internal Server Error', 'Failed to update the sign-in settings');
  }
});

/**
 * POST /api/admin/sign-in/discover
 * The endpoints the provider's discovery document names. Stores nothing.
 */
router.post('/sign-in/discover', async (req: Request, res: Response) => {
  const parsed = DiscoverSchema.safeParse(req.body);
  if (!parsed.success) return refuse(res, 400, 'Validation Error', `issuerUrl: ${parsed.error.issues[0].message}`);
  try {
    return res.json(endpointsIn(await discover(parsed.data.issuerUrl, true)));
  } catch (error) {
    logger.warn('Could not read an OpenID Connect discovery document', { err: error });
    return refuse(res, 502, 'Provider Error', 'That address did not answer with a discovery document. The server log says why.');
  }
});

export default router;
