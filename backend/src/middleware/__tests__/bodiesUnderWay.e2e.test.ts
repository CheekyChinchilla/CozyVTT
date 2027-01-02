/**
 * A request's body is counted from its first piece until it is answered.
 *
 * While it arrives it is counted by what has come of it, against a limit of
 * its own (middleware/bodiesArriving.ts): nobody is known yet, so whoever
 * begins many and finishes none has those given up, and holds up nobody else.
 *
 * Who sent it is looked up once it has been read, so bodies that come
 * together would all be in memory meanwhile, whoever they are from. They count
 * as their address's until the session is found and as the person's from then
 * on, by how long they are (middleware/changesUnderWay.ts). The session store
 * here can be held, so that a request waits at that lookup.
 *
 * The routes that take a body from somebody not signed in answer what they
 * did, and a sender refused before their body is read learns nothing else.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { createHmac, randomUUID } from 'crypto';
import { once } from 'events';
import { Agent, request as httpRequest, type ClientRequest, type IncomingMessage, type Server } from 'http';
import { connect, type AddressInfo, type Socket } from 'net';
import { gzipSync } from 'zlib';
import session from 'express-session';
import { createApp } from '../../app';
import { sessionOptions } from '../../config/sessionOptions';
import { createTestUser, prisma, testEmail, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { collected } from '../../__tests__/helpers/heldInMemory';
import { soon } from '../../__tests__/helpers/soon';
import * as changes from '../../services/changeThatWaits';
import { bytesTaken, bytesUnderWay, UNDER_WAY } from '../../utils/underWay';
import { ARRIVING, bytesArriving } from '../bodiesArriving';
import { BODY_ARRIVES, MAX_REQUEST_BODY_BYTES } from '../bodyParsers';
import { TOO_MANY } from '../oneAfterAnother';
import { NO_TURN, NOT_MADE } from '../../utils/refused';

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
let userId: string;

beforeAll(async () => {
  userId = (await createTestUser({ email: EMAIL })).id;
  const app = createApp({ session: { ...sessionOptions, secret: SECRET, store }, generalApiLimiter: false, setupGate: false });
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()); });
});
afterEach(async () => {
  store.letGo();
  jest.restoreAllMocks();
  await soon(() => bytesUnderWay() + bytesArriving() === 0);
  expect([bytesUnderWay(), bytesArriving()]).toEqual([0, 0]);
});
afterAll(async () => {
  await prisma.campaign.deleteMany({ where: { ownerId: userId } });
  await prisma.user.deleteMany({ where: { email: EMAIL } });
  server.closeAllConnections();
  await new Promise<void>((resolve) => { server.close(() => resolve()); });
  await prisma.$disconnect();
});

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
/** What one is answered whose own are few, where everybody's together leave no room. */
const REFUSED_FOR_OTHERS = { status: 503, body: { error: 'Service Unavailable', message: NOT_MADE.everyones } };
/** A body this long, and the name of what it holds, that takes the most it can once it is read: empty lists. */
const bodyOf = (length: number) => `{"name":[${'[],'.repeat((length - 3) / 3)}[]]}`.padEnd(length + 11);
/** A body about this long of what an ordinary sheet holds. */
const sheetOf = (length: number) => JSON.stringify({
  name: 'Maren', skills: Array.from({ length: Math.ceil(length / 100) }, (_, i) => ({ id: `skill-${i}`, name: 'Boat handling', value: i % 100, isTrained: false, notes: 'Learned on the river' })),
});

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

const from = (address: string) => ({ 'x-forwarded-for': address });

/** One request of so many bytes that waits for its session to be looked up, as whoever's it is, while everybody else's are looked up as ever. */
async function heldAtLookup(length: number, headers: Record<string, string> = {}): Promise<{ letGo: () => void }> {
  store.held = 'get';
  const one = send('POST', '/api/campaigns', { body: bodyOf(length), headers: { cookie: cookieOf(randomUUID()), ...headers } });
  await soon(() => store.waiting.length === 1);
  store.held = null;
  expect(store.waiting).toHaveLength(1);
  return { letGo: () => { store.letGo(); void one; } };
}

