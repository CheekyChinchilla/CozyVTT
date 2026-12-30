import type { Prisma } from '@prisma/client';
import { voidOutstandingResetLinks } from './passwordResetTokens';

/**
 * Give an account another password, in the change that asks for it.
 *
 * Someone else may have known the old one, so what was begun with it ends in
 * the same transaction. A reset link sent before would replace the new
 * password. The secret of a two-factor setup that was not finished could
 * still be turned on by whoever began it, and the account would then ask its
 * owner for a code they do not have. The password is written first, so a
 * setup that is stored at that moment has been by then and ends too. The
 * secret of an account that has two-factor sign-in on is never touched.
 *
 * `mustChange` is for a password someone else chose. Ending the sign-ins made
 * with the old password is the caller's, in the same transaction.
 */
export async function setPassword(
  tx: Prisma.TransactionClient,
  userId: string,
  passwordHash: string,
  { mustChange }: { mustChange: boolean },
): Promise<{ email: string; platformRole: string; mfaEnabled: boolean; lastLoginAt: Date | null }> {
  const account = await tx.user.update({
    where: { id: userId },
    data: { passwordHash, mustChangePassword: mustChange },
    select: { email: true, platformRole: true, mfaEnabled: true, lastLoginAt: true },
  });
  await tx.user.updateMany({ where: { id: userId, mfaEnabled: false, mfaSecret: { not: null } }, data: { mfaSecret: null } });
  await voidOutstandingResetLinks(userId, tx);
  return account;
}
