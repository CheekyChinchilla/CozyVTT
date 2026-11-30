/**
 * The steps the walk over a package's stat blocks takes with the maps
 * (mapSteps in services/statBlockWalk.ts): what it brings with no lock is
 * read a few maps at a time and kept only up to its limit before it is
 * written, and a map larger than a share of that limit is brought by itself
 * under its own lock, once everything before it is written. Whatever the
 * maps hold, what is held at once stays bounded, and every map is taken once,
 * in id order.
 */

import { MAP_LIMITS, mapSteps, type MapLimits, type MapStep } from '../statBlockWalk';

const MB = 1024 * 1024;

/** The most the walk holds at once following `steps` (what it has brought and not written, with a read in hand), and the ids in the order it takes them. */
function replay(steps: MapStep[], sizes: Map<string, number>, limits: MapLimits) {
  let held = 0;
  let most = 0;
  const order: string[] = [];
  for (const step of steps) {
    if (step.kind === 'write') {
      held = 0;
      continue;
    }
    if (step.kind === 'alone') {
      // Brought by itself, nothing else held.
      expect(held).toBe(0);
      expect(sizes.get(step.id) ?? 0).toBeGreaterThan(limits.alone);
      most = Math.max(most, sizes.get(step.id) ?? 0);
      order.push(step.id);
      continue;
    }
    const read = step.ids.reduce((sum, id) => sum + (sizes.get(id) ?? 0), 0);
    expect(read).toBeLessThanOrEqual(limits.read);
    held += read;
    most = Math.max(most, held);
    order.push(...step.ids);
  }
  return { most, order, last: steps[steps.length - 1] };
}

const idOf = (at: number): string => `map-${String(at).padStart(4, '0')}`;

describe('the steps the walk takes with the maps', () => {
  it('holds no more than its limit, and takes each map once in id order, for maps of any size', () => {
    const cases: number[][] = [
      [],
      [0, 0, 0],
      Array.from({ length: 50 }, () => 100 * 1024),
      // Ten maps at the most a map keeps, some 64 MB each: read together they would be 640 MB.
      Array.from({ length: 10 }, () => 64 * MB),
      [1 * MB, 9 * MB, 2 * MB, 7 * MB, 8 * MB, 30 * MB, 0, 5 * MB, 5 * MB, 5 * MB, 5 * MB, 5 * MB, 5 * MB, 5 * MB],
      Array.from({ length: 200 }, (_, at) => ((at * 7919) % 97) * 100 * 1024),
    ];
    for (const sizesInOrder of cases) {
      const sizes = sizesInOrder.map((size, at) => ({ id: idOf(at), size }));
      const steps = mapSteps(sizes);
      const { most, order, last } = replay(steps, new Map(sizes.map(({ id, size }) => [id, size])), MAP_LIMITS);
      expect(most).toBeLessThanOrEqual(Math.max(MAP_LIMITS.held, ...sizesInOrder.filter((size) => size > MAP_LIMITS.alone)));
      expect(order).toEqual(sizes.map(({ id }) => id));
      // Nothing brought is left unwritten.
      if (steps.some((step) => step.kind === 'read')) expect(last).toEqual(expect.objectContaining({ kind: expect.stringMatching(/^(write|alone)$/) }));
    }
  });

  it('brings a map past the share by itself, after writing what came before it', () => {
    const steps = mapSteps([{ id: idOf(0), size: MB }, { id: idOf(1), size: 64 * MB }, { id: idOf(2), size: MB }]);
    expect(steps).toEqual([
      { kind: 'read', ids: [idOf(0)] },
      { kind: 'write' },
      { kind: 'alone', id: idOf(1) },
      { kind: 'read', ids: [idOf(2)] },
      { kind: 'write' },
    ]);
  });

  it('writes what it has brought before it would hold more than its limit', () => {
    const limits: MapLimits = { held: 10, read: 4, alone: 4 };
    const steps = mapSteps([1, 2, 3, 4, 4, 1].map((size, at) => ({ id: idOf(at), size })), limits);
    expect(steps).toEqual([
      { kind: 'read', ids: [idOf(0), idOf(1)] },
      { kind: 'read', ids: [idOf(2)] },
      { kind: 'read', ids: [idOf(3)] },
      { kind: 'write' },
      { kind: 'read', ids: [idOf(4)] },
      { kind: 'read', ids: [idOf(5)] },
      { kind: 'write' },
    ]);
  });
});