describe('bodies that come together, before anybody is looked up', () => {
  it('are read for so many bytes and no more, and the rest are refused', async () => {
    const cookie = cookieOf(randomUUID());
    const { waiting, refused, rest } = await together(12, () => send('POST', '/api/campaigns', { body: bodyOf(900_000), headers: { cookie } }));
    expect([waiting, refused.length]).toEqual([1, 11]);
    for (const answer of refused) expect(answer).toMatchObject(REFUSED);
    // The others go on to what they would have been answered.
    expect((await rest).filter(({ status }) => status === 401)).toHaveLength(waiting);
  });

  it('are let go of where their sender is not signed in and they are large, and answered as ever', async () => {
    const cookie = await signedIn('ash');
    store.held = 'destroy';
    const first = send('POST', '/api/auth/logout', { body: bodyOf(900_000), headers: { cookie } });
    await soon(() => store.waiting.length === 1);
    const theirs = bytesUnderWay();
    expect(theirs).toBeGreaterThan(bytesTaken(900_000));
    // More than a little each.
    const answers = await Promise.all(Array.from({ length: 3 }, (_, i) => send('POST', '/api/campaigns', { body: bodyOf(200_000), headers: from(`203.0.113.${i}`) })));
    expect(answers.map(({ status }) => status)).toEqual([401, 401, 401]);
    store.letGo();
    expect((await first).status).toBe(200);
  });

  it('a GET’s is counted as any other, and it is refused as a read', async () => {
    const cookie = cookieOf(randomUUID());
    const { waiting, refused } = await together(12, () => send('GET', '/api/campaigns', { body: bodyOf(900_000), headers: { cookie } }));
    expect([waiting, refused.length]).toEqual([1, 11]);
    for (const answer of refused) expect(answer).toMatchObject({ status: 429, body: { error: 'Too Many Requests', message: TOO_MANY.read } });
    // One with no body holds nothing, and is not counted.
    jest.replaceProperty(UNDER_WAY, 'ofOne', 0);
    expect((await send('GET', '/api/campaigns', { headers: { 'content-type': null, 'content-length': null } })).status).toBe(401);
  });

  it('are the person’s once their session is found, and leave their address’s room to others', async () => {
    jest.replaceProperty(UNDER_WAY, 'ofOne', 1.5 * bytesTaken(300_000));
    const [cookie, other] = [await signedIn('ash'), await signedIn('elm')];
    store.held = 'destroy';
    const first = send('POST', '/api/auth/logout', { body: bodyOf(300_000), headers: { cookie } });
    await soon(() => store.waiting.length === 1);
    const second = send('POST', '/api/auth/logout', { body: bodyOf(300_000), headers: { cookie: other } });
    await soon(() => store.waiting.length === 2);
    expect(store.waiting).toHaveLength(2);
    expect(await send('POST', '/api/auth/logout', { body: bodyOf(300_000), headers: { cookie } })).toMatchObject(REFUSED);
    store.letGo();
    expect([(await first).status, (await second).status]).toEqual([200, 200]);
  });

  describe('large ones, of two sent together', () => {
    /** How each of the two is answered: neither is done with before the other is gone on with or refused. */
    async function answersTo(body: string, senders: [cookie: string, address: string][]): Promise<Answer[]> {
      store.held = 'destroy';
      let refused = 0;
      const answers = senders.map(([cookie, address]) => send('POST', '/api/auth/logout', { body, headers: { cookie, ...from(address) } })
        .then((answer) => { if (store.held) refused += 1; return answer; }));
      await soon(() => store.waiting.length + refused === senders.length);
      store.letGo();
      return (await Promise.all(answers)).sort((a, b) => a.status - b.status);
    }
    const twice = async (who: string): Promise<[string, string][]> => { const cookie = await signedIn(who); return [[cookie, '203.0.113.1'], [cookie, '203.0.113.1']]; };

    it('have room where they are ordinary sheets, one person’s or two people’s at one address', async () => {
      expect(await answersTo(sheetOf(600_000), await twice('ash'))).toMatchObject([{ status: 200 }, { status: 200 }]);
      const two: [string, string][] = [[await signedIn('ash'), '203.0.113.1'], [await signedIn('elm'), '203.0.113.1']];
      expect(await answersTo(sheetOf(800_000), two)).toMatchObject([{ status: 200 }, { status: 200 }]);
    });

    it('have none where they are made to take the most they can', async () => {
      expect(await answersTo(bodyOf(600_000), await twice('ash'))).toMatchObject([{ status: 200 }, REFUSED]);
      const two: [string, string][] = [[await signedIn('ash'), '203.0.113.1'], [await signedIn('elm'), '203.0.113.2']];
      expect(await answersTo(bodyOf(800_000), two)).toMatchObject([{ status: 200 }, REFUSED_FOR_OTHERS]);
    });
  });

  it('refused, leave the connection fit for the next request', async () => {
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    const { letGo } = await heldAtLookup(900_000);
    expect(await send('POST', '/api/campaigns', { body: bodyOf(900_000), agent })).toMatchObject(REFUSED);
    letGo();
    await soon(() => bytesUnderWay() === 0);
    expect((await send('POST', '/api/campaigns', { body: bodyOf(900_000), agent })).status).toBe(401);
    agent.destroy();
  });
});

