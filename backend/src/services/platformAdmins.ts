import type { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import type { AskedIn } from '../middleware/oneAfterAnother';
import { Refused } from '../utils/refused';
import { changeThatWaits, type TimeToWait } from './changeThatWaits';
import { isAdminNow } from './permissions';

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

/** What a route for administrators answers anyone else. */
export const NOT_AN_ADMIN_MESSAGE = 'You do not have permission to access this resource';
export const NOT_AN_ADMIN = { status: 403, error: 'Forbidden', message: NOT_AN_ADMIN_MESSAGE } as const;

/** Thrown where one who asked for a change as an administrator is none by the time it is made. */
export class NotAnAdminNow extends Refused {
  constructor() { super(NOT_AN_ADMIN); }
}

/** Who asked for a change (whoSent in services/gmNow.ts). */
export interface Asker {
  readonly id: string;
  /** Throws where they may not send the request any more: their sign-in has ended since, or their key was taken away (holdToSignIn in middleware/oneAfterAnother.ts). */
  stillSentBy(db: Prisma.TransactionClient, asked?: AskedIn): Promise<void>;
}

/** Whether `adminId` is an administrator, asked in a change. Nobody changes that until the change ends. */
export async function isHeldAsAdmin(tx: Prisma.TransactionClient, adminId: string): Promise<boolean> {
  const [held] = await tx.$queryRaw<{ platformRole: string }[]>`SELECT "platformRole" FROM "User" WHERE id = ${adminId} FOR SHARE`;
  return held?.platformRole === 'ADMIN';
}

/** Ask the same of one who asked for the change as one. Throws NotAnAdminNow otherwise. */
async function holdToRole(tx: Prisma.TransactionClient, adminId: string): Promise<void> {
  if (!(await isHeldAsAdmin(tx, adminId))) throw new NotAnAdminNow();
}

/** Ask, in a change that `admin` asked for as an administrator, that they still are one and signed in. Throws NotAnAdminNow, or what `stillSentBy` does, otherwise. */
export async function holdToAdmin(tx: Prisma.TransactionClient, admin: Asker, asked?: AskedIn): Promise<void> {
  await holdToRole(tx, admin.id);
  await admin.stillSentBy(tx, asked);
}

/** Ask, once what `admin` asked for as an administrator has taken a while, that they still are one and signed in, before they are answered or the rest begins. Throws as holdToAdmin does otherwise. */
export async function askAdminAgain(admin: Asker): Promise<void> {
  if (!(await isAdminNow(prisma, admin.id, true))) throw new NotAnAdminNow();
  await admin.stillSentBy(prisma);
}

/** Read what an administrator asked for and can take many seconds to find, such as what is on a game system, and ask them again before it is sent (askAdminAgain). */
export async function readAsAdmin<T>(admin: Asker, read: () => Promise<T>): Promise<T> {
  const found = await read();
  await askAdminAgain(admin);
  return found;
}

/**
 * Make a change that `admin` asked for as an administrator, which waits as any
 * does (changeThatWaits), if they still are one by then and are signed in once
 * it is written.
 */
export function changeAsAdmin<T>(admin: Asker, change: (tx: Prisma.TransactionClient) => Promise<T>, time?: TimeToWait): Promise<T> {
  return changeThatWaits(admin.id, async (tx) => {
    await holdToRole(tx, admin.id);
    const made = await change(tx);
    await admin.stillSentBy(tx, { bySnapshot: time?.serializable });
    return made;
  }, time);
}

/**
 * Begin what no transaction undoes, such as deleting files or replacing the
 * whole database, if `adminId` who asked for it still is an administrator.
 * `begin` runs while nobody can change that, and asks for the sign-in itself
 * before it begins: what it throws is thrown on. Throws as changeThatWaits
 * does too, with nothing begun.
 */
export const beginAsAdmin = (adminId: string, begin: (tx: Prisma.TransactionClient) => void | Promise<void>): Promise<void> =>
  changeThatWaits(adminId, async (tx) => {
    await holdToRole(tx, adminId);
    await begin(tx);
  }, { notUndone: true });

/** Whether no other admin can sign in: one still waiting for approval cannot, and nobody would be left to approve them. */
export async function isOnlyAdmin(userId: string, db: Prisma.TransactionClient = prisma): Promise<boolean> {
  const others = await db.user.count({
    where: { platformRole: 'ADMIN', isApproved: true, id: { not: userId } },
  });
  return others === 0;
}
