/**
 * A request's body is counted before it is read (middleware/changesUnderWay.ts).
 *
 * Who sent it is looked up once it has been read, so bodies that come
 * together would all be in memory meanwhile, whoever they are from. They count
 * as their address's until the session is found and as the person's from then
 * on, by the length they are said to have and then by what they became. The
 * session store here can be held, so that a request waits at that lookup.
 *
 * The routes that take a body from somebody not signed in answer what they
 * did, and a sender refused before their body is read learns nothing else.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { createHmac, randomUUID } from 'crypto';
import { Agent, request as httpRequest, type IncomingMessage, type Server } from 'http';
import type { AddressInfo } from 'net';
import { gzipSync } from 'zlib';
import session from 'express-session';
import { createApp } from '../../app';
import { sessionOptions } from '../../config/sessionOptions';
import { createTestUser, prisma, testEmail } from '../../__tests__/helpers/db';
import { bytesUnderWay, UNDER_WAY } from '../../utils/underWay';
import { BODY_ARRIVES, MAX_REQUEST_BODY_BYTES } from '../bodyParsers';
import { TOO_MANY } from '../oneAfterAnother';

jest.setTimeout(30_000);

const SECRET = 'test-secret-do-not-use-in-production';

/** A session store whose lookups, or whose sign-outs, can be made to wait. */
class HeldStore extends session.MemoryStore {
  held: 'get' | 'destroy' | null = null;
  readonly waiting: Array<() => void> = [];
  override get(sid: string, callback: (err: unknown, session?: session.SessionData | null) => void): void {
    if (this.held === 'get') this.waiting.push(() => super.get(sid, callback));
    else super.get(sid, callback);
  }
  override destroy(sid: string, callback?: (err?: unknown) => void): void {
    if (this.held === 'destroy') this.waiting.push(() => super.destroy(sid, callback));
    else super.destroy(sid, callback);
  }
  letGo(): void {
    this.held = null;
    for (const go of this.waiting.splice(0)) go();
  }
}

const store = new HeldStore();
const EMAIL = testEmail('bodies');
let server: Server;

beforeAll(async () => {
  await createTestUser({ email: EMAIL });
  const app = createApp({ session: { ...sessionOptions, secret: SECRET, store }, generalApiLimiter: false, setupGate: false });
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()); });
});
afterEach(async () => {
  store.letGo();
  jest.restoreAllMocks();
  await soon(() => bytesUnderWay() === 0);
  expect(bytesUnderWay()).toBe(0);
});
afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: EMAIL } });
  server.closeAllConnections();
  await new Promise<void>((resolve) => { server.close(() => resolve()); });
  await prisma.$disconnect();
});

async function soon(isSo: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !isSo(); i += 1) await new Promise((resolve) => { setTimeout(resolve, 10); });
}

/** The cookie of a session with this id, as the server signs it. */
const cookieOf = (sid: string) => {
  const signature = createHmac('sha256', SECRET).update(sid).digest('base64').replace(/=+$/, '');
  return `${sessionOptions.name}=${encodeURIComponent(`s:${sid}.${signature}`)}`;
};

/** Somebody's sign-in, kept in the store. */
async function signedIn(userId: string): Promise<string> {
  const sid = randomUUID();
  const cookie = Object.assign(new session.Cookie(), { originalMaxAge: 600_000 });
  await new Promise<void>((resolve, reject) => {
    store.set(sid, { cookie, userId, platformRole: 'USER', mustChangePassword: false }, (err) => (err ? reject(err as Error) : resolve()));
  });
  return cookieOf(sid);
}

interface Answer { status: number; body: unknown; closes: boolean }
interface Sent {
  body?: string | Buffer;
  /** Headers past the JSON content type and the length. A `null` leaves one out. */
  headers?: Record<string, string | null>;
  /** Sent in parts of no said length. */
  chunked?: boolean;
  agent?: Agent;
}

const answerFrom = (res: IncomingMessage, parts: Buffer[]): Answer => ({
  status: res.statusCode ?? 0, body: JSON.parse(Buffer.concat(parts).toString()) as unknown, closes: res.headers.connection === 'close',
});

