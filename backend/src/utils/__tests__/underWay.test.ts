/**
 * What the server was sent and is not done with is counted in bytes, for each
 * person and for everybody, and one more than there is room for is refused.
 */

import { setFlagsFromString } from 'v8';
import { runInNewContext } from 'vm';
import { bytesHeld } from '../bytesHeld';
import { beginUnderWay, bytesUnderWay, UNDER_WAY } from '../underWay';

const KB = 1_000;
beforeEach(() => {
  Object.entries({ ofOne: 100 * KB, inAll: 250 * KB, forLittle: 50 * KB, little: 20 * KB, forUrgent: 30 * KB, eachAtLeast: KB })
    .forEach(([what, bytes]) => { jest.replaceProperty(UNDER_WAY, what as keyof typeof UNDER_WAY, bytes); });
});
afterEach(() => { jest.restoreAllMocks(); });

/** Begins what is asked of it, and ends all of it. */
function begun() {
  const all: Array<() => void> = [];
  return {
    begin: (who: string, bytes: number, options?: { urgent?: boolean }): boolean => {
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
  expect(begin('elm', 60 * KB)).toBe(true);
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

it('lets one in that is larger than a person may have, where they have nothing else, and never past what there is in all', () => {
  const { begin, endAll } = begun();
  expect([begin('ash', 150 * KB), begin('ash', 1)]).toEqual([true, false]);
  expect([begin('elm', 150 * KB), begin('elm', 90 * KB)]).toEqual([false, true]);
  endAll();
});

it('keeps some for those who have little under way, and more for what cannot wait', () => {
  const { begin, endAll } = begun();
  for (const who of ['ash', 'elm']) expect(begin(who, 100 * KB)).toBe(true);
  expect(begin('fir', 50 * KB)).toBe(true);
  // All of it is taken. Whoever fills it has none of the rest.
  expect([begin('ash', KB), begin('oak', 30 * KB), begin('oak', 15 * KB), begin('oak', 10 * KB)]).toEqual([false, false, true, false]);
  endAll();
  expect([begin('ash', 100 * KB), begin('ash', 20 * KB), begin('ash', 20 * KB, { urgent: true }), begin('ash', 20 * KB, { urgent: true })]).toEqual([true, false, true, false]);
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

/** What the heap holds once all that nothing holds has been collected. */
function heapHeld(): number {
  setFlagsFromString('--expose-gc');
  runInNewContext('gc()');
  runInNewContext('gc()');
  return process.memoryUsage().heapUsed;
}

describe('how much a message takes once it is read', () => {
  const read = (text: string): unknown => JSON.parse(text);
  it.each<[string, string]>([
    ['empty objects', `[${'{},'.repeat(100_000)}{}]`],
    ['empty lists', `[${'[],'.repeat(100_000)}[]]`],
    ['walls', JSON.stringify(Array.from({ length: 5_000 }, (_, i) => ({ id: `wall-${i}`, x1: i + 0.5, y1: 2.25, x2: i, y2: 4, type: 'wall' })))],
    ['a long text', JSON.stringify('a'.repeat(1_000_000))],
  ])('is told of %s as no less than it takes, and as three and a half times that at most', (_what, text) => {
    const values: unknown[] = [];
    const before = heapHeld();
    for (let i = 0; i < 8; i += 1) values.push(read(text));
    const took = (heapHeld() - before) / values.length;
    const told = bytesHeld(values[0]);
    expect(told).toBeGreaterThan(took * 0.95);
    expect(told).toBeLessThan(took * 3.5);
  });

  it('is told of one nested as deep as a message can be', () => {
    const deep = read(`${'['.repeat(5_000)}${']'.repeat(5_000)}`);
    expect(bytesHeld(deep)).toBe(5_000 * 32 + 4_999 * 8);
  });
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
