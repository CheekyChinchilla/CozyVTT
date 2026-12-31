/**
 * A member's requests for a map are run one after another, those that read and
 * those that change apart, and nobody's wait for anyone else's. Whoever sends
 * many and hangs up has them run together no more than one who waits, and what
 * is run after a wait is run for somebody who is still signed in. Asked over
 * real connections, since when one closes is most of it.
 */

import express from 'express';
import type { SessionData } from 'express-session';
import http from 'http';
import type { AddressInfo } from 'net';
import { rememberMeMaxAge } from '../../config/sessionDurations';
import { TURN_KEPT, WAITING_AT_MOST } from '../../utils/turnQueue';
import { SIGN_IN_ASKED } from '../../services/signedIn';
import { oneAfterAnother } from '../oneAfterAnother';
import { noteSignInRead, type MayStill } from '../stillAllowed';

/** The sign-ins the server has stored, by the session's id, which here is the member's. */
const stored = new Map<string, Partial<SessionData>>();
/** Each request whose handler has begun, and what ends it, once: with an answer, or a failure. */
const begun: Array<{ what: string; isOver: boolean; end: (how: 'answer' | 'fail') => void; mayStill: MayStill }> = [];
/** How often a stored sign-in was read. */
let reads = 0;
/** More characters than a connection holds of an answer nobody reads. */
const LARGE = 40_000_000;
let server: http.Server;
let port: number;

