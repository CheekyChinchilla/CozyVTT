import { Router, Request, Response } from 'express';
import { requireAuth, requireAdmin } from '../middleware/auth';
import { passwordCheckLimiter, accountLoginLimiter, accountLoginKey, signInLockedUntil, asksForPassword } from '../middleware/authLimiters';
import { hashingPerAddress, hashingPerAddressWhen } from '../middleware/hashingPerAddress';
import { takeEmailChangeTurn, EMAIL_CHANGE_LIMIT_MESSAGE } from '../middleware/emailChangeLimiter';
import { prisma } from '../config/database';
import { Prisma, type User } from '@prisma/client';
import { toJson } from '../utils/prisma-json';
import { sanitizeUser, hashPassword, answeredBusy } from '../services/auth';
import { answeredReplaced, confirmIdentity, holdToPassword } from '../services/confirmIdentity';
import { getSignInConfig, ownEmailChangeAllowed, OWN_EMAIL_HELD_BY_PROVIDER } from '../services/signInSettings';
import { validateEmail, sanitizeInput } from '../utils/validation';
import { LINK_NOT_SENT, beforeAnEmail, isSmtpConfigured, sendPasswordResetEmail, sendEmailChangedNotice } from '../services/email';
import { destroyUserLoginSessions } from '../services/sessionStore';
import { voidOutstandingResetLinks, issueResetToken, RESET_LINK_TTL_MS } from '../services/passwordResetTokens';
import { changeAsAdmin, isOnlyAdmin } from '../services/platformAdmins';
import { endLiveSockets, announceRosterChange } from '../websocket/utils';
import { UpdateUserPreferencesSchema, type UserPreferences } from '../validators/userPreferences';
import { parseDisplayName, parseAvatarUrl } from '../validators/users';
import crypto from 'crypto';
import logger from '../utils/logger';
import { deleteAccount, removePersonalFilesAfterwards, runsCampaignsMessage } from '../services/accountDeletion';
import { changeThatWaits } from '../services/changeThatWaits';
import { removeAvatars } from '../services/avatars';
import { waitAMomentFor } from '../utils/backgroundWork';
import { writeSystemLog, writeAdminLog } from '../services/systemLog';
import { assertSignedInSession } from '../middleware/apiKeys';
import { restartAdminMfaGrace } from '../services/adminMfaPolicy';

/**
 * User Management Routes
 * User Management Endpoints
 */

const router = Router();

/**
 * GET /api/users
 * List all users (Admin only), each with `signInLockedUntil`: when the
 * account's sign-in lock ends, or null.
 * Requires: Admin role
 */
router.get('/', requireAuth, requireAdmin, async (_req: Request, res: Response) => {
  try {
    const users = await prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
    });

    // Sanitize all users before returning
    const sanitizedUsers = users.map((user) => ({
      ...sanitizeUser(user),
      hasPassword: user.passwordHash !== null,
      signInLockedUntil: signInLockedUntil(user)?.toISOString() ?? null,
    }));

    return res.status(200).json({ users: sanitizedUsers });
  } catch (error) {
    logger.error('Error fetching users', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to fetch users',
    });
  }
});

/**
 * GET /api/users/:id
 * Get specific user
 * Requires: Authentication (users can view their own profile, admins can view any)
 */
router.get('/:id', requireAuth, async (req: Request<{ id: string }>, res: Response) => {
  try {
    const { id } = req.params;
    const requestingUserId = req.session.userId;
    const isAdmin = req.session.platformRole === 'ADMIN';

    // Check authorization: user can only view their own profile unless admin
    if (id !== requestingUserId && !isAdmin) {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'You do not have permission to view this user',
      });
    }

    const user = await prisma.user.findUnique({
      where: { id },
    });

    if (!user) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'User not found',
      });
    }

    return res.status(200).json({ user: sanitizeUser(user) });
  } catch (error) {
    logger.error('Error fetching user', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to fetch user',
    });
  }
});

/** A bio as it is stored: null clears it, and anything else is its text, trimmed and cut at 500 characters. Undefined where none is sent. */
const bioSent = (sent: unknown): string | null | undefined => (sent === undefined || sent === null ? sent : sanitizeInput(String(sent)).slice(0, 500));

