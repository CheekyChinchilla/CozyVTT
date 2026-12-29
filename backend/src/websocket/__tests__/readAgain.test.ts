/**
 * sendAsRead sends what it read only where nothing it holds was changed or
 * told since the read began, and reads again where something was.
 */

import { exploredOf, pageJoined, sendAsRead, tableOf, tellAsRead, toldApart } from '../readAgain';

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

describe('what the pages are told, where one joins the campaign during the read', () => {
  /** Tells the pages there are, with one more joining `campaignId` during each of the first `times` reads, and answers who was told and who is told later. */
  async function toldWithJoins(times: number, campaignId = 'campaign', changes = 0) {
    const pages = [{ id: 'gm' }];
    const [told, later]: [string[][], string[][]] = [[], []];
    let reads = 0;
    await tellAsRead({ campaignId: 'campaign', pages: async () => [...pages], later: (ids) => { later.push([...ids]); } }, async (members) => {
      reads += 1;
      const joins = reads <= times ? { id: `joined ${reads}` } : null;
      await Promise.resolve();
      if (joins) {
        pages.push(joins);
        pageJoined(campaignId, 'user-a', joins.id);
      }
      if (reads <= changes) toldApart(TABLE);
      return members.map(({ id }) => id);
    }, (members) => { told.push(members); });
    return { reads, told, later };
  }

  it.each<[string, number, string, number, { reads: number; told: string[]; later: string[][] }]>([
    ['is read again, with that page among them', 1, 'campaign', 0, { reads: 2, told: ['gm', 'joined 1'], later: [] }],
    ['is not where it joined another campaign', 1, 'another campaign', 0, { reads: 1, told: ['gm'], later: [] }],
    ['is read again once however many join, and the last is told by itself', 50, 'campaign', 0, { reads: 2, told: ['gm', 'joined 1'], later: [['joined 2']] }],
    ['is sent all the same where each read before met a change', 50, 'campaign', 4, { reads: 5, told: ['gm', 'joined 1', 'joined 2', 'joined 3', 'joined 4'], later: [['joined 5']] }],
  ])('%s', async (_what, times, campaignId, changes, { reads, told, later }) => {
    expect(await toldWithJoins(times, campaignId, changes)).toEqual({ reads, told: [told], later });
  });

  it('is not read again for one that is there already as the pages are asked for', async () => {
    const read = jest.fn(async () => 'read');
    await tellAsRead({ campaignId: 'campaign', pages: async () => { pageJoined('campaign', 'user-a', 'early'); return [{ id: 'early' }]; }, later: () => { throw new Error('It was told'); } }, read, () => { /* sent */ });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('is not read again where nobody who joins has missed anything', async () => {
    const read = jest.fn(async () => { pageJoined('campaign', 'user-a', 'late'); });
    await tellAsRead({ campaignId: 'campaign', pages: async () => [] }, read, () => { /* sent */ });
    await sendAsRead([TABLE], read, () => { /* sent */ });
    expect(read).toHaveBeenCalledTimes(2);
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
