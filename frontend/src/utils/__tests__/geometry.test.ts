/**
 * Unit tests for pure map-canvas geometry helpers
 * (extracted from MapCanvas.tsx).
 */

import { describe, it, expect } from 'vitest';
import { feetBesideDistance } from '@/utils/rules/mapGrid';
import {
  calcGridDistance,
  gridMeasure,
  type MeasuredMap,
  gridDistanceLabel,
  douglasPeucker,
  snapPointsToEdges,
  diagonalStepCosts,
  type Point,
  type EdgeSnapRegion,
} from '../geometry';

describe('calcGridDistance', () => {
  it('flat rule: diagonals cost the same as straight moves (Chebyshev)', () => {
    expect(calcGridDistance(3, 0, 5, 'flat')).toBe(15);
    expect(calcGridDistance(3, 3, 5, 'flat')).toBe(15);
    expect(calcGridDistance(3, 5, 5, 'flat')).toBe(25);
  });

  it('alternating rule: every second diagonal costs double (Fantasy d20 5/10)', () => {
    // 1 diagonal = 5ft, 2 diagonals = 15ft, 3 = 20ft, 4 = 30ft
    expect(calcGridDistance(1, 1, 5, 'alternating')).toBe(5);
    expect(calcGridDistance(2, 2, 5, 'alternating')).toBe(15);
    expect(calcGridDistance(3, 3, 5, 'alternating')).toBe(20);
    expect(calcGridDistance(4, 4, 5, 'alternating')).toBe(30);
  });

  it('alternating rule: mixes diagonal and straight components', () => {
    // 2 diagonals (15) + 2 straight (10) = 25
    expect(calcGridDistance(4, 2, 5, 'alternating')).toBe(25);
  });

  it('respects feetPerSquare', () => {
    expect(calcGridDistance(2, 0, 10, 'flat')).toBe(20);
  });

  // Diagonals cost one square, then two, of whatever size the map's are; they
  // were priced at 5 ft whatever the square.
  it('alternating rule: prices diagonals by the square size too', () => {
    expect(calcGridDistance(2, 2, 10, 'alternating')).toBe(30);
    expect(calcGridDistance(4, 2, 10, 'alternating')).toBe(50);
    expect(calcGridDistance(1, 1, 1.5, 'alternating')).toBe(1.5);
  });
});

// The ruler's and a carried token's distance (map/tokenHold.ts carriedDistance).
describe('gridMeasure', () => {
  const map = (feetPerSquare: number, diagonalRule: MeasuredMap['diagonalRule'], extra: Partial<MeasuredMap> = {}): MeasuredMap =>
    ({ gridType: 'square', feetPerSquare, distancePerCell: null, distanceUnit: 'ft', diagonalRule, ...extra });
  const metres = (distancePerCell: number, diagonalRule: MeasuredMap['diagonalRule']) => map(feetBesideDistance(distancePerCell), diagonalRule, { distancePerCell, distanceUnit: 'm' });
  const said = (across: number, up: number, on: MeasuredMap) => gridDistanceLabel(gridMeasure({ x: 1, y: 1 }, { x: 1 + across, y: 1 + up }, on));

  it('counts the larger of the two steps as the squares, and prices them by the diagonal rule', () => {
    expect(gridMeasure({ x: 0, y: 0 }, { x: 3, y: 2 }, map(5, 'flat'))).toEqual({ squares: 3, distance: 15, unit: 'ft' });
    expect(gridMeasure({ x: 4, y: 4 }, { x: 2, y: 2 }, map(5, 'alternating'))).toEqual({ squares: 2, distance: 15, unit: 'ft' });
    expect(gridMeasure({ x: 6, y: 1 }, { x: 2, y: 3 }, map(10, 'alternating'))).toEqual({ squares: 4, distance: 50, unit: 'ft' });
  });

  it('is nothing from a square to itself', () => {
    expect(gridMeasure({ x: 1, y: 1 }, { x: 1, y: 1 }, map(5, 'flat'))).toEqual({ squares: 0, distance: 0, unit: 'ft' });
  });

  it("is in the map's unit, by its decimal scale where it has one", () => {
    expect([said(3, 3, metres(1.5, 'flat')), said(3, 3, metres(1.5, 'alternating'))]).toEqual(['4.5 m  (3 sq)', '6 m  (3 sq)']);
    expect([said(7, 2, metres(1.5, 'flat')), said(7, 2, metres(1.5, 'alternating'))]).toEqual(['10.5 m  (7 sq)', '12 m  (7 sq)']);
    expect(said(3, 0, map(3, 'flat', { distancePerCell: 2.5 }))).toBe('7.5 ft  (3 sq)');
  });

  // An older version changes the whole number and leaves the decimal one.
  it('is by the whole number where that was changed after the decimal scale', () => {
    expect(said(3, 0, map(10, 'flat', { distancePerCell: 5 }))).toBe('30 ft  (3 sq)');
    expect(said(3, 0, map(2, 'flat', { distancePerCell: 1.5 }))).toBe('4.5 ft  (3 sq)');
    expect(said(3, 0, map(3, 'flat', { distancePerCell: 1.5 }))).toBe('9 ft  (3 sq)');
  });

  it('shows as many decimal places as the scale has, and no more', () => {
    expect(said(3, 0, map(1, 'flat', { distancePerCell: 0.25, distanceUnit: 'km' }))).toBe('0.75 km  (3 sq)');
    expect(said(3, 0, map(1, 'flat', { distancePerCell: 0.1, distanceUnit: 'km' }))).toBe('0.3 km  (3 sq)');
    expect(said(3, 0, metres(1.1, 'flat'))).toBe('3.3 m  (3 sq)');
  });
});

