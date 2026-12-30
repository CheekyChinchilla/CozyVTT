/**
 * What a request is answered that had no connection to the database in time:
 * that the server is busy and nothing was done, and when to ask again. Where
 * something may have been done its route's own answer stays, which does not
 * say so.
 */

import express from 'express';
import request from 'supertest';
import { NoConnectionInTime } from '../../utils/errors';
import { connectionsAsked, noteDone } from '../../utils/whoseWork';
import { errorHandler } from '../errorHandler';
import { countAsItsSenders } from '../itsSenders';
import { route } from '../route';
import { failedTo } from '../../utils/failedTo';
import { NO_TURN, Refused } from '../../utils/refused';

const FAILED = { error: 'Internal Server Error', message: failedTo('save it') };
const BUSY = { error: NO_TURN.error, message: NO_TURN.message };
const [forReading, thatMayChange] = [false, true];
const had = (mayChange: boolean) => connectionsAsked()?.ask(mayChange)('had');
const hadNone = (mayChange = thatMayChange) => connectionsAsked()?.ask(mayChange)('notInTime');

/** The app's chain, with `work` as what its one route does before it fails; `before` is what is done for it ahead of who sent it being known. */
function answerOf(method: 'get' | 'post', work: () => unknown, { before, status = 500 }: { before?: () => unknown; status?: number } = {}): request.Test {
  const app = express();
  app.use((_req, _res, next) => { before?.(); next(); });
  app.use((req, _res, next) => { Object.assign(req, { session: { userId: 'sender' } }); next(); });
  app.use(countAsItsSenders);
  app[method]('/', route('save it', async () => {
    await work();
    throw status === 500 ? new Error('It failed') : new Refused({ status, ...FAILED });
  }));
  app.use(errorHandler);
  return request(app)[method]('/');
}
const answered = async (answer: request.Test) => { const { status, headers, body } = await answer; return [status, headers['retry-after'], body as unknown]; };

it.each<['get' | 'post', string, () => unknown]>([
  ['post', 'it had none', () => hadNone()],
  ['post', 'it read first, and then had none', () => { had(forReading); hadNone(); }],
  ['get', 'it had none', () => hadNone(forReading)],
  ['get', 'it read in a transaction first', () => { had(thatMayChange); hadNone(forReading); }],
])('says to a %s that nothing was done where %s', async (method, _why, work) => {
  expect(await answered(answerOf(method, work))).toEqual([503, '5', BUSY]);
});

it.each<[string, () => unknown]>([
  ['had one that may change something before', () => { had(thatMayChange); hadNone(); }],
  ['did something outside the database before', () => { noteDone(); hadNone(forReading); }],
  ['had every one it asked for', () => { had(forReading); }],
  ['had one refused by a database that is not there', () => { connectionsAsked()?.ask(thatMayChange)('failed'); }],
  ['asks for one only now', () => { connectionsAsked()?.ask(thatMayChange); }],
])('leaves the answer of its route to a change that %s', async (_why, work) => {
  expect(await answered(answerOf('post', work))).toEqual([500, undefined, FAILED]);
});

it('counts one that is waited for still, once the database client has given up on it', async () => {
  const work = async () => {
    connectionsAsked()?.ask(thatMayChange);
    await new Promise((resolve) => setTimeout(resolve, 1_600));
  };
  expect(await answered(answerOf('post', work))).toEqual([503, '5', BUSY]);
});

it('judges a request by what was asked for since its sender is known, whatever was before', async () => {
  // A note of when the key it came with was used, for one.
  expect(await answered(answerOf('post', () => hadNone(), { before: () => had(thatMayChange) }))).toEqual([503, '5', BUSY]);
  expect(await answered(answerOf('post', () => had(thatMayChange), { before: () => hadNone() }))).toEqual([500, undefined, FAILED]);
});

it('says when to ask again with the answers that say themselves that nothing was done, and changes no other', async () => {
  expect(await answered(answerOf('post', () => hadNone(), { status: 503 }))).toEqual([503, '5', FAILED]);
  expect(await answered(answerOf('post', () => undefined, { status: 503 }))).toEqual([503, undefined, FAILED]);
  expect(await answered(answerOf('post', () => hadNone(), { status: 409 }))).toEqual([409, undefined, FAILED]);
});

it('answers one that fails before its sender is known, and one an error of which reaches the last handler', async () => {
  const thrown = () => { hadNone(); throw new NoConnectionInTime('timeout exceeded when trying to connect'); };
  expect(await answered(answerOf('post', thrown))).toEqual([503, '5', BUSY]);

  const app = express();
  app.use(route('save it', () => Promise.reject(new NoConnectionInTime('timeout exceeded when trying to connect'))));
  expect(await answered(request(app).post('/'))).toEqual([503, '5', BUSY]);
});

it.each<[string, Error, unknown[]]>([
  ['had no connection in time', new Error('timeout exceeded when trying to connect'), [503, '5', BUSY]],
  ['could not be read for another reason', new Error('relation "session" does not exist'), [500, undefined, expect.anything()]],
])('answers a request whose session %s before any route', async (_why, error, expected) => {
  const app = express();
  app.use((_req, _res, next) => { next(error); });
  app.use(errorHandler);
  expect(await answered(request(app).post('/'))).toEqual(expected);
});