interface Unfinished { end: () => void; answer: Promise<Answer>; write: (part: string | Buffer) => void }
/** A request whose headers have come and whose body has not. */
function unfinishedRequest(headers: Record<string, string>, path = '/api/campaigns'): Unfinished {
  const { port } = server.address() as AddressInfo;
  let req: ClientRequest | undefined;
  const answer = new Promise<Answer>((resolve, reject) => {
    req = httpRequest({ port, host: '127.0.0.1', method: 'POST', path, agent: false, headers: { 'content-type': 'application/json', ...headers } }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (part: Buffer) => parts.push(part));
      res.on('end', () => resolve(answerFrom(res, parts)));
    });
    req.on('error', reject);
    req.setNoDelay(true);
    req.flushHeaders();
  });
  answer.catch(() => undefined);
  return { end: () => { req?.destroy(); }, answer, write: (part) => { req?.write(part); } };
}

const GIVEN_UP = {
  status: 408,
  body: { error: 'Request Timeout', message: 'The request took too long to arrive, so nothing was done with it. Try again.' },
  closes: true,
};

describe('a body that does not come', () => {
  it('is waited for so long and no longer, and its connection is closed', async () => {
    jest.replaceProperty(BODY_ARRIVES, 'withinMs', 300);
    const { answer } = unfinishedRequest({ 'content-length': '900000' });
    await soon(() => bytesArriving() > 0);
    expect([bytesArriving(), bytesUnderWay()]).toEqual([ARRIVING.each, 0]);
    expect(await answer).toEqual(GIVEN_UP);
  });

  it('is counted no more once its sender has gone', async () => {
    const { end } = unfinishedRequest({ 'content-length': '900000' });
    await soon(() => bytesArriving() > 0);
    end();
    await soon(() => bytesArriving() === 0);
    expect(bytesArriving()).toBe(0);
  });

  it('has its connection cut off where its answer cannot go, behind one its sender does not have yet', async () => {
    jest.replaceProperty(BODY_ARRIVES, 'withinMs', 200);
    jest.replaceProperty(BODY_ARRIVES, 'letGoMs', 100);
    store.held = 'get';
    const { port } = server.address() as AddressInfo;
    const socket = connect(port, '127.0.0.1');
    const closed = new Promise<void>((resolve) => { socket.once('close', () => { resolve(); }); });
    socket.on('error', () => undefined);
    socket.write(`GET /api/campaigns HTTP/1.1\r\nhost: x\r\ncookie: ${cookieOf(randomUUID())}\r\n\r\n`);
    socket.write('POST /api/campaigns HTTP/1.1\r\nhost: x\r\ncontent-type: application/json\r\ncontent-length: 900000\r\n\r\n{');
    await soon(() => bytesArriving() > ARRIVING.each);
    expect(bytesArriving()).toBeGreaterThan(ARRIVING.each);
    await Promise.race([closed, new Promise((resolve) => { setTimeout(resolve, 3_000); })]);
    expect(socket.destroyed).toBe(true);
  });
});

/**
 * A POST with this much of its body, from a client that keeps its end of the
 * connection open whatever it is answered. `behind`: sent first, whole.
 */
function neverEnding(headers: Record<string, string>, body: Buffer, behind = ''): { socket: Socket; answer: () => string } {
  const { port } = server.address() as AddressInfo;
  const socket = connect({ port, host: '127.0.0.1', allowHalfOpen: true });
  let said = '';
  socket.on('data', (part: Buffer) => { said += part.toString(); });
  socket.on('error', () => undefined);
  const head = Object.entries({ host: 'x', 'content-type': 'application/json', 'content-length': '1000000', ...headers });
  socket.write(`${behind}POST /api/campaigns HTTP/1.1\r\n${head.map(([name, value]) => `${name}: ${value}\r\n`).join('')}\r\n`);
  socket.write(body);
  return { socket, answer: () => said };
}