/**
 * PUT /api/users/:id
 * Update user profile
 * Requires: Authentication (users can update their own profile, admins can update any)
 * Allowed fields: displayName, email, avatarUrl (own avatar address or null), bio
 * Admins can also update: platformRole, globalAssetManager, templateEditor,
 * apiKeysEnabled
 * An API key may change none of email, platformRole and the permissions; it is
 * answered 403 (middleware/apiKeys.ts assertSignedInSession).
 * Changing your own email needs currentPassword and is capped per account
 * (EMAIL_CHANGES_PER_HOUR); an admin changing someone else's needs neither.
 */
router.put('/:id', requireAuth, hashingPerAddressWhen(asksForPassword), passwordCheckLimiter, async (req: Request<{ id: string }>, res: Response) => {
  try {
    const { id } = req.params;
    const requestingUserId = req.session.userId;
    const isAdmin = req.session.platformRole === 'ADMIN';
    const {
      displayName,
      email,
      avatarUrl,
      platformRole,
      globalAssetManager,
      templateEditor,
      apiKeysEnabled,
    } = req.body;
    const currentPassword = typeof req.body.currentPassword === 'string' ? req.body.currentPassword : undefined;
    const bio = bioSent(req.body.bio);

    // Check authorization: user can only update their own profile unless admin
    if (id !== requestingUserId && !isAdmin) {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'You do not have permission to update this user',
      });
    }

    // Check if user exists
    const existingUser = await prisma.user.findUnique({
      where: { id },
    });

    if (!existingUser) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'User not found',
      });
    }

    // What only a signed-in person may change, never an API key: the address
    // reset links go to, a role, and the permissions an administrator grants,
    // API keys among them. Sending the value already stored is no change, so
    // an integration that sends the whole account back still works.
    const changesSignIn =
      (typeof email === 'string' && email.toLowerCase() !== existingUser.email.toLowerCase()) ||
      (platformRole !== undefined && platformRole !== existingUser.platformRole) ||
      (globalAssetManager !== undefined && globalAssetManager !== existingUser.globalAssetManager) ||
      (templateEditor !== undefined && templateEditor !== existingUser.templateEditor) ||
      (apiKeysEnabled !== undefined && apiKeysEnabled !== existingUser.apiKeysEnabled);
    if (changesSignIn && !assertSignedInSession(req, res)) return;

    // Build update data
    const updateData: Prisma.UserUpdateInput = {};

    if (displayName !== undefined) {
      const parsedName = parseDisplayName(displayName);
      if (!parsedName.ok) {
        return res.status(400).json({
          error: 'Bad Request',
          message: parsedName.message,
        });
      }
      updateData.displayName = parsedName.name;
    }

    if (avatarUrl !== undefined) {
      const parsedAvatar = parseAvatarUrl(avatarUrl, id);
      if (!parsedAvatar.ok) {
        return res.status(400).json({
          error: 'Bad Request',
          message: parsedAvatar.message,
        });
      }
      updateData.avatarUrl = parsedAvatar.url;
    }

    // The previous address, when this request changes it.
    let emailChangedFrom: string | null = null;
    // Whether its owner confirmed that with their password, which then has to be theirs still.
    let ownerConfirmed = false;

    if (email !== undefined) {
      // Validate email format
      if (typeof email !== 'string' || !validateEmail(email)) {
        return res.status(400).json({
          error: 'Bad Request',
          message: 'Invalid email format',
        });
      }

      const newEmail = email.toLowerCase();
      if (newEmail !== existingUser.email.toLowerCase()) {
        // Reset links go to this address, so moving it is as good as holding
        // the password. Someone changing their own confirms the password, and
        // before the address is looked up, so a stolen session cannot use this
        // to learn which addresses have accounts. An admin changing someone
        // else's has no password to give.
        if (id === requestingUserId) {
          // While accounts are linked to the provider by email, an address
          // decides who signs in to what, so only an administrator moves one.
          if (!ownEmailChangeAllowed(isAdmin, await getSignInConfig())) {
            return res.status(403).json({
              error: 'Forbidden',
              message: OWN_EMAIL_HELD_BY_PROVIDER,
            });
          }
          // Every attempt counts, whatever its answer, so a known password
          // cannot be used to test address after address
          // (middleware/emailChangeLimiter).
          const turn = takeEmailChangeTurn(id);
          if (!turn.allowed) {
            res.setHeader('Retry-After', String(turn.retryAfterSeconds));
            return res.status(429).json({ error: 'Rate Limited', message: EMAIL_CHANGE_LIMIT_MESSAGE });
          }
          // A wrong one counts against passwordCheckLimiter, shared with the
          // password change and account deletion.
          const confirmed = await confirmIdentity(req, existingUser, currentPassword, {
            missing: 'Enter your current password to change your email address',
            wrong: 'Current password is incorrect',
          });
          if (!confirmed.ok) {
            if (confirmed.wrongPassword) passwordCheckLimiter.recordFailure(req);
            return res.status(confirmed.status).json(confirmed.body);
          }
          ownerConfirmed = true;
        }

        // Check if email is already taken by another user
        const emailExists = await prisma.user.findFirst({
          where: {
            email: newEmail,
            id: { not: id },
          },
        });

        if (emailExists) {
          return res.status(400).json({
            error: 'Bad Request',
            message: 'Email already in use',
          });
        }

        updateData.email = newEmail;
        emailChangedFrom = existingUser.email;
      }
    }

    if (bio !== undefined) updateData.bio = bio;

    // Only admins can update platformRole
    if (platformRole !== undefined) {
      if (!isAdmin) {
        return res.status(403).json({
          error: 'Forbidden',
          message: 'Only admins can update platform roles',
        });
      }

      // Validate platformRole
      if (platformRole !== 'ADMIN' && platformRole !== 'USER') {
        return res.status(400).json({
          error: 'Bad Request',
          message: 'Invalid platform role',
        });
      }

      updateData.platformRole = platformRole;
    }

    // Only admins can grant/revoke globalAssetManager
    if (globalAssetManager !== undefined) {
      if (!isAdmin) {
        return res.status(403).json({
          error: 'Forbidden',
          message: 'Only admins can update the global asset manager permission',
        });
      }

      if (typeof globalAssetManager !== 'boolean') {
        return res.status(400).json({
          error: 'Bad Request',
          message: 'globalAssetManager must be a boolean',
        });
      }

      updateData.globalAssetManager = globalAssetManager;
    }

    // Only admins can grant/revoke templateEditor
    if (templateEditor !== undefined) {
      if (!isAdmin) {
        return res.status(403).json({
          error: 'Forbidden',
          message: 'Only admins can update the template editor permission',
        });
      }

      if (typeof templateEditor !== 'boolean') {
        return res.status(400).json({
          error: 'Bad Request',
          message: 'templateEditor must be a boolean',
        });
      }

      updateData.templateEditor = templateEditor;
    }

    // Only admins can grant/revoke API keys. Admins hold them regardless.
    if (apiKeysEnabled !== undefined) {
      if (!isAdmin) {
        return res.status(403).json({
          error: 'Forbidden',
          message: 'Only admins can update the API key permission',
        });
      }

      if (typeof apiKeysEnabled !== 'boolean') {
        return res.status(400).json({
          error: 'Bad Request',
          message: 'apiKeysEnabled must be a boolean',
        });
      }

      updateData.apiKeysEnabled = apiKeysEnabled;
    }

    // Perform update. A new address also voids every unused reset or
    // invitation link, in the same transaction, so a link already sent to the
    // old address cannot set the password afterwards. A request that sets the
    // role to USER reads the account again inside a serializable transaction
    // and decides there whether it takes the admin role away, which must leave
    // the instance an admin (services/platformAdmins): the read above can be
    // behind a promotion that landed since. What an administrator changes is
    // changed only if they still are one by then.
    type Written =
      | { kind: 'written'; before: User; row: User }
      | { kind: 'only-admin' }
      | { kind: 'gone' };
    const toUser = updateData.platformRole === 'USER';
    const write = async (tx: Prisma.TransactionClient): Promise<Written> => {
      if (ownerConfirmed) await holdToPassword(tx, existingUser);
      let before = existingUser;
      if (toUser) {
        const current = await tx.user.findUnique({ where: { id } });
        if (!current) return { kind: 'gone' };
        if (current.platformRole === 'ADMIN' && await isOnlyAdmin(id, tx)) return { kind: 'only-admin' };
        before = current;
      }
      const row = await tx.user.update({ where: { id }, data: updateData });
      if (emailChangedFrom !== null) await voidOutstandingResetLinks(id, tx);
      return { kind: 'written', before, row };
    };
    const written = isAdmin
      ? await changeAsAdmin(requestingUserId!, write, toUser ? { serializable: true } : {})
      : await changeThatWaits(requestingUserId, write);
    if (written.kind === 'gone') {
      return res.status(404).json({
        error: 'Not Found',
        message: 'User not found',
      });
    }
    if (written.kind === 'only-admin') {
      return res.status(409).json({
        error: 'Conflict',
        message: id === requestingUserId
          ? 'You are the only admin on this instance. Promote another user to admin before removing your own admin role.'
          : 'This is the only admin on this instance. Promote another user to admin first.',
      });
    }
    // The account as it was when written: the logging and sign-out below
    // compare against it, not against the earlier read.
    const stored = written.before;
    const updatedUser = written.row;

    // Clearing the avatar removes the pictures too, so none is left to be
    // served or brought back. The profile is already changed; a picture that
    // cannot be removed is logged and leaves the request answered.
    if (updateData.avatarUrl === null) {
      await waitAMomentFor("a cleared avatar's pictures removed", async () => {
        await removeAvatars(id).catch((err: unknown) => logger.error('Avatar cleared, but its pictures were not all removed', { err, userId: id }));
      });
    }

    // Tell the old address, which is the one the owner still reads if the
    // change was not theirs. Best-effort: the change is made either way.
    if (emailChangedFrom !== null && isSmtpConfigured()) {
      await waitAMomentFor('the notice of a changed address', async () => {
        await sendEmailChangedNotice(emailChangedFrom, updatedUser.email, updatedUser.displayName)
          .catch((err: unknown) => logger.error('Failed to send email-changed notice', { err, userId: id }));
      });
    }

    // What an administrator changed, for the activity log: the permissions on
    // any account, and the profile of someone else's. A role change has its
    // own line below. Compared against what was stored, so saving the same
    // values again writes nothing.
    if (isAdmin) {
      const changes = adminChangesTo(stored, updatedUser, id !== requestingUserId);
      const described = describeAdminChanges(changes);
      if (described.length > 0) {
        await writeAdminLog(
          requestingUserId!,
          `Changed the account of ${stored.email}: ${described.join('; ')}`,
          changes.email ? 'WARNING' : 'INFO',
          { targetUserId: id, changes: toJson(changes) }
        );
      }
    }

    // The session carries platformRole from the moment it was created and
    // nothing re-reads it, so a demotion would otherwise leave the person
    // holding admin until they signed out. Compared against what was stored, so
    // setting the role to what it already was signs nobody out.
    //
    // globalAssetManager, templateEditor and apiKeysEnabled are deliberately not session fields
    // and are read from the database where they are used, so changing one
    // already takes effect on the next request and needs no sign-out.
    if (updateData.platformRole !== undefined && updateData.platformRole !== stored.platformRole) {
      // A role change goes to the admins' activity log. A promotion's line
      // also starts the account's 7 days to set up MFA (services/adminMfaPolicy).
      if (updateData.platformRole === 'ADMIN') {
        await restartAdminMfaGrace({
          targetUserId: id,
          byUserId: requestingUserId!,
          level: 'WARNING',
          message: `Made ${updatedUser.email} an administrator`,
        });
      } else {
        await writeSystemLog({
          level: 'WARNING',
          message: `Removed the administrator role from ${updatedUser.email}`,
          userId: requestingUserId,
          context: { targetUserId: id },
        });
      }
      await destroyUserLoginSessions(id);
      await endLiveSockets(id, 'Your platform role changed. Sign in again.');
    }

    return res.status(200).json({
      message: 'User updated successfully',
      user: sanitizeUser(updatedUser),
    });
  } catch (error) {
    if (answeredReplaced(req, res, error, passwordCheckLimiter, 'Current password is incorrect')) return;
    if (answeredBusy(res, error)) return;
    // Another account took the new address after the check above.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return res.status(400).json({ error: 'Bad Request', message: 'Email already in use' });
    }
    logger.error('Error updating user', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to update user',
    });
  }
});

