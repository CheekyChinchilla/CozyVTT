/**
 * sendAsRead sends what it read only where nothing it holds was changed or
 * told since the read began, and reads again where something was.
 */

import { exploredOf, pageJoined, sendAsRead, tableOf, toldApart } from '../readAgain';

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
