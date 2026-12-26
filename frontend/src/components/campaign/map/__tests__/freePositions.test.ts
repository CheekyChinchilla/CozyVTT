/**
 * Positions on a map with no grid: the point under a pointer, where a carried
 * token is put down, and an arrow key's step. They are in squares from the
 * bottom left, as on a map of squares, and may hold a fraction, kept to a
 * thousandth of a square as the server keeps it. What a map of squares
 * answers is pinned in gridPositions.test.ts.
 */

import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useMapControls } from '@/hooks/useMapControls';
import type { Position, Size } from '@/types';
import { roundPosition } from '@/utils/rules/mapGrid';
import { carriedPosition, keptOnMap, mapCells, mapGrid, positionAt, squareOf, stepFrom, tokenRectPx, type ArrowKey, type GridCells } from '../coords';
import { settleArrowEcho } from '../selection';
import { carriedSquare, heldDrawnAt } from '../tokenHold';
import { viewportGrid, viewportOf } from '../layers/types';

/** 20 squares by 15, 50 pixels each: 1000 by 750 pixels. */
const MAP = { width: 20, height: 15, gridSize: 50, gridType: 'none' } as const;
const grid = mapGrid(MAP);
const cells = mapCells(MAP);
const sized = (n: number): Size => ({ width: n, height: n });
const none = { x: 0, y: 0 };

describe('the grid of a map', () => {
  it.each(['square', 'none'] as const)('is the kind the map says, on every view of it: %s', (gridType) => {
    const map = { ...MAP, gridType };
    expect(mapGrid(map).type).toBe(gridType);
    expect(mapCells(map).type).toBe(gridType);
    expect(viewportGrid(viewportOf(map, 2, none))).toEqual(mapGrid(map));
  });
});

describe('the position under a pointer', () => {
  it.each([
    ['the top left corner of the map', { x: 0, y: 0 }, { x: 0, y: 15 }],
    ['the bottom right corner', { x: 1000, y: 750 }, { x: 20, y: 0 }],
    ['a point inside a square', { x: 180, y: 130 }, { x: 3.6, y: 12.4 }],
    ['a point left of and above the map', { x: -25, y: -10 }, { x: -0.5, y: 15.2 }],
  ])('is the exact point: %s', (_where, at, position) => {
    const found = positionAt(grid, at);
    expect(found.x).toBeCloseTo(position.x, 10);
    expect(found.y).toBeCloseTo(position.y, 10);
  });

  it('is what the page\'s own conversion from the screen gives', () => {
    const { result } = renderHook(() => useMapControls({ gridSize: 50, mapWidth: 20, mapHeight: 15, gridType: 'none' }));
    expect(result.current.screenToGrid({ x: 180, y: 130 })).toEqual(positionAt(grid, { x: 180, y: 130 }));
  });

  it('is where a token there starts drawing from', () => {
    const at = { x: 173.5, y: 411.25 };
    const rect = tokenRectPx(grid, positionAt(grid, at), sized(1));
    // Its bottom left corner is on the point.
    expect(rect.x).toBeCloseTo(at.x, 9);
    expect(rect.y + rect.h).toBeCloseTo(at.y, 9);
  });

  it('is in the square it is read out as', () => {
    expect(squareOf({ x: 3.6, y: 12.4 })).toEqual({ x: 3, y: 12 });
    expect(squareOf({ x: -0.5, y: 15.2 })).toEqual({ x: -1, y: 15 });
    expect(squareOf({ x: 4, y: 7 })).toEqual({ x: 4, y: 7 });
  });
});

