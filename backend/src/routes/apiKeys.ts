/**
 * Personal API key management: /api/api-keys.
 *
 * Administrators may always hold keys; anyone else once an administrator has
 * turned API keys on for their account. Listing and revoking one's own keys
 * needs neither, so an account that has lost API keys can still see and end
 * the ones it holds. With API keys turned off for the instance every route
 * here refuses but listing and revoking, so a leaked key can be found and
 * revoked while keys are off. Making, changing, regenerating and revoking a
 * key each write a line to the activity log, with its name, first characters
 * and permissions, never the key.
 * A person manages only their own keys,
 * and someone else's key is answered as one that does not exist, so ids cannot
 * be probed; an administrator may also list everyone's and revoke any, but
 * nobody can replace or change a key that is not theirs, so nobody makes a
 * secret for someone else.
 *
 * No key can reach these routes: services/apiKeyPermissions.ts excludes them,
 * and `signedInSessionOnly` below refuses a key request as well, so a key can
 * never make or widen keys even if that exclusion were edited away.
 *
 * A key outlives the session that made it: signing out, a password change and
 * ending other sessions leave it working. So making one, giving one a new
 * secret, and raising what one reaches or how long it lasts ask for the
 * account's current password, held to the same allowance of wrong passwords
 * as the password change (passwordCheckLimiter). Renaming, narrowing,
 * shortening and revoking do not. Each change asks once it is written whether
 * its sender is signed in still (writeAsSender).
 */

import { Router, type NextFunction, type Request, type Response } from 'express';
import type { Express } from 'express';
import { prisma } from '../config/database';
import logger from '../utils/logger';
import { roomForOneMore, TooManyOwned } from '../utils/ownerLimit';
import { requireAuth } from '../middleware/auth';
import { asksForPassword, passwordCheckLimiter } from '../middleware/authLimiters';
import { hashingPerAddressWhen } from '../middleware/hashingPerAddress';
import { answeredBusy } from '../services/auth';
import { answeredReplaced, confirmIdentity, holdToPassword, type ConfirmedAccount } from '../services/confirmIdentity';
import { apiKeyRouteList } from '../middleware/apiKeys';
import { whoSent, writeAsSender } from '../services/gmNow';
import {
  accountMayHoldKeys,
  apiKeysEnabledOnInstance,
  isExpired,
  issueApiKey,
  serializeApiKey,
  storedPermissions,
} from '../services/apiKeys';
import {
  ALL_PERMISSIONS,
  PERMISSIONS,
  PERMISSION_IDS,
  availableLevels,
  floorReaches,
  grantedLevel,
  isLevel,
  normalizePermissions,
  type KeyPermissions,
  type Level,
} from '../services/apiKeyPermissions';
import { changeAsAdmin, NotAnAdminNow } from '../services/platformAdmins';
import { writeAdminLog, writeSystemLog } from '../services/systemLog';
import { createApiKeySchema, regenerateApiKeySchema, updateApiKeySchema, MAX_API_KEYS_PER_ACCOUNT } from '../validators/apiKeys';
import { firstIssueMessage } from '../validators/issueMessages';
import { failedTo } from '../utils/failedTo';

const router = Router();

const NOT_FOUND = { error: 'Not Found', message: 'API key not found' } as const;
const NOT_ENABLED = { error: 'Forbidden', message: 'API keys are not enabled for your account' } as const;

/** The second lock: never a key request, whatever the permission table says. */
function signedInSessionOnly(req: Request, res: Response, next: NextFunction): void {
  if (req.apiKey) {
    res.status(403).json({ error: 'Forbidden', message: 'API keys cannot manage API keys' });
    return;
  }
  next();
}

/**
 * Refuse while API keys are off for the instance, except listing and
 * revoking: a leak is answered by turning keys off, and the leaked key must
 * still be found and revoked before they go on again.
 */
async function keysOnInstance(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (req.method === 'DELETE' || (req.method === 'GET' && req.path === '/')) {
    next();
    return;
  }
  try {
    if (!(await apiKeysEnabledOnInstance())) {
      res.status(403).json({ error: 'Forbidden', message: 'API keys are turned off on this server' });
      return;
    }
    next();
  } catch (error) {
    logger.error('Error reading whether API keys are on', { err: error });
    res.status(500).json({ error: 'Internal Server Error', message: failedTo('read the API key setting') });
  }
}

router.use(requireAuth, signedInSessionOnly, keysOnInstance);

async function sessionAccount(req: Request) {
  return prisma.user.findUnique({
    where: { id: req.session.userId! },
    select: { id: true, platformRole: true, apiKeysEnabled: true, isApproved: true, displayName: true, email: true },
  });
}