describe('a body that was given up', () => {
  const MB = 1_000_000;
  const PLAIN = Buffer.alloc(800_000, ' ');
  /** Megabytes outside the heap, where what comes from the network is. */
  const megabytes = async () => { await collected(); return process.memoryUsage().arrayBuffers / MB; };
  const connections = () => new Promise<number>((resolve, reject) => { server.getConnections((err, count) => { if (err) reject(err); else resolve(count); }); });

  beforeEach(() => {
    jest.replaceProperty(BODY_ARRIVES, 'withinMs', 700);
    jest.replaceProperty(BODY_ARRIVES, 'letGoMs', 4_000);
  });

  it.each([
    ['plain', {}, PLAIN],
    // Without its last bytes, so that it is not whole.
    ['compressed', { 'content-encoding': 'gzip' }, gzipSync(PLAIN).subarray(0, -8)],
  ])('is kept by nobody while its answer waits for the one before it: %s', async (_kind, headers, body) => {
    store.held = 'get';
    const before = await megabytes();
    const first = () => `GET /api/campaigns HTTP/1.1\r\nhost: x\r\ncookie: ${cookieOf(randomUUID())}\r\n\r\n`;
    const begun = Array.from({ length: 6 }, () => neverEnding(headers, body, first()));
    await soon(() => bytesArriving() > 6 * 0.6 * MB);
    expect(bytesArriving()).toBeGreaterThan(6 * 0.6 * MB);
    await soon(() => bytesArriving() === 0);
    expect(await connections()).toBeGreaterThanOrEqual(6);
    expect(await megabytes() - before).toBeLessThan(1);
    for (const { socket } of begun) socket.destroy();
  });

  it('is kept by nobody once it is answered, though its sender does not close', async () => {
    const before = await megabytes();
    const begun = Array.from({ length: 6 }, () => neverEnding({}, PLAIN));
    await soon(() => bytesArriving() > 6 * 0.6 * MB);
    expect(bytesArriving()).toBeGreaterThan(6 * 0.6 * MB);
    await soon(() => begun.every(({ answer }) => answer() !== ''));
    expect(begun.map(({ answer }) => answer().split('\r\n')[0])).toEqual(begun.map(() => 'HTTP/1.1 408 Request Timeout'));
    expect(await megabytes() - before).toBeLessThan(1);
    for (const { socket } of begun) socket.destroy();
  });
});

