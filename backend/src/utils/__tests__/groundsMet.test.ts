import { setFlagsFromString } from 'v8';
import { runInNewContext } from 'vm';
import { GROUNDS_MET_KEPT, groundsMetKept, letMetGo, metBy } from '../groundsMet';
import { outlineOf, type Outline } from '../outline';

const { atMostBytes } = GROUNDS_MET_KEPT;
const outline = (i: number): Outline => outlineOf({ points: [{ x: i, y: 0 }, { x: i + 1, y: 0 }, { x: i, y: 1 }] });
const outlines = (count: number): Outline[] => Array.from({ length: count }, (_, i) => outline(i));

/** What is in memory with all let go that nothing holds. */
function memoryHeld(): number {
  setFlagsFromString('--expose-gc');
  runInNewContext('gc()');
  runInNewContext('gc()');
  return process.memoryUsage().heapUsed;
}

const known: Outline[] = [];
afterEach(() => {
  GROUNDS_MET_KEPT.atMostBytes = atMostBytes;
  known.splice(0).forEach(letMetGo);
  expect(groundsMetKept()).toBe(0);
});

it('answers what was answered before, for as long as the sight is kept', () => {
  const [sight, passing, ...lights] = outlines(5);
  known.push(sight);
  metBy(sight, true).note(lights[0], true);
  metBy(sight, true).note(lights[1], false);
  expect(lights.map((light) => metBy(sight, true).known(light))).toEqual([true, false, undefined]);
  metBy(passing, false).note(lights[0], true);
  expect(metBy(passing, false).known(lights[0])).toBeUndefined();
  letMetGo(sight);
  expect(metBy(sight, true).known(lights[0])).toBeUndefined();
});

it('takes no more than it is counted for, of 250 sights asked about 200 lights each, and no more than its limit of more', () => {
  const [sights, lights] = [outlines(250), outlines(200)];
  known.push(...sights);
  const ask = (sight: Outline) => { for (const light of lights) metBy(sight, true).note(light, light !== lights[3]); };
  GROUNDS_MET_KEPT.atMostBytes = 100_000_000;
  ask(sights[0]);
  const [before, counted] = [memoryHeld(), groundsMetKept()];
  sights.slice(1).forEach(ask);
  const grown = memoryHeld() - before;
  expect(grown).toBeGreaterThan(1_000_000);
  expect(groundsMetKept() - counted).toBeGreaterThan(grown);

  GROUNDS_MET_KEPT.atMostBytes = 1_000_000;
  ask(sights[0]);
  expect(groundsMetKept()).toBeLessThanOrEqual(1_000_000);
  // The one asked about last is there, the one asked about longest ago is not.
  expect(metBy(sights[0], true).known(lights[3])).toBe(false);
  expect(metBy(sights[1], true).known(lights[3])).toBeUndefined();
});

it('keeps the answers of one sight in bounds however many lights come and go', () => {
  const [sight] = outlines(1);
  known.push(sight);
  for (let i = 0; i < 5_000; i += 1) metBy(sight, true).note(outline(i), true);
  expect(groundsMetKept()).toBeLessThan(100_000);
});
