/**
 * Where a token, or the pointer, is in words. On a map with no grid: how far
 * its middle is from the map's left and top edges, to the nearest whole foot
 * of the map's scale. On a map of hexes: the row, or the column, and the hex.
 */
import { describe, it, expect } from 'vitest';
import type { CampaignMap } from '@/types';
import { announcedStanding, standingAt, tokenStanding } from '../standing';

type Map = Parameters<typeof standingAt>[0];
const map = (width: number, height: number, feetPerSquare: number, extra: Partial<CampaignMap> = {}): Map =>
  ({ width, height, gridType: 'none', feetPerSquare, distancePerCell: null, distanceUnit: 'ft', ...extra });
const token = (x: number, y: number, side = 1) => ({ position: { x, y }, size: { width: side, height: side } });

describe('where a token stands on a map with no grid', () => {
  it('is read from its centre, across from the left and down from the top', () => {
    expect(tokenStanding(map(30, 20, 5), token(3.5, 4.25))).toBe('20 ft across, 76 ft down');
    expect(tokenStanding(map(40, 30, 10), token(12.36, 7.8, 2))).toBe('134 ft across, 212 ft down');
  });

  it('is said in full for a screen reader', () => {
    expect(announcedStanding(map(30, 20, 5), token(3.5, 4.25))).toBe('20 ft from the left edge, 76 ft from the top edge');
    expect(announcedStanding(map(40, 30, 10), token(12.36, 7.8, 2))).toBe('134 ft from the left edge, 212 ft from the top edge');
  });

  it('is to the nearest foot, a half going up however the numbers are held', () => {
    // 1.1 squares of 5 ft, and 14.7: 5.5 ft across and 73.5 ft down.
    expect(standingAt(map(30, 20, 5), { x: 1.1, y: 5.3 })).toBe('6 ft across, 74 ft down');
  });

  it("is in the map's own unit and scale", () => {
    expect(standingAt(map(30, 20, 2, { distancePerCell: 1.5, distanceUnit: 'm' }), { x: 4, y: 10 })).toBe('6 m across, 15 m down');
    const metres = (width: number, height: number, distancePerCell: number) => map(width, height, 2, { distancePerCell, distanceUnit: 'm' });
    expect(tokenStanding(metres(30, 20, 1.5), token(3.5, 4.25))).toBe('6 m across, 22.9 m down');
    expect(announcedStanding(metres(40, 30, 2), token(12.36, 7.8, 2))).toBe('26.7 m from the left edge, 42.4 m from the top edge');
  });

  // Such a token was named by what was stored: "square undefined, undefined".
  it.each(['square', 'none', 'hex-rows', 'hex-columns'] as const)('says so of a token whose stored position cannot be read, on a map of any kind (%s)', (gridType) => {
    for (const position of [{ x: Number.NaN, y: 3 }, { x: '3', y: '1' }, {}, null]) {
      const lost = { position, size: { width: 1, height: 1 } };
      expect(tokenStanding(map(30, 20, 5, { gridType }), lost)).toBe('No place on the map');
      expect(announcedStanding(map(30, 20, 5, { gridType }), lost)).toBe('no place on the map');
    }
  });

  // The square's own numbers are what a map of squares shows.
  it('is no words on a map of squares', () => {
    const squares = map(30, 20, 5, { gridType: 'square' });
    expect(tokenStanding(squares, token(3, 4))).toBeNull();
    expect(announcedStanding(squares, token(3, 4))).toBeNull();
    expect(standingAt(squares, { x: 3.5, y: 4 })).toBeNull();
  });
});

describe('where a token stands on a map of hexes', () => {
  const rows = map(20, 20, 5, { gridType: 'hex-rows' });
  const columns = map(20, 20, 5, { gridType: 'hex-columns' });

  it('is the row and the hex, or on one in columns the column and the hex, from 1 at the top left', () => {
    expect(tokenStanding(rows, token(0, 18.923))).toBe('Row 1, hex 1');
    expect(tokenStanding(rows, token(3, 15.459))).toBe('Row 5, hex 4');
    expect(tokenStanding(rows, token(18.5, 18.057))).toBe('Row 2, hex 19');
    expect(tokenStanding(columns, token(0.077, 19))).toBe('Column 1, hex 1');
    expect(tokenStanding(columns, token(3.541, 16))).toBe('Column 5, hex 4');
  });

  it('is said the same way for a screen reader, after the name', () => {
    expect(announcedStanding(rows, token(3, 15.459))).toBe('row 5, hex 4');
    expect(announcedStanding(columns, token(3.541, 16))).toBe('column 5, hex 4');
  });

  it('is the lowest of its three for one two hexes wide, and the middle one for one of three', () => {
    // Centred on the point under row 5's hex 4, which it covers with the two under it, and on the point above it.
    expect(tokenStanding(rows, token(2.5, 14.381, 2))).toBe('Row 6, hex 4');
    expect(tokenStanding(rows, token(2.5, 15.536, 2))).toBe('Row 5, hex 4');
    expect(tokenStanding(rows, token(2, 14.459, 3))).toBe('Row 5, hex 4');
  });

  it('is the hex it would go to for one that stands between them', () => {
    expect(tokenStanding(rows, token(3.2, 15.3))).toBe('Row 5, hex 4');
  });

  it('has a 0 in it for a point on the half hex before a row, or above the first', () => {
    expect(standingAt(rows, { x: 3.4, y: 15.9 })).toBe('Row 5, hex 4');
    expect(standingAt(rows, { x: 0.2, y: 18.557 })).toBe('Row 2, hex 0');
    expect(standingAt(rows, { x: 1, y: 19.95 })).toBe('Row 0, hex 1');
    expect(standingAt(columns, { x: 1.443, y: 19.8 })).toBe('Column 2, hex 0');
  });
});
