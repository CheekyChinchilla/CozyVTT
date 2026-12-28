import type { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { changeThatWaits, type TimeToWait } from './changeThatWaits';

/**
 * Keeping an instance administrable.
 *
 * An instance with no admin cannot be run: nobody can reach the admin panel,
 * setup refuses to run again once it has, and the first user only becomes admin
 * on an empty instance. So the last admin may not delete their own account or
 * lose the role until another admin exists.
 *
 * Two admins removed at the same moment would each see the other, so every
 * path that takes an admin away asks this inside the same serializable
 * transaction as its write (utils/serializable.ts): a demotion, an account
 * deleting itself, and an admin deleting another.
 */

/** What a route for administrators answers anyone else, with 403. */
export const NOT_AN_ADMIN_MESSAGE = 'You do not have permission to access this resource';

/** Thrown where one who asked for a change as an administrator is none by the time it is made. */
export class NotAnAdminNow extends Error {
  constructor() {
    super('The sender is no longer an administrator');
  }
}

/** Ask, in a change that `adminId` asked for as an administrator, that they still are one. Nobody changes that until the change ends. Throws NotAnAdminNow otherwise. */
export async function holdToAdmin(tx: Prisma.TransactionClient, adminId: string): Promise<void> {
  const [held] = await tx.$queryRaw<{ platformRole: string }[]>`SELECT "platformRole" FROM "User" WHERE id = ${adminId} FOR SHARE`;
  if (held?.platformRole !== 'ADMIN') throw new NotAnAdminNow();
}

/** Make a change that `adminId` asked for as an administrator, which waits as any does (changeThatWaits), if they still are one by then. */
export function changeAsAdmin<T>(adminId: string, change: (tx: Prisma.TransactionClient) => Promise<T>, time?: TimeToWait): Promise<T> {
  return changeThatWaits(adminId, async (tx) => {
    await holdToAdmin(tx, adminId);
    return change(tx);
  }, time);
}

/**
 * Begin what no transaction undoes, such as deleting files or replacing the
 * whole database, if `adminId` who asked for it still is an administrator.
 * `begin` runs while nobody can change that, and may ask for more before it
 * begins: what it throws is thrown on. Throws as changeAsAdmin does, with
 * nothing begun.
 */
export const beginAsAdmin = (adminId: string, begin: () => void | Promise<void> = () => undefined): Promise<void> =>
  changeAsAdmin(adminId, async () => begin(), { notUndone: true });

/** Whether no other admin can sign in: one still waiting for approval cannot, and nobody would be left to approve them. */
export async function isOnlyAdmin(userId: string, db: Prisma.TransactionClient = prisma): Promise<boolean> {
  const others = await db.user.count({
    where: { platformRole: 'ADMIN', isApproved: true, id: { not: userId } },
  });
  return others === 0;
}
