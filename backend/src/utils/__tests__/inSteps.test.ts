/**
 * Work done a step at a time comes to the same whether it is done at once or
 * with the thread given back in between, and gives it back only once it has
 * held it long enough.
 */

import { atOnce, givingWay, LEFT_OFF, THREAD_HELD, timed, unlessGone, type InSteps } from '../inSteps';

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
  expect(await givingWay(steps(3, done))).toBe(3);
  expect(done.slice(0, 5)).toEqual(['step 1', 'other', 'step 2', 'other', 'step 3']);
});

it('keeps the thread for work that takes less than that', async () => {
  const done: string[] = [];
  setImmediate(() => { done.push('other'); });
  await givingWay(steps(1000, done));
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
  await Promise.all(['a', 'b', 'c'].map((name) => givingWay(piece(name))));
  going = false;
  expect(done).toEqual(['a1', 'a2', 'a3', 'b1', 'b2', 'b3', 'c1', 'c2', 'c3']);
  expect(others).toBeGreaterThanOrEqual(9);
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
    const first = givingWay(work());
    const short = function* (): InSteps<string> {
      for (let i = 0; i < 5; i += 1) {
        step();
        yield;
      }
      return 'a small map';
    };
    expect(await givingWay(short())).toBe('a small map');
    expect(long.isDone).toBe(false);
    await first;
  });

  it('another long one waits, once as much of it is done as a short one has', async () => {
    const { long, work, step } = longPiece();
    const first = givingWay(work());
    let [steps, meanwhile] = [0, 0];
    const second = givingWay((function* (): InSteps<void> {
      for (; steps < 1000; steps += 1) {
        step();
        if (!long.isDone) meanwhile += 1;
        yield;
      }
    })());
    await Promise.all([first, second]);
    expect(steps).toBe(1000);
    expect(meanwhile).toBe(THREAD_HELD.outOfLineMs);
  });
});

it('does not keep the next waiting once it has failed', async () => {
  const failing = function* (): InSteps<void> {
    yield;
    throw new Error('no such light');
  };
  const [first, second] = [givingWay(failing()), givingWay(steps(2, []))];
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
  await expect(givingWay(failing())).rejects.toThrow('no such light');
  expect(() => atOnce(failing())).toThrow('no such light');
});