function send(method: string, path: string, { body = '', headers = {}, chunked = false, agent }: Sent = {}): Promise<Answer> {
  const { port } = server.address() as AddressInfo;
  const bytes = Buffer.from(body);
  const all: Record<string, string | null> = {
    'content-type': 'application/json',
    ...(chunked ? {} : { 'content-length': String(bytes.length) }),
    ...headers,
  };
  const sent = Object.fromEntries(Object.entries(all).flatMap(([name, value]) => (value === null ? [] : [[name, value]])));
  return new Promise((resolve, reject) => {
    const req = httpRequest({ port, host: '127.0.0.1', method, path, headers: sent, agent: agent ?? false }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (part: Buffer) => parts.push(part));
      res.on('end', () => resolve(answerFrom(res, parts)));
      res.on('error', reject);
    });
    req.on('error', reject);
    // A length is said for a body that is given whole, unless it is written first.
    if (chunked) req.write(bytes);
    req.end(chunked ? undefined : bytes);
  });
}

const REFUSED = { status: 429, body: { error: 'Too Many Requests', message: TOO_MANY.change } };
/** A body whose text is this long, and which takes four times that once it is read: two bytes a character, and its checked copy. */
const bodyOf = (length: number) => JSON.stringify({ name: 'x'.repeat(length) });

/** Sends them all together to a server that looks nobody up yet: how many wait to be looked up, and what the rest were answered. */
async function together(count: number, one: () => Promise<Answer>): Promise<{ waiting: number; refused: Answer[]; rest: Promise<Answer[]> }> {
  store.held = 'get';
  const refused: Answer[] = [];
  const all = Array.from({ length: count }, one);
  for (const answer of all) void answer.then((a) => { if (store.held) refused.push(a); }, () => undefined);
  await soon(() => store.waiting.length + refused.length === count);
  const waiting = store.waiting.length;
  const refusedSoFar = [...refused];
  store.letGo();
  return { waiting, refused: refusedSoFar, rest: Promise.all(all) };
}

