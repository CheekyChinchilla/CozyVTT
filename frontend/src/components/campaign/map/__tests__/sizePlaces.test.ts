/**
 * Where a token of a hex map stands as its size is changed and changed back.
 *
 * A token two wide stands on a corner, and more than one corner is as near to
 * the hex a smaller one goes to, so the way back cannot be worked out from
 * where the token is. The places it had are remembered.
 */

import { describe, it, expect } from 'vitest';
import type { Position, Size } from '@/types';
import type { HexLayout } from '@/utils/rules/mapGrid';
import { keptOnMap, resizedPosition, type GridCells } from '../coords';
import { hexCentre, hexCorners, hexesOfMap, nearestStand, standPosition, type HexMap } from '../hexGrid';
import { createSizePlaces } from '../sizePlaces';

const LAYOUTS: HexLayout[] = ['hex-rows', 'hex-columns'];
const sized = (n: number): Size => ({ width: n, height: n });
const cellsOf = (type: HexLayout): GridCells => ({ type, cols: 20, rows: 15 });

/** Every place where a token of this size can stand whole on the map. */
function placesOf(type: HexLayout, n: number): Position[] {
  const map: HexMap = { ...{ type, cols: 20, rows: 15 }, cellPx: 1 };
  const places = new Map<string, Position>();
  for (const hex of hexesOfMap(map)) {
    for (const point of [hexCentre(map, hex), ...hexCorners(map, hex)]) {
      const at = standPosition(map, nearestStand(map, point, sized(n)), sized(n));
      const kept = keptOnMap(cellsOf(type), at, sized(n));
      if (kept.x === at.x && kept.y === at.y) places.set(`${at.x},${at.y}`, at);
    }
  }
  return [...places.values()];
}

/** Where a token ends that starts at a place and is given each of these sizes in turn. */
function after(type: HexLayout, start: Position, [first, ...sizes]: number[]): Position {
  const resize = createSizePlaces();
  let token = { id: 'ogre', position: start, size: sized(first) };
  for (const n of sizes) token = { ...token, position: resize(cellsOf(type), token, sized(n)) ?? token.position, size: sized(n) };
  return token.position;
}

describe('a token given a size it had', () => {
  it.each(LAYOUTS.flatMap((type) => [[2, 1, 2], [2, 3, 2], [1, 2, 1], [3, 2, 3], [1, 2, 3, 1], [2, 1, 3, 1, 2], [2, 3, 2, 1, 2]].map((sizes) => ({ type, sizes }))))(
    'stands where it stood then, from every place of the map ($type, $sizes)', ({ type, sizes }) => {
      const places = placesOf(type, sizes[0]);
      expect(places.length).toBeGreaterThan(100);
      expect(places.filter((place) => {
        const end = after(type, place, sizes);
        return end.x !== place.x || end.y !== place.y;
      })).toEqual([]);
    });

  it.each(LAYOUTS)('is remembered in the first row and column and at the ends of the rows (%s)', (type) => {
    const map: HexMap = { type, cols: 20, rows: 15, cellPx: 1 };
    const edge = hexesOfMap(map).map((hex) => ({ hex, at: standPosition(map, hexCentre(map, hex), sized(1)) }))
      .filter(({ at }) => { const kept = keptOnMap(cellsOf(type), at, sized(1)); return kept.x === at.x && kept.y === at.y; })
      .filter(({ at }) => at.x < 1.5 || at.y < 1.5 || at.x > 17.5 || at.y > 12.5);
    expect(edge.length).toBeGreaterThan(40);
    for (const { at } of edge) expect(after(type, at, [1, 2, 1])).toEqual(at);
  });
});

describe('what is remembered of a token', () => {
  const cells = cellsOf('hex-rows');
  /** Two wide, on a corner that is not the one a token one wide would be put back on. */
  const wide = { id: 'ogre', position: { x: 5, y: 8.515 }, size: sized(2) };
  /** The change to one wide, and the token as that leaves it. */
  const shrunk = () => {
    const resize = createSizePlaces();
    return { resize, small: { ...wide, position: resize(cells, wide, sized(1)) ?? wide.position, size: sized(1) } };
  };

  it('is what sends it back, which its place alone does not', () => {
    const { resize, small } = shrunk();
    expect(resizedPosition(cells, small, sized(2))).not.toEqual(wide.position);
    expect(resize(cells, small, sized(2))).toEqual(wide.position);
  });

  it.each([
    ['it was moved', (small: typeof wide) => ({ cells, token: { ...small, position: { x: small.position.x + 1, y: small.position.y } } })],
    ['its size was changed elsewhere', (small: typeof wide) => ({ cells, token: { ...small, size: sized(3) } })],
    ['it is another token', (small: typeof wide) => ({ cells, token: { ...small, id: 'other' } })],
    ['the map was given another size', (small: typeof wide) => ({ cells: { ...cells, rows: 16 }, token: small })],
    ['the map was given other hexes', (small: typeof wide) => ({ cells: cellsOf('hex-columns'), token: small })],
  ])('is forgotten once %s', (_what, change) => {
    const { resize, small } = shrunk();
    const now = change(small);
    expect(resize(now.cells, now.token, sized(2))).toEqual(resizedPosition(now.cells, now.token, sized(2)));
    expect(resize(now.cells, now.token, sized(2))).not.toEqual(wide.position);
  });

  it('is nothing on a map with no hexes, where the size alone is sent', () => {
    expect(createSizePlaces()({ type: 'square', cols: 20, rows: 15 }, { ...wide, position: { x: 3, y: 3 } }, sized(1))).toBeNull();
  });
});
