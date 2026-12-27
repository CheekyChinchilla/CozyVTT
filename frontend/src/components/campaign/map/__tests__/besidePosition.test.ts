/**
 * Where a copy goes on a map of squares or with no grid when the place beside
 * its original is taken: the nearest clear one by whole squares, or with no
 * grid against an edge of the map, found by comparing each token with a line
 * of them and never with every place, since the page stands still meanwhile.
 * And where it goes on a map narrower than the token.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Position, Size } from '@/types';
import { besidePosition, footprintsOverlap, mapCells } from '../coords';

// What two tokens share, across or up, is rounded once each time it is asked (footprintsOverlap).
const work = vi.hoisted(() => ({ rounded: 0 }));
vi.mock('@/utils/rules/mapGrid', async (original) => {
  const real = await original<typeof import('@/utils/rules/mapGrid')>();
  return { ...real, roundPosition: (cells: number) => { work.rounded += 1; return real.roundPosition(cells); } };
});

interface Placed { position: Position; size: Size }
const at = (x: number, y: number, side: number): Placed => ({ position: { x, y }, size: { width: side, height: side } });
const TYPES = ['square', 'none'] as const;

/** The same numbers from 0 up to 1 in every run. */
function numbers(seed: number): () => number {
  let held = seed;
  return () => {
    held = (held * 1103515245 + 12345) % 2 ** 31;
    return held / 2 ** 31;
  };
}

beforeEach(() => { work.rounded = 0; });

describe('the nearest clear place to an original', () => {
  /** By the rule alone: every place whole squares from it, and with no grid against the map's edges, asked of each token. */
  function byTheRule(gridType: (typeof TYPES)[number], from: Placed, others: Placed[], width: number, height: number): Position | null {
    const cells = mapCells({ width, height, gridType });
    const side = from.size.width;
    const thousandths = (value: number): number => Math.round(value * 1000);
    const along = (at: number, length: number): number[] => {
      const whole = Array.from({ length: 2 * length + 1 }, (_, i) => thousandths(at + i - length) / 1000);
      return [...new Set(gridType === 'none' ? [...whole, 0, length - side] : whole)].filter((to) => to >= 0 && to + side <= length);
    };
    const places: { position: Position; far: number }[] = [];
    for (const x of along(from.position.x, width)) {
      for (const y of along(from.position.y, height)) {
        const position = { x, y };
        if ([from, ...others].some((other) => footprintsOverlap(cells, { position, size: from.size }, other))) continue;
        places.push({ position, far: thousandths(x - from.position.x) ** 2 + thousandths(y - from.position.y) ** 2 });
      }
    }
    return places.sort((a, b) => a.far - b.far || b.position.x - a.position.x || b.position.y - a.position.y)[0]?.position ?? null;
  }

  it.each(TYPES)('is the one the rule gives on a map of the type %s, however the tokens there stand', (gridType) => {
    const next = numbers(11);
    const [width, height] = [17, 13];
    const put = (side: number): Placed => {
      const [x, y] = [next() * (width - side), next() * (height - side)];
      return gridType === 'square' ? at(Math.floor(x), Math.floor(y), side) : at(Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000, side);
    };
    let found = 0;
    for (let round = 0; round < 50; round++) {
      const original = put(1 + (round % 3));
      const cells = mapCells({ width, height, gridType });
      // One over the place beside it, which is asked before any other.
      const beside = { position: besidePosition(cells, original.position, original.size), size: original.size };
      const others = [beside, ...Array.from({ length: round }, () => put(1 + Math.floor(next() * 3)))];
      const place = byTheRule(gridType, original, others, width, height);
      if (!place) continue;
      expect(besidePosition(cells, original.position, original.size, others)).toEqual(place);
      found += 1;
    }
    expect(found).toBeGreaterThan(40);
  });

  it.each([
    ['square', 'one place left', { x: 70, y: 70 }],
    ['none', 'one place left', { x: 70, y: 70 }],
    ['square', 'none', { x: 1, y: 1 }],
    ['none', 'none', { x: 10, y: 0 }],
  ] as const)('is found on a crowded map of the type %s with %s by comparing each token a few times', (gridType, left, expected) => {
    const crowd = Array.from({ length: 100 }, (_, i) => at((i % 10) * 10, Math.floor(i / 10) * 10, 10)).filter((_, i) => left === 'none' || i !== 77);
    const [original, ...others] = crowd;
    expect(besidePosition(mapCells({ width: 100, height: 100, gridType }), original.position, original.size, others)).toEqual(expected);
    // The steps across, and up, that a token ten squares wide can keep one as wide from.
    expect(work.rounded).toBeGreaterThanOrEqual(crowd.length * 2);
    expect(work.rounded).toBeLessThanOrEqual(crowd.length * 2 * 25);
  });

  it.each(TYPES)('passes over tokens stored far off a map of the type %s', (gridType) => {
    const cells = mapCells({ width: 10, height: 10, gridType });
    const original = at(4, 4, 1);
    const near = [at(5, 5, 1), at(5, 4, 1)];
    const alone = besidePosition(cells, original.position, original.size, near);
    const far = [at(1e300, 4, 1), at(-1e300, 4, 1), at(1e16, 4, 1), at(4, -1e16, 1)];
    expect(besidePosition(cells, original.position, original.size, [...near, ...far])).toEqual(alone);
  });
});

