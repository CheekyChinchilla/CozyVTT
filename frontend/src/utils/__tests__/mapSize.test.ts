import { describe, it, expect } from 'vitest';
import { gridSizeNearest, squaresAlong, squareSizeAcross, squaresToHold, toFirstLine } from '../mapSize';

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
    expect(squaresToHold(pixels, cellSize, offset)).toBe(squares);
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
    expect(toFirstLine(offset, cellSize)).toBe(first);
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