/**
 * GET /api/users/:id/preferences
 * Returns the user's stored preferences blob: theme, custom theme colours
 * and font (UserPreferencesSchema).
 * Returns an empty object if the user has not set any preferences yet —
 * frontend layers on top of system defaults.
 *
 * Auth: user can fetch own preferences; admins can fetch anyone's.
 */
router.get('/:id/preferences', requireAuth, async (req: Request<{ id: string }>, res: Response) => {
  try {
    const { id } = req.params;
    const requestingUserId = req.session.userId;
    const isAdmin = req.session.platformRole === 'ADMIN';

    if (id !== requestingUserId && !isAdmin) {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'You do not have permission to view this user\'s preferences',
      });
    }

    const user = await prisma.user.findUnique({
      where: { id },
      select: { id: true, preferences: true },
    });

    if (!user) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'User not found',
      });
    }

    const preferences = (user.preferences as UserPreferences | null) ?? {};
    return res.status(200).json({ preferences });
  } catch (error) {
    logger.error('Error fetching user preferences', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to fetch user preferences',
    });
  }
});

/**
 * PUT /api/users/:id/preferences
 * Partial-merge update — accepts any subset of UserPreferences fields and
 * merges them into the existing preferences JSON. Returns the merged blob.
 *
 * Auth: user can update own preferences; admins can update anyone's
 * (matches existing PUT /:id pattern).
 */
