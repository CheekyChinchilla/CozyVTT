/**
 * Where a token, or the pointer, is on a map with no grid: how far its
 * middle is from the map's left and top edges, to the nearest whole foot of
 * the map's scale.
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
  it.each(['square', 'none'] as const)('says so of a token whose stored position cannot be read, on a map of any kind (%s)', (gridType) => {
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
