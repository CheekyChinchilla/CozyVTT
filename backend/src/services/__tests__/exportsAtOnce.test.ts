/**
 * How long a campaign export keeps its place where others wait for one.
 *
 * There are few places at campaigns' data and some more for exports under way
 * at all, and whoever downloads an archive may take it as slowly as they like.
 * So an export whose reader has kept it waiting for long gives its place to
 * somebody who has none: it is ended, and its download with it. With nobody
 * waiting it goes on, for as long as any export may.
 */

import { EXPORTS, EndedForOthers, placeToExport, type ExportPlace } from '../exportsAtOnce';
import { NoPlaceInTime } from '../../utils/places';
import { NotInTime } from '../../utils/within';

const kept = structuredClone(EXPORTS);
const places: ExportPlace[] = [];

/** Whoever downloads an export: whether they are behind with what was written, and what the download was ended with. */
class Reader {
  endedWith: Error | null = null;
  constructor(public writableNeedDrain: boolean) {}
  destroy(error: Error): void { this.endedWith = error; }
}
const [SLOW, FAST] = [true, false];

/** An export of `userId`'s that ends as its download does. */
async function exported(userId: string, isBehind: boolean): Promise<{ reader: Reader; place: ExportPlace }> {
  const reader = new Reader(isBehind);
  const place = await placeToExport(userId, reader);
  reader.destroy = (error) => { reader.endedWith = error; place.isOver(); };
  places.push(place);
  return { reader, place };
}
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => {
  Object.assign(EXPORTS, {
    data: { ofOwner: 1, inAll: 2 }, inAll: { ofOwner: 1, inAll: 3 }, waitMs: 2_000, lookEveryMs: 10,
    keptWhileOthersWait: { data: { forReader: 100, inAll: 60_000 }, underWay: { forReader: 200, inAll: 60_000 } },
  });
});
afterEach(() => {
  places.splice(0).forEach((place) => place.isOver());
  Object.assign(EXPORTS, structuredClone(kept));
});

it('gives the place of the one that kept it longest for a slow reader to one who has none', async () => {
  const [first, second] = [await exported('first', SLOW), await exported('second', SLOW)];
  const asked = performance.now();
  const third = await exported('third', FAST);
  expect(performance.now() - asked).toBeLessThan(EXPORTS.waitMs);
  expect(first.reader.endedWith).toBeInstanceOf(EndedForOthers);
  expect(first.reader.endedWith).toBeInstanceOf(NotInTime);
  expect(second.reader.endedWith).toBeNull();
  await pause(150);
  expect([second, third].map(({ reader }) => reader.endedWith)).toEqual([null, null]);
});

it('ends none while nobody waits, however slow its reader is', async () => {
  const [first, second] = [await exported('first', SLOW), await exported('second', SLOW)];
  await pause(250);
  expect([first, second].map(({ reader }) => reader.endedWith)).toEqual([null, null]);
});

it('ends none whose reader keeps up until it has had its place for as long as any may while others wait', async () => {
  EXPORTS.waitMs = 300;
  const under = [await exported('first', FAST), await exported('second', FAST)];
  await expect(exported('third', FAST)).rejects.toBeInstanceOf(NoPlaceInTime);
  expect(under.map(({ reader }) => reader.endedWith)).toEqual([null, null]);

  EXPORTS.keptWhileOthersWait.data.inAll = 100;
  await exported('third', FAST);
  expect(under.map(({ reader }) => reader.endedWith !== null)).toEqual([true, false]);
});

it('ends none for another export of its own owner’s', async () => {
  EXPORTS.waitMs = 300;
  const first = await exported('first', SLOW);
  await expect(exported('first', FAST)).rejects.toBeInstanceOf(NoPlaceInTime);
  expect(first.reader.endedWith).toBeNull();
});

it('ends no more of them than somebody waits for, while one ended has not given its place back', async () => {
  const [first, second] = [await exported('first', SLOW), await exported('second', SLOW)];
  first.reader.destroy = (error) => { first.reader.endedWith = error; };
  const third = exported('third', FAST);
  await pause(300);
  expect([first, second].map(({ reader }) => reader.endedWith !== null)).toEqual([true, false]);
  first.place.isOver();
  await third;
});

it('gives the place of one at its pictures to one who has none, where as many are under way as may be', async () => {
  EXPORTS.data.inAll = 3;
  const under = [await exported('first', SLOW), await exported('second', FAST), await exported('third', SLOW)];
  under.forEach(({ place }) => place.isAtPictures());
  await exported('fourth', FAST);
  expect(under.map(({ reader }) => reader.endedWith?.constructor ?? null)).toEqual([EndedForOthers, null, null]);
});

it('ends one that has been under way for as long as any may be, whoever waits', async () => {
  EXPORTS.allMs = 100;
  const { reader, place } = await exported('first', SLOW);
  place.isAtPictures();
  await pause(250);
  expect(reader.endedWith).toBeInstanceOf(NotInTime);
  expect(reader.endedWith).not.toBeInstanceOf(EndedForOthers);
});

it('gives up a place at the data in less than another waits for one, and none as soon as its reader is behind', () => {
  const { data, underWay } = kept.keptWhileOthersWait;
  expect(data.forReader).toBeLessThan(kept.waitMs);
  expect(data.forReader).toBeGreaterThanOrEqual(10_000);
  expect(underWay.forReader).toBeGreaterThanOrEqual(60_000);
  expect(data.inAll).toBeLessThan(kept.dataMs);
  expect(underWay.inAll).toBeLessThan(kept.allMs);
});