type Account = NonNullable<Awaited<ReturnType<typeof sessionAccount>>>;

/** The signed-in account if it may hold keys; otherwise answered 403 and null. */
async function keyHolder(req: Request, res: Response): Promise<Account | null> {
  const account = await sessionAccount(req);
  if (!account || !accountMayHoldKeys(account)) {
    res.status(403).json(NOT_ENABLED);
    return null;
  }
  return account;
}

function offeredLevels(req: Request, account: Account) {
  return availableLevels(apiKeyRouteList(req.app as Express), account.platformRole === 'ADMIN');
}

/** The account's own key, or answered 404 and null. */
async function ownKey(req: Request<{ id: string }>, res: Response, account: Account) {
  const row = await prisma.apiKey.findFirst({ where: { id: req.params.id, userId: account.id } });
  if (!row) res.status(404).json(NOT_FOUND);
  return row;
}

/** A line in the activity log about one of the caller's own keys: never the key or its hash. */
async function logKey(req: Request, action: string, row: { id: string; name: string; prefix: string; permissions: unknown; expiresAt: Date | null }): Promise<void> {
  await writeSystemLog({
    level: 'INFO',
    message: `${action} the API key "${row.name}" (${row.prefix}…)`,
    userId: req.session.userId ?? null,
    context: {
      apiKeyId: row.id,
      prefix: row.prefix,
      permissions: storedPermissions(row.permissions),
      expiresAt: row.expiresAt?.toISOString() ?? null,
    },
  });
}

function validationError(res: Response, message: string): void {
  res.status(400).json({ error: 'Validation Error', message });
}

/** An expiry the client sent, refused when it is not in the future. */
function futureExpiry(value: string | null, res: Response): Date | null | false {
  if (value === null) return null;
  const at = new Date(value);
  if (at.getTime() <= Date.now()) {
    validationError(res, 'The expiry must be in the future');
    return false;
  }
  return at;
}

/** Held on each route that may check a password: the per-address hashing cap and the wrong-password allowance. */
const passwordChecked = [hashingPerAddressWhen(asksForPassword), passwordCheckLimiter] as const;

/**
 * The account as `password` confirmed it, for the change to ask again
 * (holdToPassword); where that is not its current one, answered (400 when
 * missing, 401 when wrong, which counts against passwordCheckLimiter, 503 when
 * the server is too busy to check) and null.
 */
async function confirmedPassword(req: Request, res: Response, account: Account, password: string | undefined, action: string): Promise<ConfirmedAccount | null> {
  const row = await prisma.user.findUnique({ where: { id: account.id }, select: { id: true, passwordHash: true } });
  if (!row) {
    res.status(404).json({ error: 'Not Found', message: 'User not found' });
    return null;
  }
  try {
    const confirmed = await confirmIdentity(req, row, password, {
      missing: `Enter your current password to ${action}`,
      wrong: 'Current password is incorrect',
    });
    if (confirmed.ok) return row;
    if (confirmed.wrongPassword) passwordCheckLimiter.recordFailure(req);
    res.status(confirmed.status).json(confirmed.body);
    return null;
  } catch (error) {
    if (answeredBusy(res, error)) return null;
    throw error;
  }
}

const RANK: Record<Level, number> = { none: 0, read: 1, write: 2 };

/**
 * Whether a change lets a key reach more: a higher level for any permission,
 * the "*" floor counted, a higher floor itself (which also reaches areas
 * added later), or an expiry later than the stored one or none at all.
 */
function widens(
  stored: { permissions: KeyPermissions; expiresAt: Date | null },
  next: { permissions?: KeyPermissions; expiresAt?: Date | null }
): boolean {
  if (next.permissions !== undefined) {
    const floor = (perms: KeyPermissions): Level => {
      const value = perms[ALL_PERMISSIONS];
      return isLevel(value) ? value : 'none';
    };
    if (RANK[floor(next.permissions)] > RANK[floor(stored.permissions)]) return true;
    for (const id of PERMISSION_IDS) {
      if (RANK[grantedLevel(next.permissions, id)] > RANK[grantedLevel(stored.permissions, id)]) return true;
    }
  }
  if (next.expiresAt !== undefined && stored.expiresAt !== null) {
    if (next.expiresAt === null || next.expiresAt.getTime() > stored.expiresAt.getTime()) return true;
  }
  return false;
}

