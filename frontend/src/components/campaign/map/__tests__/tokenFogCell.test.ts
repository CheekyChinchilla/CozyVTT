/**
 * The square of the fog a token is judged by is the one its centre is in,
 * wherever it stands and whatever its size. The centre is `tokenCentre`, the
 * point the server sends a token by on a lit map, in the file both projects
 * hold; a centre on the line between two squares counts in the left one and
 * the lower one, as a two-square token's always has.
 */

import { describe, it, expect } from 'vitest';
import type { FogState } from '@/types/walls';
import { tokenCentre } from '@/utils/tokenCentre';
import { mapPxToFogCell, tokenFogCell } from '../coords';

/** 10 squares by 8. */
const MAP = { cols: 10, rows: 8 };
const CELL = 50;
const fog: FogState = { fogCols: MAP.cols, fogRows: MAP.rows, cellPx: CELL, revealed: [] };

const sized = (n: number) => ({ width: n, height: n });
/** The column, and the row counted from the top. */
const cellOf = (position: { x: number; y: number }, size: { width: number; height: number }) => {
  const index = tokenFogCell(MAP, position, size) ?? NaN;
  return [index % MAP.cols, Math.floor(index / MAP.cols)];
};

describe('the fog square of a token between squares', () => {
  it.each([
    // A centre at 4.1 across is in square 4, though the token starts in 3.
    ['a small token past the middle of a square', { x: 3.6, y: 2 }, 1, [4, 5]],
    ['a small token short of it', { x: 3.4, y: 2 }, 1, [3, 5]],
    ['one between two rows, past the middle', { x: 3, y: 2.6 }, 1, [3, 4]],
    ['one between two rows, short of it', { x: 3, y: 2.4 }, 1, [3, 5]],
    ['a token of two squares, just off whole squares', { x: 4.001, y: 3.001 }, 2, [5, 3]],
    ['a token of three squares', { x: 4.6, y: 3.2 }, 3, [6, 3]],
    ['the furthest corner of the map', { x: 9, y: 7 }, 1, [9, 0]],
  ])('is the one its centre is in: %s', (_which, position, size, cell) => {
    expect(cellOf(position, sized(size))).toEqual(cell);
  });

  it('counts a centre on a line in the left square and the lower one', () => {
    expect(cellOf({ x: 3.5, y: 2.5 }, sized(1))).toEqual([3, 5]);
    expect(cellOf({ x: 4, y: 3 }, sized(2))).toEqual([4, 4]);
  });

  it('is the square of the point the server counts as its centre, for every size and place', () => {
    for (const size of [{ width: 1, height: 1 }, { width: 2, height: 2 }, { width: 3, height: 3 }, { width: 1, height: 2 }, { width: 0.5, height: 1.5 }]) {
      for (let x = 0.013; x + Math.ceil(size.width) <= MAP.cols; x += 0.37) {
        for (let y = 0.017; y + Math.ceil(size.height) <= MAP.rows; y += 0.41) {
          const centre = tokenCentre({ position: { x, y }, size }, CELL, MAP.rows);
          expect(centre).not.toBeNull();
          if (!centre) return;
          expect(tokenFogCell(MAP, { x, y }, size), `size ${size.width} by ${size.height} at ${x}, ${y}`)
            .toBe(mapPxToFogCell(centre.x, centre.y, fog)?.index);
        }
      }
    }
  });

  // The rule for whole squares, as it was written for them alone.
  it('is what it was for every whole square and whole size', () => {
    for (const width of [1, 2, 3, 4]) for (const height of [1, 2, 3, 4]) {
      for (let x = 0; x + width <= MAP.cols; x++) for (let y = 0; y + height <= MAP.rows; y++) {
        const row = MAP.rows - 1 - Math.floor(y + (height - 1) / 2);
        expect(tokenFogCell(MAP, { x, y }, { width, height })).toBe(row * MAP.cols + Math.floor(x + (width - 1) / 2));
      }
    }
  });
});
