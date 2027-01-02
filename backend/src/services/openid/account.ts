/**
 * Which CozyVTT account a person at the OpenID Connect provider signs in to,
 * and what the provider's groups and permissions give it.
 *
 * An account is found by the provider's issuer and its id for the person,
 * which never change hands. Its owner links it from their profile, or it is
 * found once by email when an administrator has turned that on.
 */

import type { Request } from 'express';
import { Prisma, type PlatformRole, type User } from '@prisma/client';
import { getSystemSettings } from '../systemSettings';
import type { SignInSettings } from '../signInSettings';
import { changeThatWaits, theServerFor } from '../changeThatWaits';
import { holdToPassword, type ConfirmedAccount } from '../confirmIdentity';
import { writeAsSender } from '../gmNow';
import { isOnlyAdmin } from '../platformAdmins';
import { restartAdminMfaGrace } from '../adminMfaPolicy';
import { destroyUserLoginSessions } from '../sessionStore';
import { writeSystemLog } from '../systemLog';
import { voidOutstandingResetLinks } from '../passwordResetTokens';
import { endLiveSockets } from '../../websocket/utils';
import { validateEmail } from '../../utils/validation';
import { parseDisplayName } from '../../validators/users';
import type { Claims, ProviderIdentity } from './provider';

/** Why someone the provider vouches for is not signed in. The sign-in page has a sentence for each. */
export type Refusal = 'connected_elsewhere' | 'no_group' | 'no_permissions' | 'no_account' | 'no_email' | 'email_taken' | 'pending';

export class SignInRefused extends Error {
  constructor(readonly reason: Refusal) {
    super(reason);
    this.name = 'SignInRefused';
  }
}

/** Case aside, and without the slash Keycloak puts before a top-level group. `/team/admin` is not `admin`. */
function groupKey(name: string): string {
  const key = name.trim().toLowerCase();
  return key.startsWith('/') && !key.includes('/', 1) ? key.slice(1) : key;
}

/**
 * The role the provider's groups give: undefined when they decide nothing, null when they give none.
 * Only a group the administrator named makes an administrator; with none named, groups make none.
 */
export function roleFromGroups(claims: Claims, settings: SignInSettings): PlatformRole | null | undefined {
  if (!settings.groupsClaim) return undefined;
  const claim = claims[settings.groupsClaim];
  const names = Array.isArray(claim) ? claim : typeof claim === 'string' ? claim.split(/[,\s]+/) : [];
  const groups = new Set(names.filter((name) => typeof name === 'string').map(groupKey).filter((key) => key !== ''));
  if (groups.has(groupKey(settings.adminGroup))) return 'ADMIN';
  if (groups.has(groupKey(settings.userGroup || 'user'))) return 'USER';
  return null;
}

/** The permission flags the provider sets on a non-admin account. */
export function grantsFromClaims(claims: Claims, settings: SignInSettings): Partial<Pick<User, 'apiKeysEnabled' | 'globalAssetManager' | 'templateEditor'>> | null {
  const claim = claims[settings.permissionsClaim];
  if (typeof claim !== 'object' || claim === null || Array.isArray(claim)) return null;
  const { apiKeys, globalAssets, templateEditor } = claim as Record<string, unknown>;
  return {
    ...(typeof apiKeys === 'boolean' && { apiKeysEnabled: apiKeys }),
    ...(typeof globalAssets === 'boolean' && { globalAssetManager: globalAssets }),
    ...(typeof templateEditor === 'boolean' && { templateEditor }),
  };
}

function emailFrom(claims: Claims): string | null {
  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
  return validateEmail(email) && !/[<>]/.test(email) ? email : null;
}

function displayNameFrom(claims: Claims, email: string): string {
  for (const candidate of [claims.name, claims.nickname, claims.preferred_username, email.split('@')[0]]) {
    const parsed = parseDisplayName(candidate);
    if (parsed.ok) return parsed.name;
  }
  return 'New player';
}

/**
 * The account that may be linked by its email: one not already linked to this
 * provider, and only when the provider says the address is verified. Without
 * that, whoever can type an address into their profile at the provider could
 * take the account that has it.
 *
 * An administrator's account is never linked this way, since whoever the
 * provider gives that address would run the instance. Its owner connects it
 * from their profile, as the refusal's sentence says.
 */
async function accountToLink(tx: Prisma.TransactionClient, identity: ProviderIdentity, email: string | null, settings: SignInSettings) {
  if (settings.matchBy !== 'email' || email === null || identity.claims.email_verified !== true) return null;
  const account = await tx.user.findUnique({ where: { email } });
  if (!account || account.oidcIssuer === identity.issuer) return null;
  if (account.platformRole === 'ADMIN') throw new SignInRefused('email_taken');
  return account;
}

/**
 * Let the person `identity` names sign in to `account`, whose owner has just
 * proved they hold both, if it still has the password they gave
 * (holdToPassword). No email address comes into it, so this works with a
 * provider that verifies none, and the account keeps its password.
 * `req` is the request that asks for it: nothing is connected for a browser
 * that signed out while the provider was asked.
 */
