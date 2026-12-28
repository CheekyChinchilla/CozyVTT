/**
 * Whether a token is clear of the others on a map of squares or one with no
 * grid, and the nearest place where it is (rules/clearPlaces.ts): the file is
 * the same in both projects. The page's tests ask it about crowded maps by
 * comparing every place (components/campaign/map/__tests__/besidePosition.test.ts),
 * and tokenKeepClear.e2e.test.ts about a copy as the server adds it.
 */

import { readFileSync } from 'fs';
import path from 'path';
import { boxesOverlap, isClearPlace, nearestClearPlace } from '../clearPlaces';

const token = (x: number, y: number, side = 1) => ({ position: { x, y }, size: { width: side, height: side } });
const ONE = { width: 1, height: 1 };

it('rules/clearPlaces.ts is identical in both projects', () => {
  const root = path.resolve(__dirname, '../../../../..');
  const copy = (project: string) => readFileSync(path.join(root, project, 'src/utils/rules/clearPlaces.ts'), 'utf8');
  expect(copy('frontend')).toBe(copy('backend'));
});

describe('two tokens in each other\'s way', () => {
  it('are two that cover a square between them, on a map of squares', () => {
    expect(boxesOverlap('square', token(4, 4, 2), token(5, 5))).toBe(true);
    expect(boxesOverlap('square', token(4, 4, 2), token(6, 5))).toBe(false);
    expect(boxesOverlap('square', token(4, 4, 2), token(5, 3))).toBe(false);
  });

  it('are two that share more than a tenth of a square across and up, where there is no grid', () => {
    expect(boxesOverlap('none', token(4, 4), token(4.9, 4.2))).toBe(false);
    expect(boxesOverlap('none', token(4, 4), token(4.899, 4.2))).toBe(true);
    expect(boxesOverlap('none', token(4, 4), token(4.2, 3.1))).toBe(false);
  });
});

describe.each(['square', 'none'] as const)('a place on a map of the type %s', (type) => {
  const map = { type, cols: 5, rows: 4 };

  it('is clear of tokens that have no place, and of none that are over it', () => {
    const nowhere = [{ position: null }, { position: { x: NaN, y: 1 } }, { position: { x: 1 } }];
    expect(isClearPlace(type, { x: 1, y: 1 }, ONE, nowhere)).toBe(true);
    expect(isClearPlace(type, { x: 1, y: 1 }, ONE, [...nowhere, token(1, 1)])).toBe(false);
    // One stored with no size covers a square.
    expect(isClearPlace(type, { x: 1, y: 1 }, ONE, [{ position: { x: 1, y: 1 } }])).toBe(false);
  });

  it('is the nearest where the token is clear, the one furthest right of several and then the highest', () => {
    expect(nearestClearPlace(map, { x: 2, y: 2 }, ONE, [])).toEqual({ x: 2, y: 2 });
    expect(nearestClearPlace(map, { x: 2, y: 2 }, ONE, [token(2, 2)])).toEqual({ x: 3, y: 2 });
    expect(nearestClearPlace(map, { x: 2, y: 2 }, ONE, [token(2, 2), token(3, 2)])).toEqual({ x: 2, y: 3 });
    expect(nearestClearPlace(map, { x: 2, y: 2 }, ONE, [token(2, 2), token(3, 2), token(2, 3), token(2, 1), token(1, 2)])).toEqual({ x: 3, y: 3 });
  });

  it('is none where every place is taken', () => {
    const full = Array.from({ length: 20 }, (_, i) => token(i % 5, Math.floor(i / 5)));
    expect(nearestClearPlace(map, { x: 2, y: 2 }, ONE, full)).toBeNull();
  });

  // It is kept to the map's corner the way it hangs over (clampTokenPosition).
  it('is along the other side for a token larger than the map along one', () => {
    const [wide, high] = [{ width: 6, height: 1 }, { width: 1, height: 9 }];
    expect(nearestClearPlace(map, { x: 0, y: 1 }, wide, [token(4, 1)])).toEqual({ x: 0, y: 2 });
    expect(nearestClearPlace(map, { x: 1, y: 0 }, high, [token(1, 3)])).toEqual({ x: 2, y: 0 });
    expect(nearestClearPlace(map, { x: 0, y: 1 }, wide, [0, 1, 2, 3].map((y) => token(y, y)))).toBeNull();
    // Larger along both, it has one place.
    expect(nearestClearPlace(map, { x: 0, y: 0 }, { width: 6, height: 5 }, [])).toEqual({ x: 0, y: 0 });
    expect(nearestClearPlace(map, { x: 0, y: 0 }, { width: 6, height: 5 }, [token(4, 3)])).toBeNull();
  });
});

it('keeps the fraction of the place it starts from where there is no grid', () => {
  expect(nearestClearPlace({ type: 'none', cols: 5, rows: 4 }, { x: 2.337, y: 1.5 }, ONE, [token(2.337, 1.5)])).toEqual({ x: 3.337, y: 1.5 });
});

/** With no grid the edges of a map are seldom whole squares from a token, so a place against one is asked about for itself. */
describe('against the edges of a map with no grid', () => {
  const map = { type: 'none', cols: 5, rows: 4 } as const;
  const start = { x: 2.337, y: 1.5 };
  const box = (x: number, y: number, width: number, height: number) => ({ position: { x, y }, size: { width, height } });

  it.each([
    ['the left', { x: 0, y: 1.5 }, [box(1, 0, 4, 4)]],
    ['the right', { x: 4, y: 1.5 }, [box(0, 0, 4, 4)]],
    ['the bottom', { x: 2.337, y: 0 }, [box(0, 1, 5, 3)]],
    ['the top', { x: 2.337, y: 3 }, [box(0, 0, 5, 3)]],
    ['a corner', { x: 4, y: 3 }, [box(0, 0, 4, 4), box(0, 0, 5, 3)]],
  ])('finds a place against %s', (_where, place, others) => {
    expect(nearestClearPlace(map, start, ONE, others)).toEqual(place);
  });

  it('is taken only where none whole squares away is as near', () => {
    expect(nearestClearPlace(map, start, ONE, [box(2.337, 1.5, 1, 1)])).toEqual({ x: 3.337, y: 1.5 });
    // The right edge is 1.663 away, and the place to the left two.
    expect(nearestClearPlace(map, start, ONE, [box(1.3, 0, 2.7, 4)])).toEqual({ x: 4, y: 1.5 });
    // The left edge is 2.337 away.
    expect(nearestClearPlace(map, start, ONE, [box(1.3, 0, 3.7, 4)])).toEqual({ x: 0.337, y: 1.5 });
  });
});
