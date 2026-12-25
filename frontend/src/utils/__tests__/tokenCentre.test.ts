import { describe, expect, it } from 'vitest';
import { clampTokenPosition, footprintOf, ownReach, placeOf, sizeInCells, tokenCentre, type StoredPosition } from '../tokenCentre';

// What a map's stored list may hold where a size belongs: nothing has checked
// it since it was written.
const NO_SIZE: Array<[string, unknown]> = [
  ['nothing', undefined],
  ['null', null],
  ['an empty object', {}],
  ['text', 'wide'],
  ['a number', 3],
  ['a list', [2, 2]],
  ['sides of 0', { width: 0, height: 0 }],
  ['sides below 0', { width: -3, height: -3 }],
  ['sides that are text', { width: '3', height: '3' }],
  ['sides that are null', { width: null, height: null }],
  ['sides that are no finite number', { width: NaN, height: Infinity }],
];

const stored = (size: unknown) => ({ position: { x: 5, y: 5 }, size: size as { width?: unknown; height?: unknown } | null });

describe('a stored size', () => {
  it.each(NO_SIZE)('is one cell where it is %s', (_name, size) => {
    expect(sizeInCells(stored(size).size)).toEqual({ width: 1, height: 1 });
    expect(ownReach(stored(size).size)).toBe(0.5);
    expect(tokenCentre(stored(size), 100, 20)).toEqual({ x: 550, y: 1450 });
  });

  it('is read side by side, so a side that is a size is kept', () => {
    expect(sizeInCells(stored({ width: 3, height: 'tall' }).size)).toEqual({ width: 3, height: 1 });
    expect(ownReach(stored({ width: 3, height: 'tall' }).size)).toBe(1.5);
  });

  it('keeps a part of a cell, and the point the token is seen from with it', () => {
    expect(sizeInCells({ width: 0.5, height: 0.5 })).toEqual({ width: 0.5, height: 0.5 });
    expect(tokenCentre(stored({ width: 0.5, height: 0.5 }), 100, 20)).toEqual({ x: 525, y: 1475 });
    expect(tokenCentre(stored({ width: 3, height: 3 }), 100, 20)).toEqual({ x: 650, y: 1350 });
  });
});

// The same for a position: one side that is no finite number and the token is
// nowhere, never at a point made of what the other side says.
const NO_PLACE: Array<[string, unknown]> = [
  ['nothing', undefined],
  ['null', null],
  ['an empty object', {}],
  ['a list', [2, 2]],
  ['a side that is text', { x: '3', y: 1 }],
  ['a side that is null', { x: 3, y: null }],
  ['a missing side', { y: 1 }],
  ['a side that is no number', { x: NaN, y: 1 }],
  ['a side that is not finite', { x: 3, y: -Infinity }],
];

describe('a stored position', () => {
  it.each(NO_PLACE)('is no place where it is %s', (_name, position) => {
    expect(placeOf(position as StoredPosition)).toBeNull();
    expect(tokenCentre({ position: position as StoredPosition, size: { width: 1, height: 1 } }, 100, 20)).toBeNull();
  });

  it('is a place where both sides are numbers, a part of a cell and one off the map included', () => {
    expect(placeOf({ x: 2.5, y: -1 })).toEqual({ x: 2.5, y: -1 });
  });
});

describe('clampTokenPosition', () => {
  const map = { width: 10, height: 8 };

  it('keeps the whole footprint on the map, not just its corner', () => {
    // A 2x3 token on a 10x8 map can start at x=8 and y=5 at the furthest.
    expect(clampTokenPosition({ x: 20, y: 20 }, { width: 2, height: 3 }, map)).toEqual({ x: 8, y: 5 });
  });

  it('leaves a position that already fits alone', () => {
    expect(clampTokenPosition({ x: 3, y: 4 }, { width: 1, height: 1 }, map)).toEqual({ x: 3, y: 4 });
  });

  it('never goes negative, however small the map', () => {
    expect(clampTokenPosition({ x: 5, y: 5 }, { width: 4, height: 4 }, { width: 2, height: 2 })).toEqual({ x: 0, y: 0 });
  });

  it('counts a part of a cell as the whole of it, and a side that is no size as one', () => {
    expect(footprintOf({ width: 0.5, height: 2.25 })).toEqual({ width: 1, height: 3 });
    expect(clampTokenPosition({ x: 20, y: 20 }, { width: 0.5, height: 2.25 }, map)).toEqual({ x: 9, y: 5 });
    expect(clampTokenPosition({ x: 20, y: 20 }, { width: '3', height: null }, map)).toEqual({ x: 9, y: 7 });
  });
});