export async function connectAccount(req: Request, account: ConfirmedAccount, { issuer, subject }: ProviderIdentity): Promise<void> {
  const userId = account.id;
  try {
    await writeAsSender(req, async (tx) => {
      await holdToPassword(tx, account);
      await tx.user.update({ where: { id: userId }, data: { oidcIssuer: issuer, oidcSubject: subject } });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new SignInRefused('connected_elsewhere');
    throw error;
  }
  await writeSystemLog({ level: 'WARNING', message: 'Connected their account to the OpenID Connect provider', userId, context: { targetUserId: userId, issuer } });
}

/**
 * Find, link or make the account, and bring its role and permissions in step.
 * Throws SignInRefused when the person may not sign in.
 */
export async function accountFor(identity: ProviderIdentity, settings: SignInSettings): Promise<User> {
  const { issuer, subject, claims } = identity;
  const role = roleFromGroups(claims, settings);
  if (role === null) throw new SignInRefused('no_group');
  const grants = settings.permissionsClaim ? grantsFromClaims(claims, settings) : {};
  const email = emailFrom(claims);
  const { requireAdminApproval } = await getSystemSettings();

  type Outcome = { user: User; was: PlatformRole; event: 'found' | 'linked' | 'created' };
  let outcome: Outcome;
  try {
    outcome = await changeThatWaits(theServerFor(`${issuer} ${subject}`), async (tx): Promise<Outcome> => {
      const linked = await tx.user.findUnique({ where: { oidcIssuer_oidcSubject: { oidcIssuer: issuer, oidcSubject: subject } } });
      const existing = linked ?? (await accountToLink(tx, identity, email, settings));
      const nextRole = role ?? existing?.platformRole ?? 'USER';
      if (nextRole !== 'ADMIN' && grants === null) throw new SignInRefused('no_permissions');

      if (!existing) {
        if (!settings.autoRegister) throw new SignInRefused('no_account');
        if (email === null) throw new SignInRefused('no_email');
        if (await tx.user.findUnique({ where: { email }, select: { id: true } })) throw new SignInRefused('email_taken');
        // Only an address the provider vouches for, or whoever types someone
        // else's there takes it here first, and its owner can no longer register.
        if (claims.email_verified !== true) throw new SignInRefused('no_email');
        const user = await tx.user.create({
          data: {
            email,
            displayName: displayNameFrom(claims, email),
            passwordHash: null,
            oidcIssuer: issuer,
            oidcSubject: subject,
            isApproved: !requireAdminApproval,
            platformRole: nextRole,
            ...(nextRole === 'USER' && grants),
          },
        });
        return { user, was: user.platformRole, event: 'created' };
      }

      // The instance keeps an administrator whatever the groups say.
      const demoted = existing.platformRole === 'ADMIN' && nextRole === 'USER';
      const platformRole = demoted && (await isOnlyAdmin(existing.id, tx)) ? 'ADMIN' : nextRole;
      const user = await tx.user.update({
        where: { id: existing.id },
        data: {
          platformRole,
          ...(platformRole === 'USER' && grants),
          ...(!linked && { oidcIssuer: issuer, oidcSubject: subject }),
          // Registration never checks an address, so someone else may have
          // made this account with it and hold its password, authenticator
          // and API keys. From here the provider alone signs it in.
          ...(!linked && {
            passwordHash: null,
            mustChangePassword: false,
            mfaEnabled: false,
            mfaSecret: null,
            mfaBackupCodes: [],
            apiKeys: { deleteMany: {} },
          }),
        },
      });
      if (!linked) await voidOutstandingResetLinks(user.id, tx);
      return { user, was: existing.platformRole, event: linked ? 'found' : 'linked' };
    }, { serializable: true });
  } catch (error) {
    // Another sign-in made an account with this address at the same moment.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new SignInRefused('email_taken');
    throw error;
  }

  const { user, was, event } = outcome;
  // Other sign-ins still carry the old role, or were made with the old
  // password. They end before anything else is waited for, and not in the
  // change itself: that is a serializable transaction, which would be refused
  // whenever one of them wrote its session meanwhile, as every answer does.
  if (user.platformRole !== was || event === 'linked') {
    await destroyUserLoginSessions(user.id);
    await endLiveSockets(user.id, 'Your account changed. Sign in again.');
  }
  const log = (level: 'INFO' | 'WARNING', message: string) =>
    writeSystemLog({ level, message, userId: user.id, context: { targetUserId: user.id, issuer } });
  if (event === 'created') {
    await log(user.platformRole === 'ADMIN' ? 'WARNING' : 'INFO', `Created the account of ${user.email}, with role ${user.platformRole}, at its first sign-in through the OpenID Connect provider`);
  }
  if (event === 'linked') await log('WARNING', `Linked the account of ${user.email} to the OpenID Connect provider, by its email address`);
  if (user.platformRole !== was) {
    if (user.platformRole === 'ADMIN') {
      await restartAdminMfaGrace({ targetUserId: user.id, byUserId: user.id, level: 'WARNING', message: `Made ${user.email} an administrator, from the groups the OpenID Connect provider gives` });
    } else {
      await log('WARNING', `Removed the administrator role from ${user.email}, from the groups the OpenID Connect provider gives`);
    }
  }
  if (!user.isApproved) throw new SignInRefused('pending');
  return user;
}
