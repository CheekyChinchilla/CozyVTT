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
import type { User } from '@prisma/client';
import { verifyPassword } from './auth';

export const PROVIDER_CONFIRMATION_MS = 5 * 60 * 1000;

/** Machine-readable, so the pages can offer the provider instead of a password field. */
export const CONFIRM_WITH_PROVIDER = 'CONFIRM_WITH_PROVIDER';

export type Confirmation =
  | { ok: true }
  | { ok: false; status: 400 | 401; body: { error: string; code?: string; message: string }; wrongPassword: boolean };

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
  return { ok: false, status: 401, wrongPassword: true, body: { error: 'Authentication Failed', message: words.wrong } };
}
