/**
 * Work done a step at a time comes to the same whether it is done at once or
 * with the thread given back in between, and gives it back only once it has
 * held it long enough.
 */

import { campaignLine, placeIn } from '../campaignLine';
import { atOnce, givingWay, LEFT_OFF, THREAD_HELD, timed, unlessGone, type InSteps } from '../inSteps';

// Each campaign here is of somebody else, which takes no time to find out.
jest.mock('../campaignOwner', () => ({ ownerOf: async (campaignId: string) => campaignId }));
afterEach(() => { jest.restoreAllMocks(); });

/** Work of so many steps, each written down in `done`. */
function* steps(count: number, done: string[]): InSteps<number> {
  for (let i = 1; i <= count; i += 1) {
    done.push(`step ${i}`);
    yield;
  }
  return count;
}

it('is done at once by whoever cannot wait, or what is left of it', () => {
  const done: string[] = [];
  const work = steps(3, done);
  work.next();
  expect(atOnce(work)).toBe(3);
  expect(done).toEqual(['step 1', 'step 2', 'step 3']);
});

it('lets what else waits for the thread go between two steps, once it has held it long enough', async () => {
  jest.replaceProperty(THREAD_HELD, 'atMostMs', 0);
  const done: string[] = [];
  const other = () => { done.push('other'); if (done.length < 7) setImmediate(other); };
  setImmediate(other);
  expect(await givingWay(steps(3, done), 'table')).toBe(3);
  const begun = done.indexOf('step 1');
  expect(done.slice(begun, begun + 5)).toEqual(['step 1', 'other', 'step 2', 'other', 'step 3']);
});

it('keeps the thread for work that takes less than that', async () => {
  const done: string[] = [];
  setImmediate(() => { done.push('other'); });
  await givingWay(steps(1000, done), 'table');
  expect(done).not.toContain('other');
});

it('is begun once whatever is part done has been finished, however many ask, and others have the thread all the while', async () => {
  jest.replaceProperty(THREAD_HELD, 'atMostMs', 0);
  const done: string[] = [];
  let [others, going] = [0, true];
  const other = () => { others += 1; if (going) setImmediate(other); };
  setImmediate(other);
  const piece = function* (name: string): InSteps<void> {
    for (let i = 1; i <= 3; i += 1) {
      done.push(`${name}${i}`);
      yield;
    }
  };
  await Promise.all(['a', 'b', 'c'].map((name) => givingWay(piece(name), 'table')));
  going = false;
  expect(done).toEqual(['a1', 'a2', 'a3', 'b1', 'b2', 'b3', 'c1', 'c2', 'c3']);
  expect(others).toBeGreaterThanOrEqual(9);
});

it('goes on by campaign in turns, so that one with much to do does not keep the others waiting', async () => {
  jest.replaceProperty(THREAD_HELD, 'atMostMs', 0);
  jest.replaceProperty(THREAD_HELD, 'outOfLineMs', 0);
  const done: string[] = [];
  const piece = function* (name: string): InSteps<void> {
    yield;
    done.push(name);
  };
  const asked = [['a', 'a1'], ['a', 'a2'], ['a', 'a3'], ['b', 'b1'], ['b', 'b2'], ['c', 'c1']];
  await Promise.all(asked.map(([campaign, name]) => givingWay(piece(name), campaign)));
  expect(done).toEqual(['a1', 'b1', 'c1', 'a2', 'b2', 'a3']);
});

it('gives the thread back between short pieces too, once they have held it that long together', async () => {
  let clock = 0;
  jest.spyOn(performance, 'now').mockImplementation(() => clock);
  let [heldSince, longest, going] = [0, 0, true];
  const other = () => {
    longest = Math.max(longest, clock - heldSince);
    heldSince = clock;
    if (going) setImmediate(other);
  };
  setImmediate(other);
  const page = function* (): InSteps<void> {
    for (let i = 0; i < 20; i += 1) {
      clock += 1;
      yield;
    }
  };
  // A map's pages, one after another, none of which takes long enough to wait in the line.
  for (let pages = 0; pages < 40; pages += 1) await givingWay(page(), 'table');
  await new Promise((resolve) => { setImmediate(resolve); });
  going = false;
  expect(clock).toBe(800);
  expect(longest).toBeLessThanOrEqual(THREAD_HELD.atMostMs + THREAD_HELD.outOfLineMs);
});

it('is done in one go for as long as a short piece may take, so that of many asked for at once one is part done', async () => {
  let clock = 0;
  jest.spyOn(performance, 'now').mockImplementation(() => clock);
  let [begun, most, inBetween] = [0, 0, 0];
  const page = function* (): InSteps<void> {
    begun += 1;
    for (let i = 0; i < 20; i += 1) {
      most = Math.max(most, begun);
      clock += 1;
      yield;
    }
    begun -= 1;
  };
  let going = true;
  const other = () => { if (begun > 0) inBetween += 1; if (going) setImmediate(other); };
  setImmediate(other);
  // Two of them come to less than a hold, and what is left of it is not enough for a third.
  await Promise.all(Array.from({ length: 10 }, () => givingWay(page(), 'table')));
  going = false;
  expect({ most, inBetween, clock }).toEqual({ most: 1, inBetween: 0, clock: 200 });
});

