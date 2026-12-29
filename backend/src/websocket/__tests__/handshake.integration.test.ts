/**
 * Who may open a connection to the live table is asked as it opens, and the
 * answer is the one its first event was given before: the same sign-ins are
 * let in and the same are not, only sooner, so that a connection nobody has
 * signed in never keeps a message in the server's memory.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import type { SessionData } from 'express-session';
import { io as ioc } from 'socket.io-client';
import { cleanupUsers, createTestUser, prisma } from '../../__tests__/helpers/db';
import { createWsTestServer, waitForEvent, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { ADMIN_MFA_POLICY_MESSAGE, resetAdminMfaPolicyCache } from '../../services/adminMfaPolicy';
import { endRestore, RESTORING_MESSAGE, startReplacingDatabase, startRestore } from '../../services/restoreState';
import { MAX_CONNECTIONS_PER_USER, NOT_SIGNED_IN } from '../handshake';
import { MAX_SOCKETS_PER_USER } from '../shared';

const DAY = 24 * 60 * 60 * 1000;
const POLLING = '/socket.io/?EIO=4&transport=polling';

let server: WsTestServer;
const users: string[] = [];

type Account = NonNullable<Parameters<typeof prisma.user.update>[0]['data']>;
async function account(data: Account = {}, role?: 'ADMIN'): Promise<string> {
  const { id } = await createTestUser({ displayName: 'At the door', role });
  users.push(id);
  await prisma.user.update({ where: { id }, data });
  return id;
}

beforeAll(async () => {
  // The policy began here long ago, so an old administrator's 7 days are over.
  const createdAt = new Date(Date.now() - 30 * DAY);
  await prisma.systemLog.updateMany({ where: { message: ADMIN_MFA_POLICY_MESSAGE }, data: { createdAt } });
  if ((await prisma.systemLog.count({ where: { message: ADMIN_MFA_POLICY_MESSAGE } })) === 0) {
    await prisma.systemLog.create({ data: { level: 'INFO', message: ADMIN_MFA_POLICY_MESSAGE, createdAt } });
  }
  resetAdminMfaPolicyCache();
  server = await createWsTestServer();
});
afterEach(() => { jest.restoreAllMocks(); });
afterAll(async () => {
  await server.close();
  await cleanupUsers(users);
  await prisma.$disconnect();
});

const signedIn = async (data?: Account, more: Partial<SessionData> = {}, role?: 'ADMIN') =>
  server.sessionWith({ userId: await account(data, role), signedInAt: Date.now(), ...more });

const LET_IN: Array<[string, () => Promise<string | undefined>]> = [
  ['an ordinary sign-in', () => signedIn()],
  ['a sign-in from before its time was kept', () => signedIn({}, { signedInAt: undefined })],
  ['a sign-in 29 days old', () => signedIn({}, { signedInAt: Date.now() - 29 * DAY })],
  ['an account whose approval was taken back after it signed in', () => signedIn({ isApproved: false })],
  ['an account that has two-factor authentication and gave the code', () => signedIn({ mfaEnabled: true, mfaSecret: 'JBSWY3DPEHPK3PXP' })],
  ['an administrator within their 7 days', () => signedIn({}, {}, 'ADMIN')],
  ['an administrator past them with two-factor authentication', () => signedIn({ createdAt: new Date(Date.now() - 10 * DAY), mfaEnabled: true, mfaSecret: 'JBSWY3DPEHPK3PXP' }, {}, 'ADMIN')],
];
const REFUSED: Array<[string, () => Promise<string | undefined>]> = [
  ['no cookie at all', async () => undefined],
  ['a cookie the server did not sign', async () => 'connect.sid=s%3Amade-up.made-up'],
  ['a session nobody has signed in on', () => server.sessionWith({ mfaRememberMe: true })],
  ['a sign-in that has ended', async () => { const cookie = await signedIn(); await server.logout(cookie); return cookie; }],
  ['a sign-in more than 30 days old', () => signedIn({}, { signedInAt: Date.now() - 31 * DAY })],
  ['a session waiting for the two-factor code', async () => server.sessionWith({ mfaPending: true, mfaPendingUserId: await account() })],
  ['the same, holding the account already', async () => { const id = await account(); return server.sessionWith({ userId: id, mfaPending: true, mfaPendingUserId: id }); }],
  ['an account that has been deleted', async () => { const cookie = await signedIn(); await cleanupUsers([users[users.length - 1]]); return cookie; }],
  ['an account that must set a new password', () => signedIn({ mustChangePassword: true })],
  ['an administrator past their 7 days without two-factor authentication', () => signedIn({ createdAt: new Date(Date.now() - 10 * DAY) }, {}, 'ADMIN')],
];

describe.each(['websocket', 'polling'] as const)('over %s', (transport) => {
  it.each(LET_IN)('lets in %s', async (_who, cookieOf) => {
    expect(await server.attempt(await cookieOf(), { transport })).toEqual({ isIn: true, hasOpened: true });
  });

  it.each(REFUSED)('does not open for %s', async (_who, cookieOf) => {
    const answer = await server.attempt(await cookieOf(), { transport });
    // Over a WebSocket a client is not told why.
    expect(answer).toEqual({ isIn: false, hasOpened: false, ...(transport === 'polling' && { message: NOT_SIGNED_IN }) });
  });

  it('does not open for an API key, which signs in no live connection', async () => {
    const headers = { authorization: 'Bearer cozy_0123456789abcdef', 'x-api-key': 'cozy_0123456789abcdef' };
    expect((await server.attempt(undefined, { transport, headers })).isIn).toBe(false);
  });

  it('does not open while a backup is being restored, and says so', async () => {
    const cookie = await signedIn();
    expect(startRestore()).toBe(true);
    startReplacingDatabase();
    try {
      expect(await server.attempt(cookie, { transport })).toEqual({ isIn: false, hasOpened: false, ...(transport === 'polling' && { message: RESTORING_MESSAGE }) });
    } finally {
      endRestore();
    }
  });
});

const ask = (cookie: string, path: string, init: RequestInit = {}) => fetch(`${server.url}${path}`, { ...init, headers: { cookie } });
/** Open a connection by polling, and go no further. */
async function opened(cookie: string): Promise<string> {
  const [, sid] = /"sid":"([^"]+)"/.exec(await (await ask(cookie, POLLING)).text()) ?? [];
  if (!sid) throw new Error('not opened');
  return `${POLLING}&sid=${sid}`;
}
const isOpen = async (cookie: string, path: string) => (await ask(cookie, path, { method: 'POST', body: '3' })).status === 200;

