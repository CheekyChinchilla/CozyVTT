/**
 * Deleting an account removes its login sessions in the same transaction.
 *
 * The sessions were removed after the deletion had committed, by a helper
 * that swallowed errors. A failure there left the deleted account's other
 * sign-ins alive, carrying their copy of the role, until they expired. The
 * removal is now part of the deletion's own transaction: either both happen
 * or neither does. It is the last thing the deletion does, so that a request
 * of the account's, each of which writes its sign-in's row as it is answered,
 * does not wait for what the deletion waits for.
 *
 * Runs against the `session` table connect-pg-simple owns in the real app,
 * which the test run's global setup makes; only this file's rows are
 * written and removed. Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../../config/database';
import { createTestUser, cleanupUsers } from '../../__tests__/helpers/db';
import { takeRows, waitingFor } from '../../__tests__/helpers/lockWaits';
import { askedBy } from '../../__tests__/helpers/signedIn';
import { getCharacterTemplate } from '../../utils/character-templates';
import { toJson } from '../../utils/prisma-json';
import { deleteAccount } from '../accountDeletion';

const mine: string[] = [];
const created: string[] = [];

async function session(sess: Record<string, unknown>): Promise<string> {
  const sid = `deletion-test-${randomUUID()}`;
  await prisma.$executeRaw`
    INSERT INTO session (sid, sess, expire) VALUES (${sid}, ${JSON.stringify(sess)}::json, NOW() + interval '1 hour')
  `;
  mine.push(sid);
  return sid;
}

async function exists(sid: string): Promise<boolean> {
  return (await prisma.$queryRaw<{ sid: string }[]>`SELECT sid FROM session WHERE sid = ${sid}`).length === 1;
}

afterAll(async () => {
  await prisma.$executeRaw`DELETE FROM session WHERE sid IN (${Prisma.join(mine)})`;
  await cleanupUsers(created);
  await prisma.$disconnect();
});

it('removes the account\'s sessions, pending two-factor sign-ins included, with the account', async () => {
  const user = await createTestUser({ displayName: 'Leaving' });
  created.push(user.id);
  const bystander = await createTestUser({ displayName: 'Staying' });
  created.push(bystander.id);
  const signedIn = await session({ userId: user.id, platformRole: 'ADMIN' });
  const pending = await session({ mfaPending: true, mfaPendingUserId: user.id });
  const other = await session({ userId: bystander.id });

  const result = await deleteAccount(user.id, askedBy(user.id));

  expect(result.deleted).toBe(true);
  expect(await exists(signedIn)).toBe(false);
  expect(await exists(pending)).toBe(false);
  expect(await exists(other)).toBe(true);
});

/** Delete an account while someone has a character of its, and do `meanwhile` once the deletion has begun and waits for it. */
async function deletedWhileWaiting(userId: string, meanwhile: () => Promise<unknown>) {
  const { id } = await prisma.character.create({ data: { userId, name: 'Ferrier', gameSystem: 'HORROR_D100', data: toJson(getCharacterTemplate('HORROR_D100', 'blank')?.data) } });
  const hold = takeRows(prisma, (tx) => tx.$queryRaw`SELECT id FROM "Character" WHERE id = ${id} FOR UPDATE`);
  const pid = await hold.taken();
  try {
    const deletion = deleteAccount(userId, askedBy(userId));
    while ((await waitingFor(prisma, pid)).length === 0) await new Promise((resolve) => { setTimeout(resolve, 20); });
    await meanwhile();
    await hold.letGo();
    return await deletion;
  } finally {
    await hold.letGo();
  }
}

it('keeps no request of the account waiting while it waits itself', async () => {
  const user = await createTestUser({ displayName: 'Leaving slowly' });
  created.push(user.id);
  const signedIn = await session({ userId: user.id });

  // What the session store does as each request is answered.
  const result = await deletedWhileWaiting(user.id, () => prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL lock_timeout = '300ms'`;
    expect(await tx.$executeRaw`UPDATE session SET expire = NOW() + interval '2 hours' WHERE sid = ${signedIn}`).toBe(1);
  }));

  expect(result.deleted).toBe(true);
  expect(await exists(signedIn)).toBe(false);
});

it('ends a sign-in made while it waited', async () => {
  const user = await createTestUser({ displayName: 'Leaving and back' });
  created.push(user.id);
  let since = '';

  const result = await deletedWhileWaiting(user.id, async () => { since = await session({ userId: user.id, platformRole: 'ADMIN' }); });

  expect(result.deleted).toBe(true);
  expect(await exists(since)).toBe(false);
});
