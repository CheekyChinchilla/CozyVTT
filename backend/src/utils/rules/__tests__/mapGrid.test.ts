/**
 * How a map is laid out, the rounding of a position on a map with no grid,
 * and a map's scale (rules/mapGrid.ts), which both projects read.
 */

import { readFileSync } from 'fs';
import path from 'path';
import { DISTANCE_UNITS, distanceUnitOf, feetBesideDistance, GRID_REPEAT, GRID_TYPES, gridTypeOf, HEX_GRID_TYPES, mapScale, roundPosition, scaleInStep } from '../mapGrid';

describe('the values a map stores', () => {
  it('are the grid types and the units a script and an archive name', () => {
    expect(GRID_TYPES).toEqual(['square', 'none', 'hex-rows', 'hex-columns']);
    expect(HEX_GRID_TYPES).toEqual(['hex-rows', 'hex-columns']);
    expect(DISTANCE_UNITS).toEqual(['ft', 'm', 'mi', 'km']);
  });

  it('are read as they are, and one this version does not know as squares in feet', () => {
    expect(GRID_TYPES.map(gridTypeOf)).toEqual(['square', 'none', 'hex-rows', 'hex-columns']);
    expect(DISTANCE_UNITS.map(distanceUnitOf)).toEqual(['ft', 'm', 'mi', 'km']);
    for (const stored of ['hex', '', 'toString', null, undefined]) {
      expect(gridTypeOf(stored)).toBe('square');
      expect(distanceUnitOf(stored)).toBe('ft');
    }
    expect(mapScale({ feetPerSquare: 5, distancePerCell: null, distanceUnit: 'yd' })).toEqual({ perCell: 5, unit: 'ft' });
  });
});

describe('how far a grid goes before it repeats', () => {
  it('is a cell each way, and on hexes two lines of them from line to line', () => {
    expect([GRID_REPEAT.square, GRID_REPEAT.none]).toEqual([{ x: 1, y: 1 }, { x: 1, y: 1 }]);
    expect(GRID_REPEAT['hex-rows']).toEqual({ x: 1, y: Math.sqrt(3) });
    expect(GRID_REPEAT['hex-columns']).toEqual({ x: Math.sqrt(3), y: 1 });
  });
});

describe('roundPosition', () => {
  it.each([
    [3, 3], [3.5, 3.5], [4.25, 4.25], [3.12345, 3.123], [3.1235, 3.124], [0.0004, 0], [19.9996, 20], [0, 0],
  ])('keeps %p to a thousandth of a cell, as %p', (sent, kept) => {
    expect(roundPosition(sent)).toBe(kept);
  });

  // The page rounds before it sends and the server before it stores, so a
  // value rounded twice has to be the value rounded once.
  it('leaves every position it has rounded as it is, over the largest map', () => {
    const moved: number[] = [];
    for (let thousandths = 0; thousandths <= 500_000; thousandths++) {
      const kept = roundPosition(thousandths / 1000);
      if (kept !== thousandths / 1000 || roundPosition(kept) !== kept) moved.push(thousandths);
    }
    expect(moved).toEqual([]);
  });
});

describe('mapScale', () => {
  it('is the whole number and its unit on a map with no decimal scale', () => {
    expect(mapScale({ feetPerSquare: 5, distancePerCell: null, distanceUnit: 'ft' })).toEqual({ perCell: 5, unit: 'ft' });
    expect(mapScale({ feetPerSquare: 6, distancePerCell: null, distanceUnit: 'mi' })).toEqual({ perCell: 6, unit: 'mi' });
  });

  it('is the decimal scale where one is set, with the whole number a save writes beside it', () => {
    expect(mapScale({ feetPerSquare: 2, distancePerCell: 1.5, distanceUnit: 'm' })).toEqual({ perCell: 1.5, unit: 'm' });
    expect(mapScale({ feetPerSquare: 100, distancePerCell: 250, distanceUnit: 'm' })).toEqual({ perCell: 250, unit: 'm' });
    expect(mapScale({ feetPerSquare: 1, distancePerCell: 0.1, distanceUnit: 'km' })).toEqual({ perCell: 0.1, unit: 'km' });
  });

  // A server taken back to 1.9.0 saves the whole number and leaves the other.
  it.each([
    [5, 10], [1.5, 3], [1.5, 1], [250, 99], [0.4, 2],
  ])('is the whole number where a decimal scale of %p has %p beside it, which no save here writes', (distancePerCell, feetPerSquare) => {
    expect(mapScale({ feetPerSquare, distancePerCell, distanceUnit: 'm' })).toEqual({ perCell: feetPerSquare, unit: 'm' });
  });

  it('is the whole number where the decimal scale is no number', () => {
    expect(mapScale({ feetPerSquare: 5, distancePerCell: NaN, distanceUnit: 'ft' })).toEqual({ perCell: 5, unit: 'ft' });
  });
});

describe('feetBesideDistance', () => {
  it.each([
    [1.5, 2], [2.49, 2], [0.1, 1], [5, 5], [100.4, 100], [1000, 100],
  ])('writes %p as %p, the nearest whole number from 1 to 100', (distancePerCell, feetPerSquare) => {
    expect(feetBesideDistance(distancePerCell)).toBe(feetPerSquare);
  });
});

describe('scaleInStep', () => {
  it('gives a map whose two scale fields agree back as it is', () => {
    for (const map of [{ id: 'a', feetPerSquare: 2, distancePerCell: 1.5 }, { id: 'b', feetPerSquare: 7, distancePerCell: null }]) {
      expect(scaleInStep(map)).toBe(map);
    }
  });

  it('drops a decimal scale the whole number was changed after, and nothing else of the map', () => {
    const map = { id: 'a', feetPerSquare: 10, distancePerCell: 5 };
    expect(scaleInStep(map)).toEqual({ id: 'a', feetPerSquare: 10, distancePerCell: null });
    expect(map.distancePerCell).toBe(5);
  });
});

describe('the two copies of rules/mapGrid.ts', () => {
  it('are identical', () => {
    const root = path.resolve(__dirname, '../../../../..');
    const copy = (project: string) => readFileSync(path.join(root, project, 'src/utils/rules/mapGrid.ts'), 'utf8');
    expect(copy('frontend')).toBe(copy('backend'));
  });
});