/**
 * With no grid the places asked between the map's edges are whole squares from
 * the first one, so they are other places from the original than from the place
 * beside it, which the map's edge may have moved. The server only has the place
 * it is sent to go by.
 */
describe('a copy on a map with no grid where none of the places asked from its original is clear', () => {
  const cells = mapCells({ width: 5, height: 5, gridType: 'none' });
  const from = { x: 1.665, y: 3.74 };
  const size = { width: 3, height: 1 };
  // As high as the map, either side of three squares.
  const walls = [0, 4].map((x) => ({ position: { x, y: 0 }, size: { width: 1, height: 5 } }));

  it('goes to the nearest clear one whole squares from the place beside it', () => {
    expect(besidePosition(cells, from, size, [])).toEqual({ x: 1.665, y: 2.74 });
    expect(besidePosition(cells, from, size, walls)).toEqual({ x: 1, y: 2.74 });
  });

  it('goes beside it with none there either', () => {
    expect(besidePosition(cells, from, size, [...walls, at(2, 0, 1), at(2, 1, 1), at(2, 2, 1)])).toEqual({ x: 2, y: 3.74 });
  });
});

// Such a token has its bottom left corner on the map's, whichever way it hangs over, and may still go along the other side.
describe('copies of one token larger than its map along one side', () => {
  it.each([
    ['square', { width: 9, height: 2 }, 3, [[3, 0], [6, 0], [1, 0]]],
    ['none', { width: 9, height: 2 }, 3, [[3, 0], [6, 0], [3, 0]]],
    ['hex-rows', { width: 9, height: 2 }, 3, [[3, 0], [6, 0], [3, 0]]],
    ['hex-rows', { width: 11, height: 3 }, 4, [[4, 0], [4, 0]]],
    ['hex-columns', { width: 3, height: 9 }, 4, [[0, 3.5], [0, 0]]],
    ['hex-columns', { width: 2, height: 7 }, 3, [[0, 3.5], [0, 0.5]]],
    ['hex-columns', { width: 9, height: 2 }, 3, [[3.407, 0]]],
  ] as const)('go to places of their own while there are any (%s, %j, size %i)', (gridType, map, side, places) => {
    const cells = mapCells({ ...map, gridType });
    const placed: Placed[] = [];
    for (const [x, y] of places) {
      const to = besidePosition(cells, { x: 0, y: 0 }, { width: side, height: side }, placed);
      expect(to).toEqual({ x, y });
      placed.push(at(to.x, to.y, side));
    }
  });
});

describe('the place beside an original wider than its map of hexes', () => {
  it.each([
    ['hex-columns', { width: 13, height: 1 }, 2, { x: 7.949, y: 0 }, { x: 6.217, y: 0 }],
    ['hex-rows', { width: 1, height: 13 }, 5, { x: 0, y: 6.459 }, { x: 0, y: 2.128 }],
  ] as const)('is clear of it (%s)', (gridType, map, side, from, expected) => {
    expect(besidePosition(mapCells({ ...map, gridType }), from, { width: side, height: side })).toEqual(expected);
  });
});
