/**
 * The plain geometry behind picking and moving walls, in map pixels from the
 * top left.
 */

import { describe, it, expect } from 'vitest';
import type { WallSegment } from '@/types/walls';
import { distToSegment, gridSquaresToPx, translateWallSegments } from '../mapGeometry';

const wall = (x1: number, y1: number, x2: number, y2: number): WallSegment => ({ id: 'w1', x1, y1, x2, y2, type: 'wall' });

describe('a length in squares', () => {
  it.each([
    [1, 50, 50], [3, 70, 210], [0, 50, 0], [0.5, 57, 28.5], [-2, 50, -100],
  ])('of %d on squares of %d pixels is %d pixels', (squares, gridSize, px) => {
    expect(gridSquaresToPx(squares, gridSize)).toBe(px);
  });
});

describe('the distance from a point to a wall', () => {
  const along = wall(100, 100, 200, 100);

  it.each([
    ['on it', 150, 100, 0],
    ['beside its middle', 150, 130, 30],
    ['past its first end', 70, 60, 50],
    ['past its second end', 230, 140, 50],
    ['in line with it, past its end', 260, 100, 60],
  ])('for a point %s', (_where, x, y, distance) => {
    expect(distToSegment(x, y, along)).toBe(distance);
  });

  it('is square to a wall at an angle', () => {
    expect(distToSegment(0, 100, wall(0, 0, 100, 100))).toBeCloseTo(Math.SQRT1_2 * 100);
  });

  it('is the distance to the point for a wall of no length', () => {
    expect(distToSegment(103, 104, wall(100, 100, 100, 100))).toBe(5);
  });
});

describe('walls moved together', () => {
  it('move at both ends, as new walls, and keep everything else', () => {
    const door: WallSegment = { ...wall(0, 0, 50, 0), id: 'd1', type: 'door-closed' };
    const before = [wall(100, 100, 200, 100), door];
    const kept = before.map((s) => ({ ...s }));

    expect(translateWallSegments(before, 10, -5)).toEqual([
      wall(110, 95, 210, 95),
      { ...door, x1: 10, y1: -5, x2: 60, y2: -5 },
    ]);
    expect(before).toEqual(kept);
  });

  it('are none for none', () => {
    expect(translateWallSegments([], 10, 10)).toEqual([]);
  });
});
