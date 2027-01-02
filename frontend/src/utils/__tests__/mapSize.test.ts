import { describe, it, expect } from 'vitest';
import { GRID_REPEAT } from '../rules/mapGrid';
import { gridSizeNearest, squaresAlong, squareSizeAcross, squaresToHold, toFirstLine } from '../mapSize';

/** How far hexes go from line to line before they repeat, in cells. */
const TWO_LINES = GRID_REPEAT['hex-rows'].y;

describe('the squares a picture needs', () => {
  it.each([
    [1408, 70.4, 0, 20],
    [704, 70.4, 0, 10],
    // The strip before the first whole square, and what is left at the far end.
    [1464, 70.4, 26, 22],
    [3874, 112, 26, 36],
    [2700, 112, 0, 25],
    // Less than one of the picture's pixels over makes no square; one whole pixel does.
    [845, 70.4, 0, 12],
    [846, 70.4, 0, 13],
    // 306 / 10.2 is held as a hair over 30.
    [306, 10.2, 0, 30],
    [1, 2000, 0, 1],
    // A picture that ends before its first whole square is one square.
    [20, 100, 60, 1],
    [16384, 4, 3.99, 4096],
  ])('%d pixels with squares of %d from %d are %d', (pixels, cellSize, offset, squares) => {
    expect(squaresToHold(pixels, cellSize, offset, 1)).toBe(squares);
  });

  // The strip before the first whole hex is what is left of the 1.732 cells they repeat by.
  it.each([
    [869, 70, 0, 13],
    // 1.732 and 1010 / 64 is 17.51.
    [1100, 64, 90, 18],
    // 1.732 and 1074 / 64 is 18.51, where squares would be 1 and 16.78.
    [1100, 64, 26, 19],
    [1100, 64, 110.85, 18],
    [1100, 64, 0.01, 19],
    // Less than one of the picture's pixels over 17, and a whole one.
    [1067, 64, 90, 17],
    [1069, 64, 90, 18],
    [20, 100, 160, 1],
  ])('%d pixels with hexes of %d from %d, from line to line, are %d', (pixels, cellSize, offset, squares) => {
    expect(squaresToHold(pixels, cellSize, offset, TWO_LINES)).toBe(squares);
  });

  it('of hexes hold all of it but less than a pixel, with none to spare', () => {
    for (const pixels of [869, 1100, 1463, 4000.5]) {
      for (const cellSize of [4, 33.33, 64, 70.4]) {
        for (let share = 0; share < 1; share += 0.07) {
          const offset = share * cellSize * TWO_LINES;
          const needed = (offset > 0 ? TWO_LINES : 0) + (pixels - offset) / cellSize;
          const squares = squaresToHold(pixels, cellSize, offset, TWO_LINES);
          expect(squares).toBeGreaterThanOrEqual(needed - 1 / cellSize - 1e-9);
          expect(squares).toBeLessThan(needed - 1 / cellSize + 1 + 1e-9);
        }
      }
    }
  });
});

describe('the first printed line', () => {
  it.each([
    [26, 70.4, 26],
    [96.4, 70.4, 26],
    [730, 70.4, 26],
    [70.4, 70.4, 0],
    [704, 70.4, 0],
    [0, 70.4, 0],
    [0.3, 0.1, 0],
    [70.39, 70.4, 70.39],
    [26.125, 70.4, 26.125],
  ])('for one %d in, with squares of %d, is %d in', (offset, cellSize, first) => {
    expect(toFirstLine(offset, cellSize, 1)).toBe(first);
  });

  it.each([
    [90, 64, 90],
    [110.85, 64, 110.85],
    [110.86, 64, 0.01],
    [200.85, 64, 90],
    [1000.85, 64, 3.19],
    // They repeat after 31.1769, and 31.1755 is 31.18 to two decimals, which is past it.
    [187.06, 18, 0],
  ])('of hexes, from line to line, for one %d in, with hexes of %d, is %d in', (offset, cellSize, first) => {
    expect(toFirstLine(offset, cellSize, TWO_LINES)).toBe(first);
  });

  it('is always one a map can be saved with, and as far from any other as the hexes repeat', () => {
    for (const cellSize of [4, 17.32, 64, 70.4, 1999.99]) {
      const end = cellSize * TWO_LINES;
      for (let offset = 0; offset < 9000; offset += 13.37) {
        const first = toFirstLine(offset, cellSize, TWO_LINES);
        expect(first).toBeGreaterThanOrEqual(0);
        expect(first).toBeLessThan(end);
        const off = (offset - first) / end;
        expect(Math.abs(off - Math.round(off)) * end).toBeLessThan(0.0051);
      }
    }
  });
});

it('says how long the picture is in its own squares, to two decimals', () => {
  expect([squaresAlong(1464, 70.4), squaresAlong(845, 70.4), squaresAlong(500, 6)]).toEqual([20.8, 12, 83.33]);
});

it('gives the square size a stretched picture has already, inside what a map takes', () => {
  expect([squareSizeAcross(1464, 22), squareSizeAcross(100, 500), squareSizeAcross(16384, 1)]).toEqual([66.55, 4, 2000]);
});

it('gives the nearest Grid Size a map takes', () => {
  expect([gridSizeNearest(70.4), gridSizeNearest(69.5), gridSizeNearest(4), gridSizeNearest(600)]).toEqual([70, 70, 10, 500]);
});