beforeAll(async () => {
  const app = express();
  app.use((req, _res, next) => {
    const sessionID = req.get('x-member') ?? '';
    const sessionStore = { get: (id: string, answer: (err: unknown, session: Partial<SessionData> | null) => void) => { setImmediate(() => answer(null, stored.get(id) ?? null)); reads += 1; } };
    const session = { userId: sessionID, signedInAt: Date.now(), destroy: (done: () => void) => { done(); } };
    Object.assign(req, { sessionID, sessionStore, session });
    next();
  });
  app.use(noteSignInRead);
  // A guard that asks the database, for as long as it is told to.
  app.use((req, _res, next) => { setTimeout(() => next(), Number(req.get('x-guard') ?? 0)); });
  app.all('/:what', oneAfterAnother('signedIn', (req, res, mayStill) => new Promise((resolve, reject) => {
    const work = {
      what: req.params.what,
      isOver: false,
      mayStill,
      end: (how: 'answer' | 'fail') => {
        if (work.isOver) return;
        work.isOver = true;
        if (how === 'fail') reject(new Error('the database went away'));
        else resolve(res.json({ is: req.params.what === 'large' ? 'x'.repeat(LARGE) : req.params.what }));
      },
    };
    begun.push(work);
  })));
  app.use((_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => { res.status(500).end(); });
  server = app.listen(0, '127.0.0.1');
  await new Promise((up) => { server.once('listening', up); });
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise((down) => { server.close(down); }));
beforeEach(() => {
  begun.length = 0;
  stored.clear();
  for (const member of ['ada', 'ben']) stored.set(member, { userId: member, signedInAt: Date.now() });
});
/** End every request begun, and those that begin then, until none does. */
async function endAll() {
  for (let left = begun.filter(({ isOver }) => !isOver); left.length > 0; left = begun.filter(({ isOver }) => !isOver)) {
    for (const work of left) work.end('answer');
    await settled();
  }
}
afterEach(async () => {
  await endAll();
  jest.restoreAllMocks();
});

/** Long enough for a request, or word that one is over, to arrive. */
const settled = () => new Promise((resolve) => { setTimeout(resolve, 25); });
const names = () => begun.map(({ what }) => what);

/** How long a turn is kept in the tests of that: long enough that a slow machine has sent the next request and looked before it ends. */
const KEPT_MS = 1500;
/** Wait until the work of this name has begun, for a few times as long as a turn is kept. */
async function begins(what: string): Promise<void> {
  for (let waited = 0; waited < 4 * KEPT_MS && !names().includes(what); waited += 25) await settled();
}

/** Send a request, and wait until the server has it. */
async function send(method: string, what: string, member = 'ada', headers: Record<string, string> = {}) {
  const sent = http.request({ port, host: '127.0.0.1', method, path: `/${what}`, agent: false, headers: { 'x-member': member, ...headers } });
  const answer = new Promise<{ status: number; body: string }>((resolve) => {
    sent.on('error', () => resolve({ status: 0, body: '' }));
    sent.on('response', (res) => {
      let body = '';
      res.on('data', (part) => { body += String(part); });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
  });
  sent.end();
  await settled();
  return { answer, hangUp: async () => { sent.destroy(); await settled(); } };
}
/** End the last request begun, and wait for the next. */
async function end(how: 'answer' | 'fail' = 'answer') {
  begun[begun.length - 1].end(how);
  await settled();
}

it('runs each once the one before is answered, or has failed', async () => {
  const sent = [await send('GET', 'first'), await send('GET', 'second'), await send('GET', 'third')];
  expect(names()).toEqual(['first']);
  await end();
  expect(names()).toEqual(['first', 'second']);
  await end('fail');
  expect(names()).toEqual(['first', 'second', 'third']);
  await end();
  expect((await Promise.all(sent.map(({ answer }) => answer))).map(({ status }) => status)).toEqual([200, 500, 200]);
});

it('keeps nobody waiting for another member, and no change for what is read', async () => {
  await send('GET', 'of-ada');
  await send('GET', 'of-ben', 'ben');
  await send('PUT', 'a-change-of-ada');
  expect(names()).toEqual(['of-ada', 'of-ben', 'a-change-of-ada']);
});

it('has a HEAD wait for a GET, whose work it takes', async () => {
  await send('GET', 'first');
  await send('HEAD', 'second');
  expect(names()).toEqual(['first']);
});

it('does not run what is read for a sender who has gone', async () => {
  await send('GET', 'first');
  const gone = [await send('GET', 'gone'), await send('HEAD', 'gone-too')];
  for (const { hangUp } of gone) await hangUp();
  await send('GET', 'last');
  await end();
  expect(names()).toEqual(['first', 'last']);
});

it('runs changes one after another though their sender has gone', async () => {
  const sent = [await send('PUT', 'first'), await send('PUT', 'second'), await send('PUT', 'third')];
  for (const { hangUp } of sent) await hangUp();
  expect(names()).toEqual(['first']);
  await end();
  expect(names()).toEqual(['first', 'second']);
  await end();
  expect(names()).toEqual(['first', 'second', 'third']);
});

it('has a handler find out whether its sender is signed in still, once a second at most', async () => {
  const [first, second] = [await send('GET', 'first'), await send('PUT', 'second')];
  reads = 0;
  expect(await begun[0].mayStill()).toBe(true);
  expect(reads).toBe(0);
  jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0);
  expect(await begun[0].mayStill()).toBe(true);
  expect(reads).toBe(1);
  stored.delete('ada');
  expect(await begun[1].mayStill()).toBe(false);
  expect((await second.answer).status).toBe(401);
  // Its handler has nothing more to say.
  begun[1].end('fail');
  begun[0].end('answer');
  expect((await first.answer).status).toBe(200);
});

it('counts what the guards took since the sign-in was found', async () => {
  jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 200);
  const slow = await send('GET', 'slow', 'ada', { 'x-guard': '250' });
  stored.delete('ada');
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  expect(names()).toEqual(['slow']);
  expect(await begun[0].mayStill()).toBe(false);
  expect((await slow.answer).status).toBe(401);
  begun[0].end('fail');
});

it('keeps the next waiting for so long and no longer where one hangs', async () => {
  jest.replaceProperty(TURN_KEPT, 'atMostMs', KEPT_MS);
  await send('PUT', 'hangs');
  await send('PUT', 'next');
  expect(names()).toEqual(['hangs']);
  await begins('next');
  expect(names()).toEqual(['hangs', 'next']);
});

it('keeps the next waiting for one whose answer is not read for so long and no longer', async () => {
  jest.replaceProperty(TURN_KEPT, 'atMostMs', KEPT_MS);
  // Its answer has come, and none of it is taken.
  const unread = http.request({ port, host: '127.0.0.1', path: '/large', agent: false, headers: { 'x-member': 'ada' } });
  unread.on('error', () => { /* it is hung up on below */ });
  unread.on('response', (res) => { res.pause(); });
  unread.end();
  await settled();
  await send('GET', 'next');
  await end();
  expect(names()).toEqual(['large']);
  await begins('next');
  expect(names()).toEqual(['large', 'next']);
  unread.destroy();
});

it('refuses more than may wait, each kind by itself, and says of a change that it was not made', async () => {
  for (let i = 0; i <= WAITING_AT_MOST; i += 1) await send('GET', `read-${i}`);
  for (let i = 0; i <= WAITING_AT_MOST; i += 1) await send('PUT', `change-${i}`, 'ada');
  const [read, change] = [await send('GET', 'one-more'), await send('PUT', 'one-more')];
  await send('GET', 'of-ben', 'ben');
  expect(await read.answer).toEqual({ status: 429, body: JSON.stringify({ error: 'Too Many Requests', message: 'You have too many requests waiting already. Try again in a moment.' }) });
  expect(await change.answer).toEqual({
    status: 429,
    body: JSON.stringify({ error: 'Too Many Requests', message: 'You have too many changes waiting already. This one was not made: try again in a moment.' }),
  });
  expect(names()).toEqual(['read-0', 'change-0', 'of-ben']);
  // Those that wait are run all the same.
  await endAll();
  expect(names()).toHaveLength(2 * (WAITING_AT_MOST + 1) + 1);
  expect(names()).not.toContain('one-more');
}, 20_000);

describe('a request whose sender', () => {
  it.each([
    ['signed out while it waited', () => stored.delete('ada')],
    ['has a two-factor step to finish by then', () => stored.set('ada', { userId: 'ada', mfaPending: true })],
    ['is somebody else by then', () => stored.set('ada', { userId: 'ben' })],
    ['has been signed in for too long by then', () => stored.set('ada', { userId: 'ada', signedInAt: Date.now() - rememberMeMaxAge - 1 })],
  ])('%s is refused', async (_what, change) => {
    await send('PUT', 'first');
    const second = await send('PUT', 'second');
    change();
    await end();
    expect((await second.answer).status).toBe(401);
    expect(names()).toEqual(['first']);
  });
});
