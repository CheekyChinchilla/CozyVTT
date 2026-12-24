/**
 * How a map is laid out, the rounding of a position on a map with no grid,
 * and a map's scale (rules/mapGrid.ts), which both projects read.
 */

import { readFileSync } from 'fs';
import path from 'path';
import { DISTANCE_UNITS, GRID_TYPES, mapScale, roundPosition } from '../mapGrid';

describe('the values a map stores', () => {
  it('are the grid types and the units a script and an archive name', () => {
    expect(GRID_TYPES).toEqual(['square', 'none']);
    expect(DISTANCE_UNITS).toEqual(['ft', 'm', 'mi', 'km']);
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

  it('is the decimal scale where one is set, whatever the whole number beside it', () => {
    expect(mapScale({ feetPerSquare: 2, distancePerCell: 1.5, distanceUnit: 'm' })).toEqual({ perCell: 1.5, unit: 'm' });
  });
});

describe('the two copies of rules/mapGrid.ts', () => {
  it('are identical', () => {
    const root = path.resolve(__dirname, '../../../../..');
    const copy = (project: string) => readFileSync(path.join(root, project, 'src/utils/rules/mapGrid.ts'), 'utf8');
    expect(copy('frontend')).toBe(copy('backend'));
  });
});