// Where nothing is counted in squares, a distance is the straight line.
describe('gridMeasure on a map with no grid', () => {
  const none = (distancePerCell: number, distanceUnit: MeasuredMap['distanceUnit']): MeasuredMap =>
    ({ gridType: 'none', feetPerSquare: feetBesideDistance(distancePerCell), distancePerCell, distanceUnit, diagonalRule: 'alternating' });

  it.each([
    [3.2, 1.2, 5, 'ft', '17 ft'],
    [3.2, 1.2, 1.5, 'm', '5.1 m'],
    [4, 3, 5, 'ft', '25 ft'],
    [4, 3, 1.5, 'm', '7.5 m'],
    [3, 0, 6, 'mi', '18 mi'],
    [0, 0, 5, 'ft', '0 ft'],
  ] as const)('%d across and %d up at %d %s reads "%s", with no count and no diagonal rule', (across, up, perCell, unit, words) => {
    const measured = gridMeasure({ x: 7.31, y: 2.6 }, { x: 7.31 - across, y: 2.6 + up }, none(perCell, unit));
    expect(measured.squares).toBeNull();
    expect(gridDistanceLabel(measured)).toBe(words);
  });

  it('is nothing where it would read 0', () => {
    expect(gridMeasure({ x: 1, y: 1 }, { x: 1.09, y: 1 }, none(5, 'ft')).distance).toBe(0);
  });
});

describe('gridDistanceLabel', () => {
  it('writes the distance, then the squares in brackets', () => {
    expect(gridDistanceLabel({ squares: 3, distance: 15, unit: 'ft' })).toBe('15 ft  (3 sq)');
    expect(gridDistanceLabel({ squares: 1, distance: 1.5, unit: 'm' })).toBe('1.5 m  (1 sq)');
  });
});

