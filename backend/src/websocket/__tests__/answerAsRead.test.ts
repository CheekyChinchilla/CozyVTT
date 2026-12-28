/**
 * answerAsRead answers a request for a map with what it made of a read of it,
 * and reads again where its sender was told something of the map meanwhile. The
 * last time it does so in the map's turn, so there is always an answer.
 */

import { setImmediate as nextTurn } from 'timers/promises';
import { THREAD_HELD, type InSteps } from '../../utils/inSteps';
import { tellInMapTurn, writersWaitingFor } from '../../utils/mapTokens';
import { NotInTime } from '../../utils/within';
import { answerAsRead } from '../answerAsRead';
import { pageJoined, tableOf, toldApart, turnOf, type ToldTo } from '../readAgain';

const [TABLE, TOLD] = [tableOf('campaign'), turnOf('map')];
const ASKER = { userId: 'user-a', campaignId: 'campaign', mapId: 'map', isGone: () => false };
afterEach(() => { jest.restoreAllMocks(); });

/** A read that numbers its answers, and meets a change of the campaign's table during the first `changes` of them. */
function readsMeeting(changes: number) {
  let reads = 0;
  return jest.fn(async () => {
    reads += 1;
    const read = reads;
    await Promise.resolve();
    if (read <= changes) toldApart(TABLE);
    return read;
  });
}

/** Work of three steps, with `to` told of something in the middle of it the first `times`. */
function workMeeting(times: number, to: ToldTo = 'everyone') {
  let works = 0;
  return jest.fn(function* (read: number): InSteps<string> {
    works += 1;
    const work = works;
    yield;
    if (work <= times) toldApart(TOLD, to);
    yield;
    return `made of ${read}`;
  });
}

it('is of the first read where its pages were told nothing meanwhile', async () => {
  const [read, answer] = [readsMeeting(0), jest.fn()];
  await answerAsRead(ASKER, read, workMeeting(0), answer);
  expect(answer.mock.calls).toEqual([['made of 1']]);
});

it.each([[1, 2], [2, 3]])('is of a newer read where they were, %i times', async (times, made) => {
  const [read, answer] = [readsMeeting(0), jest.fn()];
  await answerAsRead(ASKER, read, workMeeting(times), answer);
  expect(answer.mock.calls).toEqual([[`made of ${made}`]]);
});

it('is not given to one who signed out while it was worked out, and is made anew where they are told of a change while that is asked', async () => {
  const [read, answer] = [readsMeeting(0), jest.fn()];
  expect(await answerAsRead({ ...ASKER, mayStill: async () => false }, read, workMeeting(0), answer)).toBe(true);
  expect([read.mock.calls.length, answer.mock.calls.length]).toEqual([1, 0]);

  let asked = 0;
  const mayStill = async () => {
    asked += 1;
    if (asked === 1) toldApart(TOLD);
    return true;
  };
  await answerAsRead({ ...ASKER, mayStill }, readsMeeting(0), workMeeting(0), answer);
  expect(answer.mock.calls).toEqual([['made of 2']]);
});

it('is worked out with the thread given back at the third read as at the first', async () => {
  jest.replaceProperty(THREAD_HELD, 'atMostMs', 0);
  let [others, going] = [0, true];
  const other = () => { others += 1; if (going) setImmediate(other); };
  setImmediate(other);
  /** How often others had the thread during the work of each read. */
  const during: number[] = [];
  const work = function* (read: number): InSteps<string> {
    if (read < 3) toldApart(TOLD, new Set(['user-a']));
    const before = others;
    for (let step = 0; step < 20; step += 1) yield;
    during.push(others - before);
    return `made of ${read}`;
  };
  const answer = jest.fn();
  await answerAsRead(ASKER, readsMeeting(0), work, answer);
  going = false;
  expect(answer.mock.calls).toEqual([['made of 3']]);
  expect(during).toEqual([expect.any(Number)]);
  expect(during[0]).toBeGreaterThanOrEqual(19);
});

it('is not made where the read has answered already', async () => {
  const [work, answer] = [workMeeting(0), jest.fn()];
  const read = jest.fn(async () => { toldApart(TOLD); return null; });
  await answerAsRead(ASKER, read, work, answer);
  expect([read, work, answer].map((called) => called.mock.calls.length)).toEqual([1, 0, 0]);
});

it.each<[string, ReadonlySet<string>, number]>([
  ['is of the first read where only others were told', new Set(['user-b']), 1],
  ['is of the first read where nobody was sent what there was to tell', new Set(), 1],
  ['is of a newer read where they were among those told', new Set(['user-b', 'user-a']), 2],
])('%s', async (_what, told, made) => {
  const [read, answer] = [readsMeeting(0), jest.fn()];
  await answerAsRead(ASKER, read, workMeeting(1, told), answer);
  expect(read).toHaveBeenCalledTimes(made);
  expect(answer.mock.calls).toEqual([[`made of ${made}`]]);
});