describe('where a carried token lands', () => {
  it('is where it is let go, less the part it was taken by', () => {
    expect(carriedPosition(cells, { x: 7.25, y: 6.5 }, { x: 0.4, y: 0.75 }, sized(1))).toEqual({ x: 6.85, y: 5.75 });
    expect(carriedPosition(cells, { x: 7.25, y: 6.5 }, { x: 1.9, y: 0.1 }, sized(2))).toEqual({ x: 5.35, y: 6.4 });
  });

  it.each([1, 2, 3])('is inside the map for the whole of a token of size %i', (size) => {
    const far = { x: 20 - size, y: 15 - size };
    const lands = (at: Position) => carriedPosition(cells, at, none, sized(size));
    expect(lands({ x: -0.4, y: 3.3 })).toEqual({ x: 0, y: 3.3 });
    expect(lands({ x: 3.3, y: -7 })).toEqual({ x: 3.3, y: 0 });
    expect(lands({ x: far.x + 0.001, y: 3.3 })).toEqual({ x: far.x, y: 3.3 });
    expect(lands({ x: 3.3, y: far.y + 0.5 })).toEqual({ x: 3.3, y: far.y });
    expect(lands({ x: far.x - 0.001, y: far.y - 0.001 })).toEqual({ x: far.x - 0.001, y: far.y - 0.001 });
  });

  it('is the bottom left corner for a token larger than its map', () => {
    expect(carriedPosition(cells, { x: 5.5, y: 5.5 }, none, sized(25))).toEqual({ x: 0, y: 0 });
  });

  it('is kept to a thousandth of a square, by the rule the server stores one by', () => {
    expect(carriedPosition(cells, { x: 3.12345, y: 4.98765 }, none, sized(1))).toEqual({ x: 3.123, y: 4.988 });
    expect(keptOnMap(cells, { x: 3.12345, y: 14.00049 })).toEqual({ x: 3.123, y: 14 });
  });

  // The pointer let go where it took it: the sums must not leave a crumb.
  it('is its own place, to the digit, for a token put down where it was taken up', () => {
    for (let i = 0; i < 400; i++) {
      const stands = { x: roundPosition((i * 7.013) % 18), y: roundPosition((i * 3.377) % 13) };
      const at = positionAt(grid, { x: (stands.x + 0.37) * 50, y: (15 - stands.y - 0.61) * 50 });
      const takenBy = { x: at.x - stands.x, y: at.y - stands.y };
      expect(carriedPosition(cells, at, takenBy, sized(1))).toEqual(stands);
    }
  });

  it('is what a held token is drawn at while it is carried, and its own place while it is not', () => {
    const held = { position: { x: 3.5, y: 4.25 }, size: sized(1) };
    const carrier = { square: { x: 9.71, y: 2.2 }, offset: { x: 0.5, y: 0.5 } };
    expect(carriedSquare(carrier, held.size, MAP)).toEqual({ x: 9.21, y: 1.7 });
    expect(heldDrawnAt(held, carrier, MAP)).toEqual({ x: 9.21, y: 1.7 });
    expect(heldDrawnAt(held, null, MAP)).toEqual({ x: 3.5, y: 4.25 });
  });
});

describe("an arrow key's step", () => {
  const step = (from: Position, key: ArrowKey, steps: number, size = 1, on: GridCells = cells) => stepFrom(on, from, key, steps, sized(size));

  it("is one square's worth from where the token stands, and five with Shift", () => {
    const from = { x: 6.35, y: 7.123 };
    expect(step(from, 'ArrowRight', 1)).toEqual({ x: 7.35, y: 7.123 });
    expect(step(from, 'ArrowLeft', 1)).toEqual({ x: 5.35, y: 7.123 });
    expect(step(from, 'ArrowUp', 1)).toEqual({ x: 6.35, y: 8.123 });
    expect(step(from, 'ArrowDown', 5)).toEqual({ x: 6.35, y: 2.123 });
  });

  it.each([1, 2, 3])('stops a token of size %i at the edge of the map', (size) => {
    const far = { x: 20 - size, y: 15 - size };
    expect(step({ x: 0.4, y: 2.5 }, 'ArrowLeft', 1, size)).toEqual({ x: 0, y: 2.5 });
    expect(step({ x: 2.5, y: 0.999 }, 'ArrowDown', 1, size)).toEqual({ x: 2.5, y: 0 });
    expect(step({ x: far.x - 0.3, y: 2.5 }, 'ArrowRight', 1, size)).toEqual({ x: far.x, y: 2.5 });
    expect(step({ x: 2.5, y: far.y - 4.2 }, 'ArrowUp', 5, size)).toEqual({ x: 2.5, y: far.y });
  });

  it('leaves no crumbs over many steps, so the server\'s echo of each is known', () => {
    let at = { x: 0.1, y: 0.7 };
    const sent: Position[] = [];
    for (let i = 1; i <= 15; i++) {
      at = step(at, 'ArrowRight', 1);
      sent.push(at);
      expect(at).toEqual({ x: roundPosition(i + 0.1), y: 0.7 });
    }
    // As the server stores and sends it back: rounded once more.
    const echo = { x: roundPosition(at.x), y: roundPosition(at.y), movedBy: 'me' };
    expect(settleArrowEcho(sent, echo, 'me')).toEqual({ draw: true, sent: [] });
  });
});