describe('bodies that come together, before anybody is looked up', () => {
  it('are read for so many bytes and no more, and the rest are refused', async () => {
    jest.replaceProperty(UNDER_WAY, 'ofOne', 8_000_000);
    const cookie = cookieOf(randomUUID());
    const { waiting, refused, rest } = await together(12, () => send('POST', '/api/campaigns', { body: bodyOf(900_000), headers: { cookie } }));
    // Each takes 3.6 million once it is read.
    expect(waiting).toBeGreaterThanOrEqual(1);
    expect(waiting).toBeLessThanOrEqual(2);
    expect(refused).toHaveLength(12 - waiting);
    for (const answer of refused) expect(answer).toMatchObject(REFUSED);
    // The others go on to what they would have been answered.
    expect((await rest).filter(({ status }) => status === 401)).toHaveLength(waiting);
  });

  it('are counted by what they became once they are read', async () => {
    const cookie = cookieOf(randomUUID());
    // Under 300 KB of text, and over 12 MB with its copy once it is read.
    const body = `{"list":[${Array.from({ length: 95_000 }, () => '{}').join(',')}]}`;
    const { waiting, refused } = await together(6, () => send('POST', '/api/campaigns', { body, headers: { cookie } }));
    expect([waiting, refused.length]).toEqual([1, 5]);
  });

  it.each([
    ['a key as long as the text', `{"${'k'.repeat(900_000)}":1}`],
    ['keys no two of which are the same', `{"list":[${Array.from({ length: 30_000 }, (_, i) => `{"${i.toString(36)}":1}`).join(',')}]}`],
  ])('are counted by the keys in them too: %s', async (_what, body) => {
    const cookie = cookieOf(randomUUID());
    const { waiting, refused } = await together(6, () => send('POST', '/api/campaigns', { body, headers: { cookie } }));
    expect(waiting).toBeLessThanOrEqual(2);
    expect(waiting + refused.length).toBe(6);
  });

  it.each<[string, Sent]>([
    ['of no said length', { body: bodyOf(500), chunked: true }],
    ['sent compressed', { body: gzipSync(bodyOf(500)), headers: { 'content-encoding': 'gzip' } }],
  ])('count for the most a body may be while they are read, where they are %s', async (_what, sent) => {
    jest.replaceProperty(UNDER_WAY, 'ofOne', 2.5 * MAX_REQUEST_BODY_BYTES);
    const { waiting, refused } = await together(1, () => send('POST', '/api/campaigns', { ...sent, headers: { ...sent.headers, cookie: cookieOf(randomUUID()) } }));
    expect([waiting, refused.length]).toEqual([1, 0]);
    // Held unfinished, so that none of them has been read.
    const unfinished = Array.from({ length: 2 }, () => unfinishedRequest({ 'transfer-encoding': 'chunked' }));
    await soon(() => bytesUnderWay() >= 2 * MAX_REQUEST_BODY_BYTES);
    expect(bytesUnderWay()).toBe(2 * MAX_REQUEST_BODY_BYTES);
    expect(await send('POST', '/api/campaigns', sent)).toMatchObject(REFUSED);
    for (const { end } of unfinished) end();
  });

  it('a GET’s is counted as any other, and it is refused as a read', async () => {
    jest.replaceProperty(UNDER_WAY, 'ofOne', 8_000_000);
    const cookie = cookieOf(randomUUID());
    const { waiting, refused } = await together(12, () => send('GET', '/api/campaigns', { body: bodyOf(900_000), headers: { cookie } }));
    expect(waiting).toBeGreaterThanOrEqual(1);
    expect(waiting).toBeLessThanOrEqual(2);
    expect(refused).toHaveLength(12 - waiting);
    for (const answer of refused) expect(answer).toMatchObject({ status: 429, body: { error: 'Too Many Requests', message: TOO_MANY.read } });
    // One with no body holds nothing, and is not counted.
    jest.replaceProperty(UNDER_WAY, 'ofOne', 0);
    expect((await send('GET', '/api/campaigns', { headers: { 'content-type': null, 'content-length': null } })).status).toBe(401);
  });

  it('are the person’s once their session is found, and leave their address’s room to others', async () => {
    jest.replaceProperty(UNDER_WAY, 'ofOne', 4_000_000);
    const [cookie, other] = [await signedIn('ash'), await signedIn('elm')];
    store.held = 'destroy';
    const first = send('POST', '/api/auth/logout', { body: bodyOf(900_000), headers: { cookie } });
    await soon(() => store.waiting.length === 1);
    const second = send('POST', '/api/auth/logout', { body: bodyOf(900_000), headers: { cookie: other } });
    await soon(() => store.waiting.length === 2);
    expect(store.waiting).toHaveLength(2);
    expect(await send('POST', '/api/auth/logout', { body: bodyOf(900_000), headers: { cookie } })).toMatchObject(REFUSED);
    store.letGo();
    expect([(await first).status, (await second).status]).toEqual([200, 200]);
  });

  it('refused, leave the connection fit for the next request', async () => {
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    jest.replaceProperty(UNDER_WAY, 'ofOne', 2.5 * MAX_REQUEST_BODY_BYTES);
    const unfinished = Array.from({ length: 2 }, () => unfinishedRequest({ 'transfer-encoding': 'chunked' }));
    await soon(() => bytesUnderWay() >= 2 * MAX_REQUEST_BODY_BYTES);
    expect(await send('POST', '/api/campaigns', { body: bodyOf(900_000), agent })).toMatchObject(REFUSED);
    for (const { end } of unfinished) end();
    await soon(() => bytesUnderWay() === 0);
    expect((await send('POST', '/api/campaigns', { body: bodyOf(900_000), agent })).status).toBe(401);
    agent.destroy();
  });
});

/** A request whose headers have come and whose body has not. */
function unfinishedRequest(headers: Record<string, string>): { end: () => void; answer: Promise<Answer> } {
  const { port } = server.address() as AddressInfo;
  let end = () => {};
  const answer = new Promise<Answer>((resolve, reject) => {
    const req = httpRequest({ port, host: '127.0.0.1', method: 'POST', path: '/api/campaigns', agent: false, headers: { 'content-type': 'application/json', ...headers } }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (part: Buffer) => parts.push(part));
      res.on('end', () => resolve(answerFrom(res, parts)));
    });
    req.on('error', reject);
    req.flushHeaders();
    end = () => { req.destroy(); };
  });
  answer.catch(() => undefined);
  return { end, answer };
}

describe('a body that does not come', () => {
  it('is waited for so long and no longer, and its connection is closed', async () => {
    jest.replaceProperty(BODY_ARRIVES, 'withinMs', 300);
    const { answer } = unfinishedRequest({ 'content-length': '900000' });
    await soon(() => bytesUnderWay() > 0);
    expect(bytesUnderWay()).toBe(900_000);
    expect(await answer).toEqual({
      status: 408,
      body: { error: 'Request Timeout', message: 'The request took too long to arrive, so nothing was done with it. Try again.' },
      closes: true,
    });
  });

  it('is counted no more once its sender has gone', async () => {
    const { end } = unfinishedRequest({ 'content-length': '900000' });
    await soon(() => bytesUnderWay() > 0);
    end();
    await soon(() => bytesUnderWay() === 0);
    expect(bytesUnderWay()).toBe(0);
  });
});