router.put('/:id/preferences', requireAuth, async (req: Request<{ id: string }>, res: Response) => {
  try {
    const { id } = req.params;
    const requestingUserId = req.session.userId;
    const isAdmin = req.session.platformRole === 'ADMIN';

    if (id !== requestingUserId && !isAdmin) {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'You do not have permission to update this user\'s preferences',
      });
    }

    const parsed = UpdateUserPreferencesSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Invalid preferences payload',
        details: parsed.error.flatten(),
      });
    }

    // Merged with what is stored once the change has the row, so that of two
    // sent together neither puts back what the other changed.
    const merge = async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR NO KEY UPDATE`;
      const existing = await tx.user.findUnique({ where: { id }, select: { preferences: true } });
      if (!existing) return null;
      const current = (existing.preferences as UserPreferences | null) ?? {};
      const merged: UserPreferences = { ...current, ...parsed.data };
      return tx.user.update({ where: { id }, data: { preferences: toJson(merged) }, select: { preferences: true } });
    };
    const updated = id === requestingUserId ? await changeThatWaits(id, merge) : await changeAsAdmin(requestingUserId!, merge);

    if (!updated) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'User not found',
      });
    }

    return res.status(200).json({
      message: 'Preferences updated successfully',
      preferences: (updated.preferences as UserPreferences | null) ?? {},
    });
  } catch (error) {
    if (answeredBusy(res, error)) return;
    logger.error('Error updating user preferences', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to update user preferences',
    });
  }
});

/**
 * DELETE /api/users/:id
 * Delete user (Admin only)
 * Requires: Admin role
 * Note: This will cascade delete all related data (campaigns, memberships, etc.)
 */
router.delete('/:id', requireAuth, requireAdmin, async (req: Request<{ id: string }>, res: Response) => {
  try {
    const { id } = req.params;
    const requestingUserId = req.session.userId;

    // Prevent self-deletion
    if (id === requestingUserId) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'You cannot delete your own account',
      });
    }

    // Check if user exists
    const user = await prisma.user.findUnique({
      where: { id },
    });

    if (!user) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'User not found',
      });
    }

    // Count the user's personal assets before deletion. The avatar and those
    // nothing uses go with the account; the rest stay, owned by no one,
    // readable by admins and by any campaign they were shared into.
    const userAssetCount = await prisma.asset.count({
      where: { uploadedById: id, scope: 'USER' },
    });

    // See services/accountDeletion.ts for what stays and what goes.
    const deletion = await deleteAccount(id, req.session.userId);
    if (!deletion.deleted && deletion.refused === 'onlyAdmin') {
      return res.status(409).json({
        error: 'Conflict',
        message: 'This is the only admin on this instance. Promote another user to admin first.',
      });
    }
    if (!deletion.deleted) {
      return res.status(409).json({
        error: 'Conflict',
        message: runsCampaignsMessage(deletion.runs, 'they'),
        campaigns: deletion.runs,
      });
    }
    const campaignIds = deletion.campaignIds;

    await writeAdminLog(requestingUserId!, `Deleted the account of ${user.email}`, 'WARNING', {
      targetUserId: id,
      displayName: user.displayName,
    });

    // The deletion ended the account's sign-ins in its own transaction
    // (services/accountDeletion); the live connections end here.
    await endLiveSockets(id, 'Your account was deleted.');
    announceRosterChange(id, campaignIds, 'member.left');
    removePersonalFilesAfterwards(deletion.personal);

    return res.status(200).json({
      message: 'User deleted successfully',
      deletedUserAssetCount: userAssetCount,
    });
  } catch (error) {
    if (answeredBusy(res, error)) return;
    logger.error('Error deleting user', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to delete user',
    });
  }
});

/**
 * POST /api/users/:id/reset-password
 * Admin can generate a temporary password for a user
 * Requires: Admin role
 * Returns: Temporary password (one-time display)
 */
router.post('/:id/reset-password', requireAuth, requireAdmin, hashingPerAddress, async (req: Request<{ id: string }>, res: Response) => {
  try {
    const { id } = req.params;

    // Changing one's own password asks for the current one (POST
    // /api/auth/change-password); a stolen session must not read a new
    // temporary password for its own account here instead.
    if (id === req.session.userId) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'You cannot reset your own password from here. Use Change Password on your profile, which asks for your current password.',
      });
    }

    // Check if user exists
    const user = await prisma.user.findUnique({
      where: { id },
    });

    if (!user) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'User not found',
      });
    }

    // Generate a secure temporary password
    const temporaryPassword = generateTemporaryPassword();

    // Hash the temporary password
    const passwordHash = await hashPassword(temporaryPassword);

    // Update user's password and set mustChangePassword flag. A reset link
    // issued before this would replace the temporary password, so it is void
    // with it.
    await changeAsAdmin(req.session.userId!, async (tx) => {
      await tx.user.update({
        where: { id },
        data: {
          passwordHash,
          mustChangePassword: true,
        },
      });
      await voidOutstandingResetLinks(id, tx);
    });

    // The wrong passwords counted against the account were guesses at the
    // old one; a locked account opens with the temporary password.
    accountLoginLimiter.forget(accountLoginKey(user.email));

    // End any sessions the user already has open — otherwise they keep full
    // access on the old session and the forced-change gate would only take
    // effect at their next login
    await destroyUserLoginSessions(id);
    await endLiveSockets(id, 'An administrator reset your password. Sign in again.');

    await writeSystemLog({
      level: 'WARNING',
      message: `Reset the password of ${user.email} to a temporary one`,
      userId: req.session.userId,
      context: { targetUserId: id },
    });

    return res.status(200).json({
      message: 'Password reset successfully',
      temporaryPassword,
      mustChangePassword: true,
      notice: 'This temporary password will only be displayed once. The user will be required to change it on next login, and any active sessions have been signed out.',
    });
  } catch (error) {
    if (answeredBusy(res, error)) return;
    logger.error('Error resetting password', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to reset password',
    });
  }
});

/**
 * POST /api/users/:id/send-reset-link
 * Admin sends a password reset email link to a user.
 * Creates a PasswordResetToken and emails the link — SMTP must be configured.
 * Requires: Admin role
 */
router.post('/:id/send-reset-link', requireAuth, requireAdmin, async (req: Request<{ id: string }>, res: Response) => {
  try {
    const { id } = req.params;

    if (!isSmtpConfigured()) {
      return res.status(503).json({
        error: 'Service Unavailable',
        message: 'SMTP is not configured on this instance. Configure SMTP in your .env to use this feature.',
      });
    }

    const user = await prisma.user.findUnique({ where: { id } });

    if (!user) {
      return res.status(404).json({ error: 'Not Found', message: 'User not found' });
    }

    const token = await changeAsAdmin(req.session.userId!, async (tx) => {
      // Invalidate any existing unused tokens for this user
      await voidOutstandingResetLinks(id, tx);
      // Stored as its hash; the token itself goes only into the email.
      return issueResetToken(id, RESET_LINK_TTL_MS, tx);
    }, beforeAnEmail());

    try {
      await sendPasswordResetEmail(user.email, token, user.displayName);
    } catch (err) {
      logger.error('Failed to send a password reset link', { err, userId: id });
      return res.status(502).json(LINK_NOT_SENT);
    }

    await writeAdminLog(req.session.userId!, `Sent a password reset link to ${user.email}`, 'INFO', { targetUserId: id });

    return res.status(200).json({
      message: `Password reset link sent to ${user.email}.`,
    });
  } catch (error) {
    if (answeredBusy(res, error)) return;
    logger.error('Error sending password reset link', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to send password reset link',
    });
  }
});

/** The account fields an administrator's change is logged for. */
type LoggedAccountFields = Pick<User, 'email' | 'displayName' | 'avatarUrl' | 'bio' | 'globalAssetManager' | 'templateEditor' | 'apiKeysEnabled'>;

/**
 * What the log keeps of a change: the value before and after, except for the
 * bio, which is text the person wrote about themselves and is kept for ever
 * in a log that is part of every backup. The log says the bio changed and
 * keeps none of it. Lines written by earlier versions keep the text they stored.
 */
type AccountChanges = {
  [K in Exclude<keyof LoggedAccountFields, 'bio'>]?: { from: LoggedAccountFields[K]; to: LoggedAccountFields[K] };
} & { bio?: { changed: true } };

/**
 * What changed between two versions of an account: the permissions always,
 * the profile only when `othersProfile` (an administrator editing someone
 * else's; their own is not an administrator's action).
 */
function adminChangesTo(before: LoggedAccountFields, after: LoggedAccountFields, othersProfile: boolean): AccountChanges {
  const changes: AccountChanges = {};
  const fields: (keyof LoggedAccountFields)[] = othersProfile
    ? ['globalAssetManager', 'templateEditor', 'apiKeysEnabled', 'email', 'displayName', 'avatarUrl', 'bio']
    : ['globalAssetManager', 'templateEditor', 'apiKeysEnabled'];
  for (const field of fields) {
    if (before[field] === after[field]) continue;
    Object.assign(changes, { [field]: field === 'bio' ? { changed: true } : { from: before[field], to: after[field] } });
  }
  return changes;
}

/** The changes in words, for the activity log's message. */
function describeAdminChanges(changes: AccountChanges): string[] {
  const words: string[] = [];
  if (changes.globalAssetManager) words.push(`Global Assets ${changes.globalAssetManager.to ? 'granted' : 'taken away'}`);
  if (changes.templateEditor) words.push(`template editing ${changes.templateEditor.to ? 'granted' : 'taken away'}`);
  if (changes.apiKeysEnabled) words.push(`API keys ${changes.apiKeysEnabled.to ? 'granted' : 'taken away'}`);
  if (changes.email) words.push(`email address changed from ${changes.email.from} to ${changes.email.to}`);
  if (changes.displayName) words.push(`display name changed from "${changes.displayName.from}" to "${changes.displayName.to}"`);
  if (changes.avatarUrl) words.push(changes.avatarUrl.to ? 'avatar changed' : 'avatar removed');
  if (changes.bio) words.push('bio changed');
  return words;
}

/**
 * Generate a cryptographically random temporary password.
 * Format: XXXX-XXXX-XXXX-XXXX (16 alphanumeric chars + dashes).
 * The user is always required to change this on first login (mustChangePassword: true).
 */
function generateTemporaryPassword(): string {
  const randomBytes = crypto.randomBytes(16);
  const base64 = randomBytes.toString('base64');
  const cleaned = base64.replace(/[+/=]/g, '');
  return cleaned.substring(0, 16).match(/.{1,4}/g)?.join('-') || cleaned.substring(0, 16);
}

export default router;