describe('beside a long piece that is part done', () => {
  /** A clock that a step moves on by a millisecond, and a piece of ten seconds, whose steps are counted. */
  function longPiece() {
    let clock = 0;
    jest.spyOn(performance, 'now').mockImplementation(() => clock);
    const step = () => { clock += 1; };
    const long = { steps: 0, isDone: false };
    const work = function* (): InSteps<void> {
      for (; long.steps < 10_000; long.steps += 1) {
        step();
        yield;
      }
      long.isDone = true;
    };
    return { long, work, step };
  }

  it('a short one is done without waiting for it', async () => {
    const { long, work, step } = longPiece();
    const first = givingWay(work(), 'table');
    const short = function* (): InSteps<string> {
      for (let i = 0; i < 5; i += 1) {
        step();
        yield;
      }
      return 'a small map';
    };
    expect(await givingWay(short(), 'another table')).toBe('a small map');
    expect(long.isDone).toBe(false);
    await first;
  });

  it('nor do short ones that begin when others have held the thread for a while', async () => {
    const { long, work, step } = longPiece();
    const first = givingWay(work(), 'table');
    const short = function* (): InSteps<void> {
      for (let i = 0; i < 20; i += 1) {
        step();
        yield;
      }
    };
    for (let maps = 0; maps < 40; maps += 1) await givingWay(short(), 'another table');
    expect(long.isDone).toBe(false);
    await first;
  });

  it('another long one of the same table waits, once as much of it is done as a short one has', async () => {
    const { long, work, step } = longPiece();
    const first = givingWay(work(), 'table');
    let [steps, meanwhile] = [0, 0];
    const second = givingWay((function* (): InSteps<void> {
      for (; steps < 1000; steps += 1) {
        step();
        if (!long.isDone) meanwhile += 1;
        yield;
      }
    })(), 'table');
    await Promise.all([first, second]);
    expect(steps).toBe(1000);
    expect(meanwhile).toBe(THREAD_HELD.outOfLineMs);
  });

  it('another long one of a table that has had less of it is done between two steps of the first', async () => {
    const { long, work, step } = longPiece();
    const first = givingWay(work(), 'table');
    await givingWay((function* (): InSteps<void> {
      for (let i = 0; i < 1000; i += 1) {
        step();
        yield;
      }
    })(), 'another table');
    expect(long.isDone).toBe(false);
    // What it did before the other came to the line, and a tenth of a second or two in it.
    expect(long.steps).toBeLessThan(400);
    await first;
    expect(long.steps).toBe(10_000);
  });
});

it('does not keep the next waiting once it has failed', async () => {
  const failing = function* (): InSteps<void> {
    yield;
    throw new Error('no such light');
  };
  const [first, second] = [givingWay(failing(), 'table'), givingWay(steps(2, []), 'table')];
  await expect(first).rejects.toThrow('no such light');
  expect(await second).toBe(2);
});

it('is left off once whoever it is for has gone, and not begun for one who had', () => {
  const done: string[] = [];
  expect(atOnce(unlessGone(steps(5, done), () => done.length === 2))).toBe(LEFT_OFF);
  expect(done).toEqual(['step 1', 'step 2']);
  expect(atOnce(unlessGone(steps(5, done), () => true))).toBe(LEFT_OFF);
  expect(done).toHaveLength(2);
  expect(atOnce(unlessGone(steps(5, done), () => false))).toBe(5);
});

it('is timed by its own steps, and not by what is done between them', () => {
  let clock = 0;
  jest.spyOn(performance, 'now').mockImplementation(() => clock);
  const work = timed((function* (): InSteps<string> {
    clock += 10;
    yield;
    clock += 15;
    return 'made';
  })());
  work.next();
  clock += 600;
  expect(work.next()).toEqual({ done: true, value: { value: 'made', heldMs: 25 } });
});

it('fails as the work does', async () => {
  // eslint-disable-next-line require-yield -- it fails in its first step
  const failing = function* (): InSteps<void> { throw new Error('no such light'); };
  await expect(givingWay(failing(), 'table')).rejects.toThrow('no such light');
  expect(() => atOnce(failing())).toThrow('no such light');
});

describe('a place kept in a line while several pieces are done', () => {
  /** Two long pieces of a campaign's, with what they come to kept until both are done. */
  const both = async (line: ReturnType<typeof campaignLine>, name: string, done: string[]) => {
    const place = placeIn(line, name);
    const piece = function* (of: string): InSteps<void> {
      for (let i = 1; i <= 2; i += 1) {
        done.push(`${name}-${of}${i}`);
        yield;
      }
    };
    await givingWay(piece('a'), name, place.enter);
    await givingWay(piece('b'), name, place.enter);
    done.push(`${name} over`);
    place.leave();
  };

  it('has another campaign wait until they are, once it has a long one too', async () => {
    jest.replaceProperty(THREAD_HELD, 'atMostMs', 0);
    const [line, done]: [ReturnType<typeof campaignLine>, string[]] = [campaignLine(), []];
    await Promise.all(['ash', 'elm'].map((name) => both(line, name, done)));
    expect(done).toEqual(['ash', 'elm'].flatMap((name) => ['a1', 'a2', 'b1', 'b2'].map((step) => `${name}-${step}`).concat(`${name} over`)));
  });

  it('is not taken for short ones, nor waited for by them', async () => {
    const [line, done]: [ReturnType<typeof campaignLine>, string[]] = [campaignLine(), []];
    const kept = placeIn(line, 'ash');
    await kept.enter();
    await both(line, 'elm', done);
    expect(done).toHaveLength(5);
    kept.leave();
    const next = placeIn(line, 'elm');
    await next.enter();
    next.leave();
  });
});