describe('bodies that arrive', () => {
  it('count by what has come of them, whatever length they are said to have, and a compressed one for the most there may be of it', async () => {
    const said = unfinishedRequest({ 'content-length': String(MAX_REQUEST_BODY_BYTES) });
    const unsaid = unfinishedRequest({ 'transfer-encoding': 'chunked' });
    await soon(() => bytesArriving() === 2 * ARRIVING.each);
    expect(bytesArriving()).toBe(2 * ARRIVING.each);
    for (const { write } of [said, unsaid]) write(`{"name":"${'x'.repeat(100_000)}`);
    await soon(() => bytesArriving() >= 2 * (ARRIVING.each + 100_000));
    expect(bytesArriving()).toBeGreaterThanOrEqual(2 * (ARRIVING.each + 100_000));
    expect(bytesArriving()).toBeLessThan(2 * (ARRIVING.each + 120_000));
    for (const { end } of [said, unsaid]) end();
    await soon(() => bytesArriving() === 0);
    const packed = unfinishedRequest({ 'content-length': '5000', 'content-encoding': 'gzip' });
    await soon(() => bytesArriving() > 0);
    expect(bytesArriving()).toBe(ARRIVING.each + MAX_REQUEST_BODY_BYTES);
    packed.end();
    // And both kinds are read once they are whole.
    expect((await send('POST', '/api/campaigns', { body: gzipSync(bodyOf(500)), headers: { 'content-encoding': 'gzip' } })).status).toBe(401);
    expect((await send('POST', '/api/campaigns', { body: bodyOf(500), chunked: true })).status).toBe(401);
  });

  it('take no room from those the server knows, however many are begun and from however many addresses', async () => {
    const cookie = await signedIn('ash');
    const begun = Array.from({ length: 64 }, (_, i) => unfinishedRequest(
      { 'content-length': String(MAX_REQUEST_BODY_BYTES), ...from(`203.0.113.${i % 36}`) }, '/api/campaigns/import'));
    await soon(() => bytesArriving() >= 64 * ARRIVING.each);
    expect(bytesUnderWay()).toBe(0);
    const wrong = { email: testEmail('nobody'), password: 'Not-the-password1!' };
    expect((await send('POST', '/api/auth/login', { body: JSON.stringify(wrong), headers: from('203.0.113.1') })).status).toBe(401);
    expect((await send('POST', '/api/auth/logout', { body: bodyOf(900_000), headers: { cookie, ...from('203.0.113.2') } })).status).toBe(200);
    for (const { end } of begun) end();
  });

  it('past what there is room for, are given up for the newest: of the address with the most, the one that has been arriving longest', async () => {
    jest.replaceProperty(ARRIVING, 'atMostBytes', 380_000);
    const begin = (address: string, length: number): Unfinished => {
      const one = unfinishedRequest({ 'content-length': '900000', ...from(address) });
      one.write('['.padEnd(length));
      return one;
    };
    const arrives = async (address: string, length: number): Promise<Unfinished> => {
      const before = bytesArriving();
      const one = begin(address, length);
      await soon(() => bytesArriving() >= before + length);
      return one;
    };
    const honest = await arrives('203.0.113.1', 90_000);
    const [first, second] = [await arrives('203.0.113.2', 60_000), await arrives('203.0.113.2', 80_000)];
    const newest = begin('203.0.113.3', 100_000);
    expect(await first.answer).toEqual(GIVEN_UP);
    expect(bytesArriving()).toBeLessThanOrEqual(380_000);
    const still = await Promise.all([honest, second, newest].map(({ answer }) => Promise.race([answer, new Promise((resolve) => { setTimeout(() => resolve('arriving'), 100); })])));
    expect(still).toEqual(['arriving', 'arriving', 'arriving']);
    for (const { end } of [honest, second, newest]) end();
  });

  it('of one network count together, as the limits on requests count it', async () => {
    jest.replaceProperty(ARRIVING, 'atMostBytes', 6 * ARRIVING.each);
    const honest = ['203.0.113.1', '203.0.113.2'].map((address) => unfinishedRequest({ 'content-length': '900000', ...from(address) }));
    await soon(() => bytesArriving() === 2 * ARRIVING.each);
    const others = Array.from({ length: 8 }, (_, i) => unfinishedRequest({ 'content-length': '900000', ...from(`2001:db8:0:1::${i + 1}`) }));
    const givenUp = others.slice(0, 1).map(({ answer }) => answer);
    expect(await Promise.all(givenUp)).toEqual([GIVEN_UP]);
    await soon(() => bytesArriving() === 6 * ARRIVING.each);
    const still = await Promise.all(honest.map(({ answer }) => Promise.race([answer, new Promise((resolve) => { setTimeout(() => resolve('arriving'), 100); })])));
    expect(still).toEqual(['arriving', 'arriving']);
    for (const { end } of [...honest, ...others]) end();
  });

  it('come in so many pieces and no more', async () => {
    jest.replaceProperty(ARRIVING, 'piecesAtMost', 50);
    const crumbs = unfinishedRequest({ 'content-length': '900000' });
    await soon(() => bytesArriving() > 0);
    const sent = { answered: false };
    void crumbs.answer.then(() => { sent.answered = true; });
    let most = 0;
    for (let i = 0; i < 200 && !sent.answered; i += 1) {
      crumbs.write(' ');
      await new Promise((resolve) => { setTimeout(resolve, 2); });
      most = Math.max(most, bytesArriving());
    }
    expect(await crumbs.answer).toEqual(GIVEN_UP);
    // Each has counted for more than its one byte.
    expect(most).toBeGreaterThan(ARRIVING.each + 30 * ARRIVING.piece);
  });
});

