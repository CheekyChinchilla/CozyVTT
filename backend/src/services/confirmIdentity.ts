/**
 * Asking a signed-in person to prove they are still the account's owner,
 * before a change that outlives their session: a password or email change, an
 * API key, two-factor settings, deleting the account.
 *
 * Their current password does. An account with no password signs in again at
 * the OpenID Connect provider (GET /api/auth/openid/confirm), which counts for
 * one change within five minutes.
 */

import type { Request } from 'express';
import type { Prisma, User } from '@prisma/client';
import { Refused } from '../utils/refused';
import { verifyPassword } from './auth';

export const PROVIDER_CONFIRMATION_MS = 5 * 60 * 1000;

/** Machine-readable, so the pages can offer the provider instead of a password field. */
export const CONFIRM_WITH_PROVIDER = 'CONFIRM_WITH_PROVIDER';

/** Thrown where the password that was checked for a change is the account's no more by the time it is made. It is answered, and counted, as a wrong one is. */
export class PasswordReplaced extends Refused {}

/** The account a change was confirmed for, with the password that was checked, or null where it had none, and what to throw where it has another by now. */
export type ConfirmedAccount = Pick<User, 'id' | 'passwordHash'> & { replaced: () => PasswordReplaced };

/**
 * Ask, in a change its owner confirmed, that the account still has the
 * password that was checked. The change may have waited since, and whoever
 * took the account back meanwhile must not find it changed by someone who
 * knew the old one. Nobody replaces it until the change ends. Throws
 * PasswordReplaced otherwise.
 */
export async function holdToPassword(tx: Prisma.TransactionClient, { id, passwordHash, replaced }: ConfirmedAccount): Promise<void> {
  // The lock an UPDATE takes, since most of these change the account next.
  const [held] = await tx.$queryRaw<Pick<User, 'passwordHash'>[]>`SELECT "passwordHash" FROM "User" WHERE id = ${id} FOR NO KEY UPDATE`;
  if (held === undefined || held.passwordHash !== passwordHash) throw replaced();
}

/**
 * The account, once this is known to be its owner; refused otherwise.
 * `missing` and `wrong` are the route's own messages for a missing and a wrong
 * password, and a wrong one is counted by `limiter`.
 */
export async function confirmIdentity(
  req: Request,
  { id, passwordHash }: Pick<User, 'id' | 'passwordHash'>,
  password: string | undefined,
  { missing, wrong, limiter }: { missing: string; wrong: string; limiter: { recordFailure(req: Request): void } },
): Promise<ConfirmedAccount> {
  const wrongPassword = () => {
    limiter.recordFailure(req);
    return new PasswordReplaced({ status: 401, error: 'Authentication Failed', message: wrong });
  };
  if (passwordHash === null) {
    const at = req.session.identityConfirmedAt;
    req.session.identityConfirmedAt = undefined;
    if (at === undefined || Date.now() - at > PROVIDER_CONFIRMATION_MS) {
      throw new Refused({ status: 401, error: 'Confirmation Required', code: CONFIRM_WITH_PROVIDER, message: 'Confirm it is you by signing in again, then try again.' });
    }
  } else {
    if (!password) throw new Refused({ status: 400, error: 'Validation Error', message: missing });
    if (!(await verifyPassword(passwordHash, password))) throw wrongPassword();
  }
  return { id, passwordHash, replaced: wrongPassword };
}