// The page tries a WebSocket first, whose failure a browser does not explain,
// and polling after it, whose answer it may read (services/refusedSignIn.ts there).
it('a page that tries both ways is told why by the second', async () => {
  const client = ioc(server.url, { transports: ['websocket', 'polling'], tryAllTransports: true, forceNew: true, reconnection: false });
  const told = await new Promise<unknown[]>((resolve) => {
    // Read there and then: the text is gone once the client has let go of the request.
    client.once('connect_error', (failure: Error & { description?: unknown; context?: { responseText?: string } }) => {
      resolve([failure.description, failure.context?.responseText]);
    });
  });
  client.close();
  expect(told).toEqual([403, JSON.stringify({ code: 4, message: NOT_SIGNED_IN })]);
});

it('asks again as the connection joins, some seconds after it opened', async () => {
  const cookie = await signedIn();
  const path = await opened(cookie);
  await prisma.user.update({ where: { id: users[users.length - 1] }, data: { mustChangePassword: true } });

  expect((await ask(cookie, path, { method: 'POST', body: '40' })).status).toBe(200);
  let said = '';
  for (let polls = 0; polls < 5 && !said.includes(NOT_SIGNED_IN); polls += 1) said += await (await ask(cookie, path)).text();
  expect(said).toContain(JSON.stringify(['error', { message: NOT_SIGNED_IN }]));
});

it('one account has so many connections open, those that have not joined with them, and another its own', async () => {
  const cookie = await signedIn();
  expect(MAX_CONNECTIONS_PER_USER).toBeGreaterThan(MAX_SOCKETS_PER_USER);
  const paths: string[] = [];
  for (let n = 0; n < MAX_CONNECTIONS_PER_USER; n += 1) paths.push(await opened(cookie));
  const more = await opened(cookie);

  expect(await isOpen(cookie, more)).toBe(false);
  expect(await Promise.all([paths[0], paths[paths.length - 1]].map((path) => isOpen(cookie, path)))).toEqual([true, true]);
  expect(await server.attempt(await signedIn())).toEqual({ isIn: true, hasOpened: true });

  // One closed leaves room for another.
  await ask(cookie, paths[0], { method: 'POST', body: '1' });
  expect(await isOpen(cookie, await opened(cookie))).toBe(true);
});

it('a page that is let in is told so, as before', async () => {
  const client = await server.connectClient(await signedIn());
  const pong = waitForEvent(client, 'pong');
  client.emit('ping');
  await expect(pong).resolves.toBeDefined();
});
