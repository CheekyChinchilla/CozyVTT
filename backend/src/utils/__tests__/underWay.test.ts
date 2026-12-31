/**
 * What the server was sent and is not done with has two caps, one person's and
 * everybody's, and one more than there is room for is refused.
 */

import { beginUnderWay, bytesTaken, bytesUnderWay, UNDER_WAY } from '../underWay';

const KB = 1_000;
beforeEach(() => {
  Object.entries({ perByteSent: 1, each: 0, ofOne: 100 * KB, inAll: 200 * KB, forLittle: 50 * KB, little: 20 * KB })
    .forEach(([what, bytes]) => { jest.replaceProperty(UNDER_WAY, what as keyof typeof UNDER_WAY, bytes); });
});

const ends: Array<() => void> = [];
/** Begins one, and says whether there was room for it. */
const begin = (who: string, sent: number): boolean => {
  const end = beginUnderWay(who, sent);
  if (typeof end === 'function') ends.push(end);
  return typeof end === 'function';
};
afterEach(() => {
  for (const end of ends.splice(0)) end();
  jest.restoreAllMocks();
  expect(bytesUnderWay()).toBe(0);
});

it('counts one for the most its bytes may take once they are read, and for something however few they are', () => {
  jest.restoreAllMocks();
  expect([bytesTaken(0), bytesTaken(1_000)]).toEqual([UNDER_WAY.each, UNDER_WAY.each + 1_000 * UNDER_WAY.perByteSent]);
  expect(begin('ash', 1_000)).toBe(true);
  expect(bytesUnderWay()).toBe(bytesTaken(1_000));
});

it('counts each square of a map one names besides', () => {
  jest.restoreAllMocks();
  expect(bytesTaken(1_000, 20_000)).toBe(bytesTaken(1_000) + 20_000 * UNDER_WAY.perSquare);
  const end = beginUnderWay('ash', 1_000, 20_000);
  expect(bytesUnderWay()).toBe(bytesTaken(1_000, 20_000));
  if (typeof end === 'function') end();
});

it('has room for one person’s up to their cap, and for others’ beside it', () => {
  expect([begin('ash', 60 * KB), begin('ash', 60 * KB), begin('ash', 40 * KB), begin('ash', 1)]).toEqual([true, false, true, false]);
  expect(begin('elm', 40 * KB)).toBe(true);
});

it('has room for everybody’s up to the cap on all, and some beside it for those who have little', () => {
  expect([begin('ash', 100 * KB), begin('elm', 100 * KB), begin('fir', 21 * KB)]).toEqual([true, true, false]);
  expect([begin('fir', 20 * KB), begin('fir', 1), begin('oak', 20 * KB), begin('yew', 20 * KB)]).toEqual([true, false, true, false]);
  expect(begin('yew', 10 * KB)).toBe(true);
});

it('says whether it is the sender’s own or everybody’s that leave no room for one', () => {
  begin('ash', 100 * KB);
  expect(beginUnderWay('ash', 1)).toBe('yours');
  begin('elm', 100 * KB);
  // Of one with little under way the server has room for some more.
  expect([beginUnderWay('elm', 1), beginUnderWay('fir', 21 * KB), begin('fir', 20 * KB)]).toEqual(['yours', 'everyones', true]);
  // Past both, it is told of its own, which it can do something about.
  expect(beginUnderWay('oak', 101 * KB)).toBe('yours');
});

it('has room for those who are not signed in that nobody else’s is, and that takes none of theirs', () => {
  jest.replaceProperty(UNDER_WAY, 'ofOneSignedOut', 30 * KB);
  jest.replaceProperty(UNDER_WAY, 'inAllSignedOut', 50 * KB);
  const signedOut = (who: string, sent: number) => {
    const end = beginUnderWay(who, sent, 0, 'signedOut');
    if (typeof end === 'function') ends.push(end);
    return typeof end === 'function';
  };
  expect([begin('ash', 100 * KB), begin('elm', 100 * KB), begin('fir', 21 * KB)]).toEqual([true, true, false]);
  expect([signedOut('here', 30 * KB), signedOut('here', 1), signedOut('there', 20 * KB), signedOut('there', 1)]).toEqual([true, false, true, false]);
  expect([begin('fir', 20 * KB), begin('oak', 20 * KB)]).toEqual([true, true]);
});

it('ends each once', () => {
  const [first, second] = [beginUnderWay('ash', 50 * KB), beginUnderWay('ash', 40 * KB)];
  if (typeof first !== 'function' || typeof second !== 'function') throw new Error('There was room for both');
  first();
  first();
  expect(bytesUnderWay()).toBe(40 * KB);
  second();
});

it('counts none for longer than anything takes, whatever has become of it', async () => {
  jest.replaceProperty(UNDER_WAY, 'atMostMs', 50);
  expect([begin('ash', 100 * KB), begin('ash', KB)]).toEqual([true, false]);
  await new Promise((resolve) => { setTimeout(resolve, 80); });
  expect(bytesUnderWay()).toBe(0);
  expect(begin('ash', 100 * KB)).toBe(true);
});