function checkedPermissions(raw: unknown, req: Request, res: Response, account: Account): KeyPermissions | null {
  try {
    return normalizePermissions(raw, offeredLevels(req, account));
  } catch (error) {
    validationError(res, error instanceof Error ? error.message : 'Invalid permissions');
    return null;
  }
}

/**
 * GET /api/api-keys
 * Your keys, newest first, never their secrets. `?all=true`: every account's,
 * for administrators.
 */
router.get('/', async (req: Request, res: Response) => {
  try {
    const all = req.query.all === 'true';
    if (all) {
      if (req.session.platformRole !== 'ADMIN') {
        return res.status(403).json({ error: 'Forbidden', message: 'Admin access required' });
      }
      const rows = await prisma.apiKey.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: { user: { select: { displayName: true, email: true } } },
      });
      return res.json({ apiKeys: rows.map((row) => serializeApiKey(row, row.user)) });
    }
    // One's own list needs no API keys: an account that has lost them still
    // sees the keys it holds, to revoke them.
    const rows = await prisma.apiKey.findMany({ where: { userId: req.session.userId! }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    return res.json({ apiKeys: rows.map((row) => serializeApiKey(row)) });
  } catch (error) {
    logger.error('Error listing API keys', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('list API keys') });
  }
});

/**
 * GET /api/api-keys/permissions
 * The permissions your keys can be given, each with the levels your account
 * is offered (the administration ones to administrators only) and whether
 * "Everything" raises it.
 */
router.get('/permissions', async (req: Request, res: Response) => {
  try {
    const account = await keyHolder(req, res);
    if (!account) return;
    const levels = offeredLevels(req, account);
    const permissions = PERMISSION_IDS.flatMap((id) => {
      const offered = levels[id];
      if (!offered) return [];
      const spec = PERMISSIONS[id];
      return [{ id, name: spec.name, description: spec.description, group: spec.group, levels: offered, inEverything: floorReaches(id) }];
    });
    return res.json({ permissions });
  } catch (error) {
    logger.error('Error listing API key permissions', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('list API key permissions') });
  }
});

/**
 * POST /api/api-keys
 * Make a key that acts as you. Answers the key itself once, in `key`; only its
 * hash is kept.
 */
router.post('/', ...passwordChecked, async (req: Request, res: Response) => {
  try {
    const account = await keyHolder(req, res);
    if (!account) return;
    const parsed = createApiKeySchema.safeParse(req.body ?? {});
    if (!parsed.success) return validationError(res, firstIssueMessage(parsed.error, 'Invalid API key'));
    const permissions = checkedPermissions(parsed.data.permissions, req, res, account);
    if (!permissions) return;
    const expiresAt = futureExpiry(parsed.data.expiresAt, res);
    if (expiresAt === false) return;
    const confirmed = await confirmedPassword(req, res, account, parsed.data.currentPassword, 'make an API key');
    if (!confirmed) return;
    const { key, keyHash, prefix } = issueApiKey();
    const row = await writeAsSender(req, async (tx) => {
      await holdToPassword(tx, confirmed);
      await roomForOneMore(tx, 'api-keys', account.id, MAX_API_KEYS_PER_ACCOUNT, () => tx.apiKey.count({ where: { userId: account.id } }));
      return tx.apiKey.create({
        data: { userId: account.id, name: parsed.data.name, permissions, expiresAt, keyHash, prefix },
      });
    });
    await logKey(req, 'Made', row);
    return res.status(201).json({ apiKey: serializeApiKey(row), key });
  } catch (error) {
    if (error instanceof TooManyOwned) {
      return res.status(409).json({
        error: 'Conflict',
        message: `An account can hold at most ${MAX_API_KEYS_PER_ACCOUNT} API keys. Revoke one you no longer use first.`,
      });
    }
    if (answeredReplaced(req, res, error, passwordCheckLimiter, 'Current password is incorrect')) return;
    if (answeredBusy(res, error)) return;
    logger.error('Error creating an API key', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('create the API key', 'It may have been made all the same, and a key is shown only once: revoke it if it is in the list, then create another.') });
  }
});

/**
 * PATCH /api/api-keys/:id
 * Rename one of your keys, or change its permissions or expiry. An expiry left
 * out stays as it is; null makes the key never expire. A change that lets the
 * key reach more or last longer asks for the current password, decided on the
 * whole change before any of it is stored.
 */