describe('what was refused before is refused as it was, whatever is under way', () => {
  beforeEach(() => { jest.replaceProperty(UNDER_WAY, 'ofOne', 100_000); });

  it('a body past the limit, which is not kept', async () => {
    const { end } = unfinishedRequest({ 'content-length': '90000' });
    await soon(() => bytesUnderWay() > 0);
    expect(await send('POST', '/api/campaigns', { body: bodyOf(MAX_REQUEST_BODY_BYTES) })).toMatchObject({
      status: 413, body: { error: 'Payload Too Large', message: 'That is too large to send in one request.' },
    });
    end();
  });

  it('a body that is not JSON', async () => {
    expect(await send('POST', '/api/campaigns', { body: '{' })).toMatchObject({ status: 400, body: { message: 'The request body was not valid JSON.' } });
  });

  it('an upload, which its own route reads and counts for nothing here', async () => {
    const { end } = unfinishedRequest({ 'content-length': '90000' });
    await soon(() => bytesUnderWay() > 0);
    const form = `--part\r\ncontent-disposition: form-data; name="file"; filename="a.zip"\r\n\r\n${'x'.repeat(300_000)}\r\n--part--\r\n`;
    expect((await send('POST', '/api/campaigns/import', { body: form, headers: { 'content-type': 'multipart/form-data; boundary=part' } })).status).toBe(401);
    end();
  });
});

describe('the routes that take a body from somebody not signed in', () => {
  const NOBODY = testEmail('nobody');
  const WRONG_SIGN_IN = { status: 401, body: { error: 'Authentication Failed', message: 'Invalid email or password' } };
  const ROUTES: Array<[string, string, object, { status: number; body?: object }]> = [
    ['a sign-in with a wrong password', '/api/auth/login', { email: EMAIL, password: 'Not-the-password1!' }, WRONG_SIGN_IN],
    ['a sign-in of an account there is not', '/api/auth/login', { email: NOBODY, password: 'Not-the-password1!' }, WRONG_SIGN_IN],
    ['a second step with no first', '/api/auth/mfa/verify-login', { token: '000000' }, { status: 401 }],
    ['a registration with no name', '/api/auth/register', { email: NOBODY, password: 'Some-password1!' }, { status: 400 }],
    ['a reset with a link there is not', '/api/auth/reset-password', { token: 'f'.repeat(64), newPassword: 'Another-password1!' }, { status: 400 }],
    ['the setup wizard without its token', '/api/setup/init', { email: NOBODY }, { status: 403 }],
    ['an invitation', `/api/invitations/${randomUUID()}/accept`, {}, { status: 401 }],
  ];

  it.each(ROUTES)('answer as they did: %s', async (_what, path, body, answer) => {
    expect(await send('POST', path, { body: JSON.stringify(body) })).toMatchObject(answer);
  });

  it('say the same of a reset asked for by an address with an account and by one without, answered or refused', async () => {
    const ask = (email: string) => send('POST', '/api/auth/forgot-password', { body: JSON.stringify({ email }) });
    const answered = [await ask(EMAIL), await ask(NOBODY)];
    expect(answered[0].status).toBe(200);
    expect(answered[1]).toEqual(answered[0]);
    jest.replaceProperty(UNDER_WAY, 'ofOne', 100_000);
    const { end } = unfinishedRequest({ 'content-length': '95000' });
    await soon(() => bytesUnderWay() > 0);
    const refused = [await ask(EMAIL), await ask(NOBODY)];
    expect(refused[0]).toMatchObject(REFUSED);
    expect(refused[1]).toEqual(refused[0]);
    end();
  });

  it('are open to small bodies while others’ large ones take all the room there is', async () => {
    jest.replaceProperty(UNDER_WAY, 'inAll', 900_000);
    const { end } = unfinishedRequest({ 'content-length': '900000', 'x-forwarded-for': '203.0.113.7' });
    await soon(() => bytesUnderWay() > 0);
    expect(await send('POST', '/api/auth/login', { body: JSON.stringify({ email: NOBODY, password: 'Not-the-password1!' }) })).toMatchObject(WRONG_SIGN_IN);
    expect(await send('POST', '/api/campaigns', { body: bodyOf(300_000) })).toMatchObject(REFUSED);
    end();
  });
});