describe('a request whose sender hangs up while they are looked up, which nobody answers', () => {
  /** Sent, and hung up on before the lookup goes on. */
  async function hungUp(path: string, body: string, headers: Record<string, string>): Promise<void> {
    store.held = 'get';
    const connected = once(server, 'connection') as Promise<[Socket]>;
    const { end, write } = unfinishedRequest({ 'content-length': String(body.length), cookie: cookieOf(randomUUID()), ...headers }, path);
    write(body);
    const [connection] = await connected;
    await soon(() => store.waiting.length === 1);
    const closed = once(connection, 'close');
    end();
    await closed;
    store.letGo();
  }
  /** A campaign made by somebody signed in, sent as so many bytes. */
  const saved = async (length: number, headers: Record<string, string> = {}) =>
    send('POST', '/api/campaigns', { body: JSON.stringify({ name: 'Kept' }).padEnd(length), headers: { cookie: await signedIn(userId), ...headers } });

  beforeEach(() => { jest.spyOn(changes, 'longestChange').mockReturnValue(300); });

  it('counts for as long as a change may take and no longer, so two of them keep nobody from signing in or saving', async () => {
    // Both are signed in first, and the count is kept for long enough that the second is in while the first still counts on a slow machine.
    const [ash, elm] = [await signedIn('ash'), await signedIn('elm')];
    jest.spyOn(changes, 'longestChange').mockReturnValue(2_000);
    await hungUp('/api/auth/change-password', bodyOf(900_000), { cookie: ash });
    await hungUp('/api/auth/change-password', bodyOf(650_000), { cookie: elm });
    expect(bytesUnderWay()).toBe(bytesTaken(bodyOf(900_000).length) + bytesTaken(bodyOf(650_000).length));
    await soon(() => bytesUnderWay() === 0);
    expect((await send('POST', '/api/auth/login', { body: JSON.stringify({ email: EMAIL, password: TEST_PASSWORD }) })).status).toBe(200);
    expect((await saved(200_000)).status).toBe(201);
  });

  it('takes no room from those who are signed in where its sender is not, whatever address they have', async () => {
    const [address, another] = [from('203.0.113.9'), from('203.0.113.10')];
    jest.replaceProperty(UNDER_WAY, 'ofOneSignedOut', bytesTaken(bodyOf(10_000).length));
    jest.replaceProperty(UNDER_WAY, 'inAllSignedOut', bytesTaken(bodyOf(10_000).length));
    jest.replaceProperty(UNDER_WAY, 'ofOne', bytesTaken(200_000));
    await hungUp('/api/auth/login', bodyOf(10_000), address);
    expect(await send('POST', '/api/auth/login', { body: bodyOf(100), headers: another })).toMatchObject(REFUSED_FOR_OTHERS);
    expect((await saved(200_000, address)).status).toBe(201);
  });
});

describe('what was refused before is refused as it was, whatever is under way', () => {
  beforeEach(() => { jest.replaceProperty(UNDER_WAY, 'ofOne', 1.1 * bytesTaken(23_000)); });

  it('a body past the limit, which is not kept', async () => {
    const { letGo } = await heldAtLookup(23_000);
    expect(await send('POST', '/api/campaigns', { body: bodyOf(MAX_REQUEST_BODY_BYTES) })).toMatchObject({
      status: 413, body: { error: 'Payload Too Large', message: 'That is too large to send in one request.' },
    });
    letGo();
  });

  it('a body that is not JSON', async () => {
    expect(await send('POST', '/api/campaigns', { body: '{' })).toMatchObject({ status: 400, body: { message: 'The request body was not valid JSON.' } });
  });

  it('an upload, which its own route reads and counts for nothing here', async () => {
    const { letGo } = await heldAtLookup(20_000);
    const form = `--part\r\ncontent-disposition: form-data; name="file"; filename="a.zip"\r\n\r\n${'x'.repeat(300_000)}\r\n--part--\r\n`;
    expect((await send('POST', '/api/campaigns/import', { body: form, headers: { 'content-type': 'multipart/form-data; boundary=part' } })).status).toBe(401);
    letGo();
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
    jest.replaceProperty(UNDER_WAY, 'ofOne', bytesTaken(bodyOf(23_000).length));
    const { letGo } = await heldAtLookup(23_000);
    const refused = [await ask(EMAIL), await ask(NOBODY)];
    expect(refused[0]).toMatchObject(REFUSED);
    expect(refused[1]).toEqual(refused[0]);
    letGo();
  });

  it('are open to small bodies while others’ large ones take all the room there is', async () => {
    jest.replaceProperty(UNDER_WAY, 'inAll', bytesTaken(bodyOf(900_000).length));
    const { letGo } = await heldAtLookup(900_000, { 'x-forwarded-for': '203.0.113.7' });
    expect(await send('POST', '/api/auth/login', { body: JSON.stringify({ email: NOBODY, password: 'Not-the-password1!' }) })).toMatchObject(WRONG_SIGN_IN);
    expect(await send('POST', '/api/campaigns', { body: bodyOf(600_000) })).toMatchObject(REFUSED_FOR_OTHERS);
    expect(await send('GET', '/api/campaigns', { body: bodyOf(600_000) })).toMatchObject({ status: 503, body: { error: NO_TURN.error, message: NO_TURN.message } });
    letGo();
  });
});
