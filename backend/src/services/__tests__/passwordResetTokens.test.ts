/**
 * A link's row says exactly how long the link lasts. A reset link is told from
 * an invitation by that alone when it is used, and a reset link one
 * millisecond over its hour would count as an invitation, which gives an
 * administrator seven more days to set up two-factor authentication.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { prisma, createTestUser, cleanupUsers } from '../../__tests__/helpers/db';
import { RESET_LINK_TTL_MS, hashResetToken, issueResetToken } from '../passwordResetTokens';

const DAY = 24 * 60 * 60 * 1000;
let userId: string;

beforeAll(async () => { userId = (await createTestUser({ displayName: 'Porter' })).id; });
afterEach(() => { jest.restoreAllMocks(); });
afterAll(async () => {
  await cleanupUsers([userId]);
  await prisma.$disconnect();
});

it.each([['a reset link', RESET_LINK_TTL_MS], ['an invitation', 7 * DAY]])('%s lasts exactly as long as asked for, by the two times in its row', async (_link, lasts) => {
  // Each reading of the clock is a second later than the last, and none is the database library's.
  const now = Date.now;
  let readings = 0;
  jest.spyOn(Date, 'now').mockImplementation(() => now() + 1000 * ++readings);
  const token = await prisma.$transaction((tx) => issueResetToken(userId, lasts, tx));
  jest.restoreAllMocks();

  const { createdAt, expiresAt } = await prisma.passwordResetToken.findUniqueOrThrow({ where: { token: hashResetToken(token) } });
  expect(expiresAt.getTime() - createdAt.getTime()).toBe(lasts);
});
