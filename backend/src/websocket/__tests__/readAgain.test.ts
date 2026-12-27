/**
 * sendAsRead sends what it read only where nothing it holds was changed or
 * told since the read began, and reads again where something was. So does
 * answerAsRead what it made of a read, for a request that is to be answered.
 */

import type { InSteps } from '../../utils/inSteps';
import { answerAsRead, exploredOf, sendAsRead, tableOf, toldApart, turnOf } from '../readAgain';

const TABLE = tableOf('campaign');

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
  /** Work of three steps, with the map's pages told of something in the middle of it the first `times`. */
  function workMeeting(times: number) {
    let works = 0;
    return jest.fn(function* (read: number): InSteps<string> {
      works += 1;
      const work = works;
      yield;
      if (work <= times) toldApart(TOLD);
      yield;
      return `made of ${read}`;
    });
  }

  it('is of the first read where its pages were told nothing meanwhile', async () => {
    const [read, answer] = [readsMeeting(0), jest.fn()];
    await answerAsRead([TABLE, TOLD], read, workMeeting(0), answer);
    expect(answer.mock.calls).toEqual([['made of 1']]);
  });

  it.each([[1, 2], [2, 3]])('is of a newer read where they were, %i times', async (times, made) => {
    const [read, answer] = [readsMeeting(0), jest.fn()];
    await answerAsRead([TABLE, TOLD], read, workMeeting(times), answer);
    expect(answer.mock.calls).toEqual([[`made of ${made}`]]);
  });

  it('is of the third read at the latest, however often they are', async () => {
    const [read, answer] = [readsMeeting(5), jest.fn()];
    await answerAsRead([TABLE, TOLD], read, workMeeting(5), answer);
    expect(answer.mock.calls).toEqual([['made of 3']]);
  });

  it('is not made where the read has answered already', async () => {
    const [work, answer] = [workMeeting(0), jest.fn()];
    const read = jest.fn(async () => { toldApart(TOLD); return null; });
    await answerAsRead([TABLE, TOLD], read, work, answer);
    expect([read, work, answer].map((called) => called.mock.calls.length)).toEqual([1, 0, 0]);
  });
});