it('is begun again with what they were just told, and not first finished as it was', async () => {
  let steps = 0;
  const work = function* (read: number): InSteps<string> {
    if (read === 1) toldApart(TOLD, new Set(['user-a']));
    for (let step = 0; step < 10; step += 1) {
      steps += 1;
      yield;
    }
    return `made of ${read}`;
  };
  const answer = jest.fn();
  await answerAsRead(ASKER, readsMeeting(0), work, answer);
  expect(answer.mock.calls).toEqual([['made of 2']]);
  expect(steps).toBe(11);
});

it.each([1, 2])('is not given where read %i takes too long, and its asker is to ask again', async (slow) => {
  let reads = 0;
  const read = async () => {
    reads += 1;
    if (reads === slow) throw new NotInTime('It took too long');
    return reads;
  };
  const answer = jest.fn();
  expect(await answerAsRead(ASKER, read, workMeeting(1), answer)).toBe(false);
  expect([reads, answer.mock.calls]).toEqual([slow, []]);
});

it('is a failure where the first read fails for any other reason', async () => {
  await expect(answerAsRead(ASKER, () => Promise.reject(new Error('the database is down')), workMeeting(0), jest.fn())).rejects.toThrow('the database is down');
});

it('is neither read, worked out nor gone on with for one who has gone', async () => {
  let [isGone, steps] = [true, 0];
  const gone = { ...ASKER, isGone: () => isGone };
  const [read, answer] = [readsMeeting(0), jest.fn()];
  const work = function* (): InSteps<string> {
    for (;;) {
      steps += 1;
      if (steps === 3) isGone = true;
      yield;
    }
  };
  await answerAsRead(gone, read, work, answer);
  expect(read).not.toHaveBeenCalled();
  isGone = false;
  await answerAsRead(gone, read, work, answer);
  expect(read).toHaveBeenCalledTimes(1);
  expect(steps).toBe(3);
  expect(answer).not.toHaveBeenCalled();
});

it.each([['the member who joined', 'user-a', 2], ['anybody else', 'user-b', 1]])('reads again where a page joins the campaign meanwhile, for %s', async (_who, userId, made) => {
  const [read, answer] = [readsMeeting(0), jest.fn()];
  const joins = () => { if (read.mock.calls.length === 1) pageJoined('campaign', 'user-a', 'page'); };
  const work = function* (of: number): InSteps<number> { joins(); yield; return of; };
  await answerAsRead({ ...ASKER, userId }, read, work, answer);
  expect(answer.mock.calls).toEqual([[made]]);
});

describe('the last read', () => {
  /** A read that fails the `last` time. */
  const failingAt = (last: number) => {
    let reads = 0;
    return async () => {
      reads += 1;
      if (reads === last) throw new Error('the database went away');
      return reads;
    };
  };

  it('ends in an answer though they are told something again and again without end', async () => {
    let [told, going] = [0, true];
    /** What a player's drawings come to: a telling as soon as the one before it is done, each sent to the asker. */
    const stream = (async () => {
      while (going) {
        await tellInMapTurn('map', { campaignId: 'campaign', tell: async (turn) => { await nextTurn(); turn.send(() => { told += 1; return new Set(['user-a']); }); }, missed: () => undefined });
      }
    })();
    const read = jest.fn(async () => {
      const seen = told;
      for (let i = 0; i < 20; i += 1) await nextTurn();
      return seen;
    });
    const work = function* (seen: number): InSteps<number> { yield; return seen; };
    /** What had been told as the answer was read, and by the time it was given. */
    const answered: Array<[number, number]> = [];
    const isAnswered = await answerAsRead(ASKER, read, work, (seen) => { answered.push([seen, told]); });
    going = false;
    await stream;
    expect(isAnswered).toBe(true);
    expect(read).toHaveBeenCalledTimes(3);
    expect(answered).toHaveLength(1);
    expect(answered[0][0]).toBe(answered[0][1]);
    expect(answered[0][0]).toBeGreaterThan(0);
  });

  it.each<[string, () => Promise<number>]>([
    ['the campaign’s table changed during it too', readsMeeting(3)],
    ['it failed', failingAt(3)],
  ])('says that there is no answer where %s, and gives the turn back', async (_what, read) => {
    const answer = jest.fn();
    expect(await answerAsRead(ASKER, read, workMeeting(3), answer)).toBe(false);
    expect(answer).not.toHaveBeenCalled();
    const told = jest.fn(async () => undefined);
    await tellInMapTurn('map', { campaignId: 'campaign', tell: told, missed: () => undefined });
    expect(told).toHaveBeenCalledTimes(1);
  });

  it('is not made for one who has gone while they waited for the turn', async () => {
    let giveBack = () => { /* set below */ };
    const held = new Promise<void>((resolve) => { giveBack = resolve; });
    const turn = tellInMapTurn('map', { campaignId: 'campaign', tell: () => held, missed: () => undefined });
    let isGone = false;
    const [read, answer] = [readsMeeting(0), jest.fn()];
    const answering = answerAsRead({ ...ASKER, isGone: () => isGone }, read, workMeeting(2), answer);
    while (read.mock.calls.length < 2 || writersWaitingFor('map') === 0) await nextTurn();
    isGone = true;
    giveBack();
    await turn;
    expect(await answering).toBe(true);
    expect(read).toHaveBeenCalledTimes(2);
    expect(answer).not.toHaveBeenCalled();
  });
});
