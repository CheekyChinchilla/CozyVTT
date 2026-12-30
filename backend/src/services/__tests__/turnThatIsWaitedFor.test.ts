/**
 * A turn at what one change has at a time is waited for as a change is: so
 * many of one sender's at once, for so long, and then its place goes to the
 * next.
 */

import { prisma } from '../../config/database';
import { TooManyWaiting, type PastLimit } from '../../utils/waitingRoom';
import { createTurnQueue } from '../../utils/turnQueue';
import { changesWaiting, changeThatWaits, turnThatIsWaitedFor, WaitedTooLong, WAITING_AT_ONCE } from '../changeThatWaits';
import { NOT_MADE } from '../../utils/refused';

afterEach(() => { jest.restoreAllMocks(); });

const failure = (work: Promise<unknown>) => work.then(() => 'made', (error: unknown) => error);
const inAWhile = () => Date.now() + 5_000;

it.each<[PastLimit, number]>([['yours', 429], ['everyones', 503], ['tooLarge', 503]])('refused for a limit is answered with its own words: %s', (limit, status) => {
  expect(new TooManyWaiting(limit).refusal).toMatchObject({ status, message: NOT_MADE[limit] });
});

it('is had at once where nobody has it, and counts as no wait', async () => {
  jest.replaceProperty(WAITING_AT_ONCE, 'all', 0);
  const turns = createTurnQueue();
  const release = await turnThatIsWaitedFor('ada', turns, 'map', inAWhile());
  expect(turns.isTaken('map')).toBe(true);
  release();
  expect(turns.isTaken('map')).toBe(false);
});

it('is refused to a sender who has as many waiting as they may, and not to the others', async () => {
  jest.replaceProperty(WAITING_AT_ONCE, 'each', 2);
  const turns = createTurnQueue();
  const release = await turnThatIsWaitedFor('ada', turns, 'map', inAWhile());
  const hers = [1, 2].map(() => turnThatIsWaitedFor('ada', turns, 'map', inAWhile()));
  const refused = await failure(turnThatIsWaitedFor('ada', turns, 'map', inAWhile()));
  expect(refused).toBeInstanceOf(TooManyWaiting);
  expect(turns.waitingFor('map')).toBe(2);
  const his = turnThatIsWaitedFor('bo', turns, 'map', inAWhile());
  expect(changesWaiting()).toBe(3);
  release();
  await Promise.all([...hers, his].map((turn) => turn.then((letGo) => { letGo(); })));
  expect([changesWaiting(), turns.waitingFor('map'), turns.isTaken('map')]).toEqual([0, 0, false]);
});

it('is had by one with nothing else waiting though others have all the places there are, and by none of theirs that gave way', async () => {
  const turns = createTurnQueue();
  const flooders = Array.from({ length: WAITING_AT_ONCE.all / WAITING_AT_ONCE.each }, (_, n) => `flooder ${n}`);
  const held = await Promise.all([...flooders, 'cy'].map((sender) => turnThatIsWaitedFor(sender, turns, `${sender}'s file`, inAWhile())));
  const flood = flooders.map((sender) => Array.from({ length: WAITING_AT_ONCE.each }, () => turnThatIsWaitedFor(sender, turns, `${sender}'s file`, inAWhile()).then((release) => { release(); return 'had'; }, (error: unknown) => (error instanceof TooManyWaiting ? 'gave way' : error))));
  expect(changesWaiting()).toBe(WAITING_AT_ONCE.all);
  const hers = turnThatIsWaitedFor('cy', turns, "cy's file", inAWhile());
  expect(changesWaiting()).toBe(WAITING_AT_ONCE.all);
  for (const release of held) release();
  (await hers)();
  const came = (await Promise.all(flood.map((theirs) => Promise.all(theirs)))).map((theirs) => theirs.filter((what) => what === 'gave way').length);
  expect(came.reduce((all, one) => all + one)).toBe(1);
  expect(flooders.map((sender) => turns.isTaken(`${sender}'s file`))).toEqual(flooders.map(() => false));
  expect(changesWaiting()).toBe(0);
});

it('is given up when its time is over, and goes to the next when it comes', async () => {
  const turns = createTurnQueue();
  const release = await turnThatIsWaitedFor('ada', turns, 'map', inAWhile());
  const late = failure(turnThatIsWaitedFor('bo', turns, 'map', Date.now() + 20));
  const next = turnThatIsWaitedFor('cy', turns, 'map', inAWhile());
  expect(await late).toBeInstanceOf(WaitedTooLong);
  expect(changesWaiting()).toBe(1);
  release();
  (await next)();
});

it('is no reason to begin a change whose time it used up, unless that puts right what is done', async () => {
  const opened = jest.spyOn(prisma, '$transaction').mockImplementation((async () => 'made') as never);
  const time = { until: Date.now() - 1 };
  expect(await failure(changeThatWaits('ada', async () => 'made', time))).toBeInstanceOf(WaitedTooLong);
  expect(opened).not.toHaveBeenCalled();
  expect(await changeThatWaits('ada', async () => 'made', { ...time, neverRefused: true })).toBe('made');
});
