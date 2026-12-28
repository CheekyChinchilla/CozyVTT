/**
 * sendAsRead sends what it read only where nothing it holds was changed or
 * told since the read began, and reads again where something was. So does
 * answerAsRead what it made of a read, for a request that is to be answered.
 */

import { THREAD_HELD, type InSteps } from '../../utils/inSteps';
import { answerAsRead, exploredOf, pageJoined, sendAsRead, tableOf, toldApart, turnOf, type ToldTo } from '../readAgain';

const TABLE = tableOf('campaign');
afterEach(() => { jest.restoreAllMocks(); });

/** A read that numbers its answers, and meets a change of `what` during the first `changes` of them. */
function readsMeeting(changes: number, what = TABLE) {
  let reads = 0;
  return jest.fn(async () => {
    reads += 1;
    const read = reads;
    await Promise.resolve();
    if (read <= changes) toldApart(what);
    return read;
  });
}

it('sends the first read where nothing changed', async () => {
  const [read, send] = [readsMeeting(0), jest.fn()];
  await sendAsRead([TABLE], read, send);
  expect(send.mock.calls).toEqual([[1]]);
});

it('sends the fifth read where the four before it met a change', async () => {
  const [read, send] = [readsMeeting(4), jest.fn()];
  await sendAsRead([TABLE], read, send);
  expect(send.mock.calls).toEqual([[5]]);
});

it('fails, having sent nothing, where five reads in a row met a change', async () => {
  const [read, send] = [readsMeeting(5), jest.fn()];
  await expect(sendAsRead([TABLE], read, send)).rejects.toThrow('changed each time it was read');
  expect(read).toHaveBeenCalledTimes(5);
  expect(send).not.toHaveBeenCalled();
});

describe('where a page joins the campaign during the read', () => {
  /** A read that numbers its answers, with a page of `userId` joining during the first `times` of them. */
  const readsJoined = (times: number, campaignId = 'campaign') => {
    let reads = 0;
    return jest.fn(async () => {
      reads += 1;
      const read = reads;
      await Promise.resolve();
      if (read <= times) pageJoined(campaignId, 'user-a');
      return read;
    });
  };

  it.each([
    ['reads again what the pages are told, with that page among them', 1, 'campaign', 2],
    ['goes on where it joined another campaign', 5, 'another campaign', 1],
    ['still tells them where one joins again and again', 50, 'campaign', 5],
  ])('%s', async (_what, times, campaignId, sent) => {
    const [read, send] = [readsJoined(times, campaignId), jest.fn()];
    await sendAsRead([TABLE], read, send);
    expect(send.mock.calls).toEqual([[sent]]);
  });

  it.each([['the member who joined', 'user-a', 2], ['anybody else', 'user-b', 1]])('reads again the answer of %s', async (_who, userId, made) => {
    const answer = jest.fn();
    // eslint-disable-next-line require-yield -- all of it is one step
    const work = function* (read: number): InSteps<number> { return read; };
    await answerAsRead([TABLE], { userId, campaignId: 'campaign', isGone: () => false }, readsJoined(1), work, answer);
    expect(answer.mock.calls).toEqual([[made]]);
  });
});

it('goes on past a change of something it does not hold', async () => {
  const [read, send] = [readsMeeting(5, exploredOf('map')), jest.fn()];
  await sendAsRead([TABLE], read, send);
  expect(send.mock.calls).toEqual([[1]]);
});

it('fails with the read, and the next one is judged by itself', async () => {
  const send = jest.fn();
  await expect(sendAsRead([TABLE], () => Promise.reject(new Error('the database went away')), send)).rejects.toThrow('the database went away');
  await sendAsRead([TABLE], readsMeeting(0), send);
  expect(send.mock.calls).toEqual([[1]]);
});

describe('an answer that is worked out', () => {
  const TOLD = turnOf('map');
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

  const ASKER = { userId: 'user-a', campaignId: 'campaign', isGone: () => false };

  it('is of the first read where its pages were told nothing meanwhile', async () => {
    const [read, answer] = [readsMeeting(0), jest.fn()];
    await answerAsRead([TABLE, TOLD], ASKER, read, workMeeting(0), answer);
    expect(answer.mock.calls).toEqual([['made of 1']]);
  });

  it.each([[1, 2], [2, 3]])('is of a newer read where they were, %i times', async (times, made) => {
    const [read, answer] = [readsMeeting(0), jest.fn()];
    await answerAsRead([TABLE, TOLD], ASKER, read, workMeeting(times), answer);
    expect(answer.mock.calls).toEqual([[`made of ${made}`]]);
  });

  it('is not given where they were told something during each of three reads, and says so', async () => {
    const [read, answer] = [readsMeeting(0), jest.fn()];
    expect(await answerAsRead([TABLE, TOLD], ASKER, read, workMeeting(3), answer)).toBe(false);
    expect(read).toHaveBeenCalledTimes(3);
    expect(answer).not.toHaveBeenCalled();
    expect(await answerAsRead([TABLE, TOLD], ASKER, read, workMeeting(2), answer)).toBe(true);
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
    await answerAsRead([TABLE, TOLD], ASKER, readsMeeting(0), work, answer);
    going = false;
    expect(answer.mock.calls).toEqual([['made of 3']]);
    expect(during).toEqual([expect.any(Number)]);
    expect(during[0]).toBeGreaterThanOrEqual(19);
  });

  it('is not made where the read has answered already', async () => {
    const [work, answer] = [workMeeting(0), jest.fn()];
    const read = jest.fn(async () => { toldApart(TOLD); return null; });
    await answerAsRead([TABLE, TOLD], ASKER, read, work, answer);
    expect([read, work, answer].map((called) => called.mock.calls.length)).toEqual([1, 0, 0]);
  });

  it.each<[string, ReadonlySet<string>, number]>([
    ['is of the first read where only others were told', new Set(['user-b']), 1],
    ['is of the first read where nobody was sent what there was to tell', new Set(), 1],
    ['is of a newer read where they were among those told', new Set(['user-b', 'user-a']), 2],
  ])('%s', async (_what, told, made) => {
    const [read, answer] = [readsMeeting(0), jest.fn()];
    await answerAsRead([TABLE, TOLD], ASKER, read, workMeeting(1, told), answer);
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
    await answerAsRead([TABLE, TOLD], ASKER, readsMeeting(0), work, answer);
    expect(answer.mock.calls).toEqual([['made of 2']]);
    expect(steps).toBe(11);
  });

  it('is neither read, worked out nor gone on with for one who has gone', async () => {
    let [isGone, steps] = [true, 0];
    const gone = { userId: 'user-a', campaignId: 'campaign', isGone: () => isGone };
    const [read, answer] = [readsMeeting(0), jest.fn()];
    const work = function* (): InSteps<string> {
      for (;;) {
        steps += 1;
        if (steps === 3) isGone = true;
        yield;
      }
    };
    await answerAsRead([TABLE, TOLD], gone, read, work, answer);
    expect(read).not.toHaveBeenCalled();
    isGone = false;
    await answerAsRead([TABLE, TOLD], gone, read, work, answer);
    expect(read).toHaveBeenCalledTimes(1);
    expect(steps).toBe(3);
    expect(answer).not.toHaveBeenCalled();
  });
});