describe('douglasPeucker', () => {
  it('returns inputs of length <= 2 unchanged', () => {
    const pts: Point[] = [{ x: 0, y: 0 }, { x: 10, y: 10 }];
    expect(douglasPeucker(pts, 1)).toEqual(pts);
    expect(douglasPeucker([{ x: 3, y: 4 }], 1)).toEqual([{ x: 3, y: 4 }]);
  });

  it('collapses collinear points to the two endpoints', () => {
    const pts: Point[] = [
      { x: 0, y: 0 },
      { x: 25, y: 0 },
      { x: 50, y: 0 },
      { x: 75, y: 0 },
      { x: 100, y: 0 },
    ];
    expect(douglasPeucker(pts, 0.5)).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  });

  it('keeps a corner that deviates beyond epsilon', () => {
    const pts: Point[] = [
      { x: 0, y: 0 },
      { x: 50, y: 40 }, // strong corner
      { x: 100, y: 0 },
    ];
    expect(douglasPeucker(pts, 5)).toEqual(pts);
  });

  it('drops small jitter within epsilon but keeps the real corner', () => {
    // L-shape: horizontal run with 1px jitter, then a sharp 90° turn.
    const pts: Point[] = [
      { x: 0, y: 0 },
      { x: 25, y: 1 },  // jitter (within epsilon of the horizontal run)
      { x: 50, y: 0 },  // real corner (far from the diagonal chord)
      { x: 50, y: 50 },
    ];
    expect(douglasPeucker(pts, 3)).toEqual([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 50 },
    ]);
  });

  it('handles a closed loop (identical first/last point) without dividing by zero', () => {
    const pts: Point[] = [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 50 },
      { x: 0, y: 0 },
    ];
    const result = douglasPeucker(pts, 1);
    // Farthest-point split on the zero-length chord must retain the loop's extremes
    expect(result.length).toBeGreaterThanOrEqual(3);
    expect(result).toContainEqual({ x: 50, y: 0 });
    expect(result).toContainEqual({ x: 50, y: 50 });
  });
});

describe('snapPointsToEdges', () => {
  const region: EdgeSnapRegion = { minX: 1, minY: 1, maxX: 98, maxY: 98 };

  it('returns inputs of length < 2 unchanged', () => {
    const gray = () => 128;
    expect(snapPointsToEdges([{ x: 5, y: 5 }], gray, region, 4)).toEqual([{ x: 5, y: 5 }]);
  });

  it('does not move points on a uniform image (no gradient above threshold)', () => {
    const gray = () => 128; // perfectly flat luminance
    const pts: Point[] = [{ x: 20, y: 20 }, { x: 40, y: 40 }];
    expect(snapPointsToEdges(pts, gray, region, 5)).toEqual(pts);
  });

  it('snaps points onto a strong vertical luminance edge', () => {
    // Dark (0) for x < 30, bright (255) for x >= 30 → strongest horizontal
    // gradient at the boundary column.
    const gray = (x: number) => (x < 30 ? 0 : 255);
    const pts: Point[] = [
      { x: 27, y: 20 }, // 3px left of the edge
      { x: 33, y: 60 }, // 3px right of the edge
    ];
    const result = snapPointsToEdges(pts, gray, region, 5);
    // Both points should land on/adjacent to the boundary (x ≈ 29-30)
    for (const pt of result) {
      expect(Math.abs(pt.x - 30)).toBeLessThanOrEqual(1);
    }
    // y should stay near the original rows (edge is vertical)
    expect(Math.abs(result[0]!.y - 20)).toBeLessThanOrEqual(1);
    expect(Math.abs(result[1]!.y - 60)).toBeLessThanOrEqual(1);
  });

  it('leaves points alone when the edge is outside the search radius', () => {
    const gray = (x: number) => (x < 30 ? 0 : 255);
    const pts: Point[] = [{ x: 50, y: 50 }, { x: 60, y: 60 }]; // 20+px from the edge
    expect(snapPointsToEdges(pts, gray, region, 4)).toEqual(pts);
  });
});

// Listed beside the alternating rule in Create Map and Edit Map.
describe('diagonalStepCosts', () => {
  it('costs every second diagonal two squares under the alternating rule, at the map scale', () => {
    expect(diagonalStepCosts(5, 'alternating')).toEqual([5, 10, 5, 10]);
    expect(diagonalStepCosts(10, 'alternating')).toEqual([10, 20, 10, 20]);
    expect(diagonalStepCosts(3, 'alternating', 6)).toEqual([3, 6, 3, 6, 3, 6]);
    expect(diagonalStepCosts(1.5, 'alternating')).toEqual([1.5, 3, 1.5, 3]);
    expect(diagonalStepCosts(1.1, 'alternating')).toEqual([1.1, 2.2, 1.1, 2.2]);
  });

  it('costs each diagonal one square under the flat rule', () => {
    expect(diagonalStepCosts(5, 'flat')).toEqual([5, 5, 5, 5]);
  });
});
