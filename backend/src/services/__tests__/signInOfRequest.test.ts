/**
 * The sign-in of a request that takes long: asked for again at its end, and
 * kept from running out for want of another request until then, which never
 * brings back one that was ended.
 */

import express, { type Request } from 'express';
import session, { MemoryStore } from 'express-session';
import request from 'supertest';
import { rememberMeMaxAge } from '../../config/sessionDurations';
import { sessionOptions } from '../../config/sessionOptions';
import { refusalNow } from '../../middleware/stillAllowed';
import { keepSignInFromRunningOut } from '../signInOfRequest';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const refusal = (req: Request) => refusalNow(req, 'signedIn', { isAfterAWait: true });

/** A request of someone signed in for `lasts` milliseconds, kept once it was answered, and the store its sign-in is in. */
async function signedInRequest(lasts = HOUR): Promise<{ req: Request; store: MemoryStore }> {
  const store = new MemoryStore();
  const app = express();
  let kept: Request | undefined;
  app.use(session({ ...sessionOptions, cookie: { ...sessionOptions.cookie, maxAge: lasts }, store, secret: 'test-secret-do-not-use-in-production' }));
  app.post('/sign-in', (req, res) => { req.session.userId = 'keeper'; res.json({}); });
  app.get('/long', (req, res) => { kept = req; res.json({}); });
  const agent = request.agent(app);
  await agent.post('/sign-in');
  await agent.get('/long');
  if (!kept) throw new Error('The request did not arrive');
  // Only the clock and the renewals are the test's; the store answers in its own time.
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'hrtime', 'performance'] });
  return { req: kept, store };
}

afterEach(() => { jest.useRealTimers(); });

it('is found while it lasts, and not once it has run out', async () => {
  const { req } = await signedInRequest();
  jest.advanceTimersByTime(59 * MINUTE);
  expect(await refusal(req)).toBeNull();
  jest.advanceTimersByTime(2 * MINUTE);
  expect(await refusal(req)).toMatchObject({ status: 401 });
});

it('is not found where the session has become someone else\'s', async () => {
  const { req, store } = await signedInRequest();
  store.set(req.sessionID, { ...req.session, userId: 'another' });
  expect(await refusal(req)).toMatchObject({ status: 401 });
});

it('is not found once it is older than the longest a sign-in lasts, however lately it was used', async () => {
  const { req, store } = await signedInRequest();
  store.set(req.sessionID, { ...req.session, signedInAt: Date.now() - rememberMeMaxAge });
  expect(await refusal(req)).toBeNull();
  store.set(req.sessionID, { ...req.session, signedInAt: Date.now() - rememberMeMaxAge - 1 });
  expect(await refusal(req)).toMatchObject({ status: 401 });
});

it.each([['an hour', HOUR], ['five minutes', 5 * MINUTE]])('is kept while the request takes longer than the %s it lasts, and runs out after', async (_lasts, lasts) => {
  const { req } = await signedInRequest(lasts);
  const stop = keepSignInFromRunningOut(req);
  jest.advanceTimersByTime(5 * HOUR);
  expect(await refusal(req)).toBeNull();

  stop();
  jest.advanceTimersByTime(lasts + MINUTE);
  expect(await refusal(req)).toMatchObject({ status: 401 });
});

it('ends at the longest a sign-in lasts from when it was made, though it is kept', async () => {
  const { req, store } = await signedInRequest();
  store.set(req.sessionID, { ...req.session, signedInAt: Date.now() - rememberMeMaxAge + 2 * HOUR });
  const stop = keepSignInFromRunningOut(req);
  jest.advanceTimersByTime(2 * HOUR);
  expect(await refusal(req)).toBeNull();
  jest.advanceTimersByTime(1);
  expect(await refusal(req)).toMatchObject({ status: 401 });
  stop();
});

it('has nothing to keep of a request made with an API key', async () => {
  const { req } = await signedInRequest();
  const { sessionStore: _none, ...rest } = req;
  keepSignInFromRunningOut({ ...rest, apiKey: { id: 'key', userId: 'keeper', permissions: {} } } as Request)();
});

it('stays ended where it was ended while it was kept', async () => {
  const { req, store } = await signedInRequest();
  const stop = keepSignInFromRunningOut(req);
  store.destroy(req.sessionID);
  jest.advanceTimersByTime(HOUR);
  expect(await refusal(req)).toMatchObject({ status: 401 });
  stop();
});
