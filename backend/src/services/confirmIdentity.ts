/**
 * Asking a signed-in person to prove they are still the account's owner,
 * before a change that outlives their session: a password or email change, an
 * API key, two-factor settings, deleting the account.
 *
 * Their current password does. An account with no password signs in again at
 * the OpenID Connect provider (GET /api/auth/openid/confirm), which counts for
 * one change within five minutes.
 */

import type { Request, Response } from 'express';
import type { Prisma, User } from '@prisma/client';
import { verifyPassword } from './auth';

export const PROVIDER_CONFIRMATION_MS = 5 * 60 * 1000;

/** Machine-readable, so the pages can offer the provider instead of a password field. */
export const CONFIRM_WITH_PROVIDER = 'CONFIRM_WITH_PROVIDER';

export type Confirmation =
  | { ok: true }
  | { ok: false; status: 400 | 401; body: { error: string; code?: string; message: string }; wrongPassword: boolean };

/** The answer to a wrong password, in the route's own words, with 401. */
const wrongPassword = (message: string) => ({ error: 'Authentication Failed', message });

/** Thrown where the password that was checked for a change is the account's no more by the time it is made. */
export class PasswordReplaced extends Error {
  constructor() {
    super('The password that confirmed this change has been replaced');
  }
}

/** The account a change was confirmed for, with the password that was checked, or null where it had none. */
export type ConfirmedAccount = Pick<User, 'id' | 'passwordHash'>;

/**
 * Ask, in a change its owner confirmed, that the account still has the
 * password that was checked. The change may have waited since, and whoever
 * took the account back meanwhile must not find it changed by someone who
 * knew the old one. Nobody replaces it until the change ends. Throws
 * PasswordReplaced otherwise, for `answeredReplaced`.
 */
export async function holdToPassword(tx: Prisma.TransactionClient, { id, passwordHash }: ConfirmedAccount): Promise<void> {
  // The lock an UPDATE takes, since most of these change the account next.
  const [held] = await tx.$queryRaw<Pick<User, 'passwordHash'>[]>`SELECT "passwordHash" FROM "User" WHERE id = ${id} FOR NO KEY UPDATE`;
  if (held === undefined || held.passwordHash !== passwordHash) throw new PasswordReplaced();
}

/** Answer a change that `holdToPassword` refused as a wrong password is, counted against the route's limiter, and say whether `error` was such. */
export function answeredReplaced(req: Request, res: Response, error: unknown, limiter: { recordFailure(req: Request): void }, wrong: string): boolean {
  if (!(error instanceof PasswordReplaced)) return false;
  limiter.recordFailure(req);
  res.status(401).json(wrongPassword(wrong));
  return true;
}

/**
 * Whether this is the account's owner. `words` are the route's own messages for
 * a missing and a wrong password. The caller counts a wrong one against its
 * limiter, and answers ServerBusyError (verifyPassword) as ever.
 */
export async function confirmIdentity(
  req: Request,
  user: Pick<User, 'passwordHash'>,
  password: string | undefined,
  words: { missing: string; wrong: string },
): Promise<Confirmation> {
  if (user.passwordHash === null) {
    const at = req.session.identityConfirmedAt;
    req.session.identityConfirmedAt = undefined;
    if (at !== undefined && Date.now() - at <= PROVIDER_CONFIRMATION_MS) return { ok: true };
    return {
      ok: false,
      status: 401,
      wrongPassword: false,
      body: { error: 'Confirmation Required', code: CONFIRM_WITH_PROVIDER, message: 'Confirm it is you by signing in again, then try again.' },
    };
  }
  if (!password) return { ok: false, status: 400, wrongPassword: false, body: { error: 'Validation Error', message: words.missing } };
  if (await verifyPassword(user.passwordHash, password)) return { ok: true };
  return { ok: false, status: 401, wrongPassword: true, body: wrongPassword(words.wrong) };
}
