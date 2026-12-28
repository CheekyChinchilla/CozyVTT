/**
 * What the server was sent and is not done with is counted in bytes, for each
 * person and for everybody, and one more than there is room for is refused.
 */

import { beginUnderWay, bytesUnderWay, isTooLarge, UNDER_WAY, UNKNOWN_UNDER_WAY } from '../underWay';

const KB = 1_000;
beforeEach(() => {
  Object.entries({ ofOne: 100 * KB, inAll: 200 * KB, forLittle: 50 * KB, little: 20 * KB, forUrgent: 30 * KB, eachAtLeast: KB })
    .forEach(([what, bytes]) => { jest.replaceProperty(UNDER_WAY, what as keyof typeof UNDER_WAY, bytes); });
});
afterEach(() => { jest.restoreAllMocks(); });

/** Begins what is asked of it, and ends all of it. */
function begun() {
  const all: Array<() => void> = [];
  return {
    begin: (who: string, bytes: number, options?: { urgent?: boolean; isKnown?: boolean }): boolean => {
      const end = beginUnderWay(who, bytes, options);
      if (end) all.push(end);
      return end !== null;
    },
    endAll: () => { for (const end of all) end(); },
  };
}

it('has room for so much of one person’s, and for others’ beside it', () => {
  const { begin, endAll } = begun();
  expect([begin('ash', 60 * KB), begin('ash', 60 * KB), begin('ash', 40 * KB), begin('ash', 1)]).toEqual([true, false, true, false]);
  expect(begin('elm', 40 * KB)).toBe(true);
  endAll();
  expect(bytesUnderWay()).toBe(0);
  expect(begin('ash', 60 * KB)).toBe(true);
  endAll();
});

it('counts each for something, however little it was sent with', () => {
  const { begin, endAll } = begun();
  const letIn = Array.from({ length: 150 }, () => begin('ash', 10)).filter(Boolean).length;
  expect(letIn).toBe(100);
  endAll();
});

it('has no room for one that takes more than a person may have, whatever else there is', () => {
  const { begin, endAll } = begun();
  expect([isTooLarge(100 * KB), begin('ash', 100 * KB)]).toEqual([false, true]);
  endAll();
  expect([isTooLarge(101 * KB), begin('ash', 101 * KB)]).toEqual([true, false]);
  endAll();
});

it('leaves each person half of what the others leave, so that no few of them take it all', () => {
  const { begin, endAll } = begun();
  const mostOf = (who: string): number => {
    let had = 0;
    while (begin(who, KB)) had += 1;
    return had;
  };
  expect(['ash', 'elm', 'fir'].map(mostOf)).toEqual([100, 50, 25]);
  // Room for one more thing of some size is left, and all of it for those who have little.
  expect([begin('oak', 13 * KB), begin('yew', 20 * KB)]).toEqual([true, true]);
  expect([begin('ash', KB), begin('elm', KB), begin('fir', KB)]).toEqual([false, false, false]);
  endAll();
  expect(bytesUnderWay()).toBe(0);
});

it('keeps some for those who have little under way, and more for what cannot wait', () => {
  const { begin, endAll } = begun();
  for (let i = 0; i < 10; i += 1) expect(begin(`crowd ${i}`, 20 * KB)).toBe(true);
  // The rest of it is for them alone, and for what a page cannot do without.
  expect([begin('ash', 30 * KB), begin('ash', 15 * KB), begin('elm', 20 * KB), begin('fir', 25 * KB, { urgent: true })]).toEqual([false, true, true, false]);
  expect([begin('fir', 15 * KB, { urgent: true }), begin('oak', KB)]).toEqual([true, false]);
  endAll();
  expect([begin('ash', 100 * KB), begin('ash', 20 * KB), begin('ash', 20 * KB, { urgent: true }), begin('ash', 20 * KB, { urgent: true })]).toEqual([true, false, true, false]);
  endAll();
  expect(bytesUnderWay()).toBe(0);
});

it('has a room apart for those it does not know, who take none of the others’', () => {
  const { begin, endAll } = begun();
  Object.entries({ ofOne: 40 * KB, inAll: 80 * KB, forLittle: 20 * KB, little: 5 * KB })
    .forEach(([what, bytes]) => { jest.replaceProperty(UNKNOWN_UNDER_WAY, what as keyof typeof UNKNOWN_UNDER_WAY, bytes); });
  let letIn = 0;
  for (let i = 0; i < 500; i += 1) if (begin(`address ${i}`, 5 * KB, { isKnown: false })) letIn += 1;
  expect(letIn).toBe(20);
  expect([begin('address 1', KB, { isKnown: false }), begin('ash', 100 * KB)]).toEqual([false, true]);
  expect(bytesUnderWay()).toBe(200 * KB);
  endAll();
  expect(bytesUnderWay()).toBe(0);
});

it('ends each once', () => {
  const [first, second] = [beginUnderWay('ash', 50 * KB), beginUnderWay('ash', 40 * KB)];
  first?.();
  first?.();
  expect(bytesUnderWay()).toBe(40 * KB);
  second?.();
  expect(bytesUnderWay()).toBe(0);
});

it('counts none for longer than anything takes, whatever has become of it', async () => {
  jest.replaceProperty(UNDER_WAY, 'atMostMs', 50);
  const { begin, endAll } = begun();
  expect([begin('ash', 100 * KB), begin('ash', KB)]).toEqual([true, false]);
  await new Promise((resolve) => { setTimeout(resolve, 80); });
  expect(bytesUnderWay()).toBe(0);
  expect(begin('ash', 100 * KB)).toBe(true);
  endAll();
  expect(bytesUnderWay()).toBe(0);
});
