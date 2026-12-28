/**
 * A sign-in waiting at the two-factor step cannot open a live table connection.
 *
 * The REST guards refuse any session with `mfaPending` set, even one that
 * carries a user id. The socket handshake checked only the user id, so the
 * two decided "signed in" by different rules. Both now ask the same question,
 * so a session the REST API refuses is turned away at the handshake too, as a
 * pending password change already is.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { prisma, createTestUser, cleanupUsers } from '../../__tests__/helpers/db';
import { createWsTestServer, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';

jest.setTimeout(30000);

let server: WsTestServer;
const users: string[] = [];

beforeAll(async () => {
  server = await createWsTestServer();
});

afterAll(async () => {
  await server.close();
  await cleanupUsers(users);
  await prisma.$disconnect();
});

it('refuses a session that is only waiting at the two-factor step', async () => {
  const user = await createTestUser({ displayName: 'Pending' });
  users.push(user.id);

  const cookie = await server.sessionWith({ mfaPending: true, mfaPendingUserId: user.id });

  expect(await server.attempt(cookie)).toEqual({ isIn: false, hasOpened: false, message: 'Unauthorized' });
});

it('refuses a session holding a user id while the two-factor step is still pending, as the REST guards do', async () => {
  const user = await createTestUser({ displayName: 'Half signed in' });
  users.push(user.id);

  const cookie = await server.sessionWith({ userId: user.id, mfaPending: true, mfaPendingUserId: user.id });

  expect(await server.attempt(cookie)).toEqual({ isIn: false, hasOpened: false, message: 'Unauthorized' });
});

it('accepts the account once it is signed in', async () => {
  const user = await createTestUser({ displayName: 'Signed in' });
  users.push(user.id);

  expect(await server.attempt(await server.loginAs(user.id))).toEqual({ isIn: true, hasOpened: true });
});