router.patch('/:id', ...passwordChecked, async (req: Request<{ id: string }>, res: Response) => {
  try {
    const account = await keyHolder(req, res);
    if (!account) return;
    const parsed = updateApiKeySchema.safeParse(req.body ?? {});
    if (!parsed.success) return validationError(res, firstIssueMessage(parsed.error, 'Invalid API key'));
    const row = await ownKey(req, res, account);
    if (!row) return;
    const data: { name?: string; permissions?: KeyPermissions; expiresAt?: Date | null } = {};
    if (parsed.data.name !== undefined) data.name = parsed.data.name;
    if (parsed.data.permissions !== undefined) {
      const permissions = checkedPermissions(parsed.data.permissions, req, res, account);
      if (!permissions) return;
      data.permissions = permissions;
    }
    if (parsed.data.expiresAt !== undefined) {
      const expiresAt = futureExpiry(parsed.data.expiresAt, res);
      if (expiresAt === false) return;
      data.expiresAt = expiresAt;
    }
    const stored = { permissions: storedPermissions(row.permissions), expiresAt: row.expiresAt };
    const wider = widens(stored, data);
    const confirmed = wider ? await confirmedPassword(req, res, account, parsed.data.currentPassword, 'widen an API key') : null;
    if (wider && !confirmed) return;
    const updated = await writeAsSender(req, async (tx) => {
      if (confirmed) await holdToPassword(tx, confirmed);
      return tx.apiKey.update({ where: { id: row.id }, data });
    });
    await logKey(req, 'Changed', updated);
    return res.json({ apiKey: serializeApiKey(updated) });
  } catch (error) {
    if (answeredReplaced(req, res, error, passwordCheckLimiter, 'Current password is incorrect')) return;
    if (answeredBusy(res, error)) return;
    logger.error('Error updating an API key', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('update the API key') });
  }
});

/**
 * POST /api/api-keys/:id/regenerate
 * A new secret for one of your keys, with the same name and permissions. The
 * old one stops working at once.
 */
router.post('/:id/regenerate', ...passwordChecked, async (req: Request<{ id: string }>, res: Response) => {
  try {
    const account = await keyHolder(req, res);
    if (!account) return;
    const parsed = regenerateApiKeySchema.safeParse(req.body ?? {});
    if (!parsed.success) return validationError(res, firstIssueMessage(parsed.error, 'Invalid request'));
    const row = await ownKey(req, res, account);
    if (!row) return;
    // A new secret for an expired key would not work either.
    if (isExpired(row.expiresAt)) {
      return validationError(res, 'This key has expired. Give it a new expiry before regenerating it.');
    }
    const confirmed = await confirmedPassword(req, res, account, parsed.data.currentPassword, 'regenerate an API key');
    if (!confirmed) return;
    const { key, keyHash, prefix } = issueApiKey();
    const updated = await writeAsSender(req, async (tx) => {
      await holdToPassword(tx, confirmed);
      return tx.apiKey.update({ where: { id: row.id }, data: { keyHash, prefix, lastUsedAt: null } });
    });
    await logKey(req, 'Regenerated', updated);
    return res.json({ apiKey: serializeApiKey(updated), key });
  } catch (error) {
    if (answeredReplaced(req, res, error, passwordCheckLimiter, 'Current password is incorrect')) return;
    if (answeredBusy(res, error)) return;
    logger.error('Error regenerating an API key', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('regenerate the API key', 'The old key may not work any more, so try again to be shown a new one.') });
  }
});

/**
 * DELETE /api/api-keys/:id
 * Revoke a key: one's own, whether or not the account still holds API keys,
 * or, for an administrator, anyone's.
 */
router.delete('/:id', async (req: Request<{ id: string }>, res: Response) => {
  try {
    const userId = req.session.userId!;
    const row = await prisma.apiKey.findFirst({
      where: { id: req.params.id, ...(req.session.platformRole !== 'ADMIN' && { userId }) },
      include: { user: { select: { email: true } } },
    });
    if (!row) return res.status(404).json(NOT_FOUND);
    if (row.userId === userId) {
      await writeAsSender(req, (tx) => tx.apiKey.deleteMany({ where: { id: row.id } }));
      await logKey(req, 'Revoked', row);
    } else {
      await changeAsAdmin(whoSent(req), (tx) => tx.apiKey.deleteMany({ where: { id: row.id } }));
      await writeAdminLog(userId, `Revoked the API key "${row.name}" of ${row.user.email}`, 'WARNING', {
        targetUserId: row.userId,
      });
    }
    return res.status(204).end();
  } catch (error) {
    if (error instanceof NotAnAdminNow) return res.status(404).json(NOT_FOUND);
    if (answeredBusy(res, error)) return;
    logger.error('Error revoking an API key', { err: error });
    return res.status(500).json({ error: 'Internal Server Error', message: failedTo('revoke the API key') });
  }
});

export default router;
