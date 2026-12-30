/**
 * Positions on a map of hexes, as coords.ts answers for it: where a carried
 * or a dropped token is put down, an arrow key's step, a copy's place, a
 * larger size's, and who stands in whose way. Positions are in cells from the
 * bottom left, as on every map, and may hold a fraction. The hexes themselves
 * are pinned in hexGrid.test.ts.
 */

import { describe, it, expect } from 'vitest';
import type { Position, Size } from '@/types';
import { roundPosition, type GridType, type HexLayout } from '@/utils/rules/mapGrid';
import {
  besidePosition, carriedPosition, droppedPosition, footprintsOverlap, freePosition, hasGridLines, isHex, keptOnMap, mapCells, mapGrid, measuredAt, measuredFrom, positionAt,
  positionPx, resizedPosition, standsAnywhere, stepFrom, takesFractions, type ArrowKey, type GridCells,
} from '../coords';
import { hexAt, hexCentre, hexesOfMap, hexesUnder, hexNeighbours, hexOfToken, standPosition, standWithin, type Hex, type HexMap } from '../hexGrid';
import { standingThereNote } from '../standing';
import { heldDrawnAt, pressPutsBack } from '../tokenHold';

const LAYOUTS: HexLayout[] = ['hex-rows', 'hex-columns'];
/** 20 cells by 15, 50 pixels each. */
const mapOf = (gridType: HexLayout) => ({ width: 20, height: 15, gridSize: 50, gridType });
const cellsOf = (type: HexLayout): GridCells => mapCells(mapOf(type));
const hexMapOf = (type: HexLayout): HexMap => ({ type, cellPx: 1, cols: 20, rows: 15 });
const sized = (n: number): Size => ({ width: n, height: n });
/** Where a token of `size` stands on a hex, as it is stored. */
const on = (type: HexLayout, hex: Hex, size = 1): Position => standPosition(hexMapOf(type), hexCentre(hexMapOf(type), hex), sized(size));

/** The same numbers on every run. */
function seeded(seed: number): () => number {
  let at = seed;
  return () => {
    at = (at * 1103515245 + 12345) % 2147483648;
    return at / 2147483648;
  };
}
/** Places of a token of `size` all over the map, each on the hexes. */
function* placesOn(type: HexLayout, size: Size, count = 200): Generator<Position> {
  const random = seeded(7);
  const map = hexMapOf(type);
  for (let i = 0; i < count; i++) yield standPosition(map, standWithin(map, { x: random() * 20, y: random() * 15 }, size), size);
}

describe('what a kind of grid is asked', () => {
  it.each<[GridType, boolean, boolean, boolean, boolean]>([
    ['square', false, false, true, false],
    ['none', true, true, false, false],
    ['hex-rows', true, false, true, true],
    ['hex-columns', true, false, true, true],
  ])('%s: a fraction %s, anywhere %s, lines %s, hexes %s', (type, fractions, anywhere, lines, hexes) => {
    expect([takesFractions(type), standsAnywhere(type), hasGridLines(type), isHex(type)]).toEqual([fractions, anywhere, lines, hexes]);
  });
});

describe('a point of the map', () => {
  it.each(LAYOUTS)('is its own position, there and back (%s)', (type) => {
    const grid = mapGrid(mapOf(type));
    const found = positionAt(grid, { x: 180, y: 130 });
    expect(found.x).toBeCloseTo(3.6, 10);
    expect(found.y).toBeCloseTo(12.4, 10);
    const back = positionPx(grid, found);
    expect(back.x).toBeCloseTo(180, 9);
    expect(back.y).toBeCloseTo(130, 9);
  });

});

describe('what a ruler measures between', () => {
  /** The middle of a hex, as a position. */
  const middleOfHex = (type: HexLayout, hex: Hex): Position => {
    const { x, y } = hexCentre(hexMapOf(type), hex);
    return { x, y: 15 - y };
  };

  // Worked out by hand, on 15 rows of squares. A token two wide stands on a corner, over a hex or under one.
  it.each<[HexLayout, string, Position, number, Hex]>([
    ['hex-rows', 'one wide', { x: 3, y: 10.459 }, 1, { col: 3, row: 4 }],
    ['hex-rows', 'three wide', { x: 2, y: 9.459 }, 3, { col: 3, row: 4 }],
    ['hex-rows', "two wide on a hex's top point", { x: 2.5, y: 10.536 }, 2, { col: 3, row: 4 }],
    ['hex-rows', "two wide on a hex's lowest point", { x: 2.5, y: 9.381 }, 2, { col: 3, row: 5 }],
    ['hex-columns', 'one wide', { x: 3.541, y: 11 }, 1, { col: 4, row: 3 }],
    ['hex-columns', "two wide on a hex's left point", { x: 2.464, y: 10.5 }, 2, { col: 3, row: 3 }],
  ])("%s: a player's starts in the middle of the hex their token is counted from, %s", (type, _which, position, side, hex) => {
    const token = { position, size: sized(side) };
    expect(hexOfToken(hexMapOf(type), token)).toEqual(hex);
    expect(measuredFrom(cellsOf(type), token)).toEqual(middleOfHex(type, hex));
  });

  it.each(LAYOUTS)('starts nowhere for a token with no place (%s)', (type) => {
    expect(measuredFrom(cellsOf(type), { position: { x: 3, y: null } })).toBeNull();
  });

  it.each(LAYOUTS)('is brought from any point to the middle of the hex it is in, and stays there (%s)', (type) => {
    const random = seeded(31);
    const wrong: string[] = [];
    for (let i = 0; i < 400; i++) {
      const at = { x: random() * 20, y: random() * 15 };
      const found = measuredAt(cellsOf(type), at);
      const middle = middleOfHex(type, hexAt(hexMapOf(type), { x: at.x, y: 15 - at.y }));
      const again = measuredAt(cellsOf(type), found);
      if (found.x !== middle.x || found.y !== middle.y || again.x !== found.x || again.y !== found.y) wrong.push(JSON.stringify(at));
    }
    expect(wrong).toEqual([]);
  });

  it('is what the pointer gives on any other map: its square, or the exact point', () => {
    const cells = { cols: 20, rows: 15 };
    expect(measuredAt({ ...cells, type: 'square' }, { x: 3, y: 4 })).toEqual({ x: 3, y: 4 });
    expect(measuredAt({ ...cells, type: 'none' }, { x: 3.337, y: 4.241 })).toEqual({ x: 3.337, y: 4.241 });
    const token = { position: { x: 3, y: 4 }, size: sized(2) };
    expect(measuredFrom({ ...cells, type: 'square' }, token)).toEqual({ x: 3, y: 4 });
    expect(measuredFrom({ ...cells, type: 'none' }, token)).toEqual({ x: 4, y: 5 });
  });
});

describe('where a carried token lands', () => {
  // Worked out by hand: row 4 is 4 * 0.8660254 + 0.5773503 cells down, and an odd row half a cell further right.
  it.each<[HexLayout, string, Position, Position]>([
    ['hex-rows', 'the fourth hex of the fifth row', { x: 3.7, y: 11.2 }, { x: 3, y: 10.459 }],
    ['hex-rows', 'the third hex of the fourth row', { x: 2.9, y: 11.7 }, { x: 2.5, y: 11.325 }],
    ['hex-columns', 'the fourth hex of the fifth column', { x: 4.1, y: 11.6 }, { x: 3.541, y: 11 }],
    ['hex-columns', 'the third hex of the fourth column', { x: 3.3, y: 12 }, { x: 2.675, y: 11.5 }],
  ])('%s: %s', (type, _which, at, lands) => {
    expect(carriedPosition(cellsOf(type), at, { x: 0.5, y: 0.5 }, sized(1))).toEqual(lands);
    expect(droppedPosition(cellsOf(type), at, sized(1))).toEqual(lands);
  });

  it.each(LAYOUTS)('is its own place, to the digit, when it is let go where it was taken up, by any part of it (%s)', (type) => {
    for (const side of [1, 2, 3, 4]) {
      for (const stands of placesOn(type, sized(side), 60)) {
        const at = { x: stands.x + 0.37 * side, y: stands.y + 0.81 * side };
        expect(carriedPosition(cellsOf(type), at, { x: at.x - stands.x, y: at.y - stands.y }, sized(side))).toEqual(stands);
      }
    }
  });

  it.each(LAYOUTS)('is a place the server keeps as it is, whole on the map (%s)', (type) => {
    const random = seeded(19);
    const wrong: string[] = [];
    for (let i = 0; i < 600; i++) {
      const size = { width: 1 + (i % 5), height: i % 7 === 0 ? 2 : 1 + (i % 5) };
      const lands = droppedPosition(cellsOf(type), { x: random() * 24 - 2, y: random() * 19 - 2 }, size);
      const kept = keptOnMap(cellsOf(type), lands, size);
      if (kept.x !== lands.x || kept.y !== lands.y) wrong.push(`${size.width}x${size.height} ${JSON.stringify(lands)}`);
    }
    expect(wrong).toEqual([]);
  });

  it.each(LAYOUTS)('is under the pointer that carries it while one does, and its own place while none does (%s)', (type) => {
    const held = { position: { x: 5.2, y: 5.3 }, size: sized(1) };
    const to = on(type, { col: 7, row: 6 });
    const carrier = { square: { x: to.x + 0.6, y: to.y + 0.3 }, offset: { x: 0.5, y: 0.5 } };
    expect(heldDrawnAt(held, carrier, mapOf(type))).toEqual(to);
    expect(heldDrawnAt(held, null, mapOf(type))).toEqual(held.position);
  });
});

describe("an arrow key's step", () => {
  const step = (type: HexLayout, from: Position, key: ArrowKey, steps: number, size = 1) => stepFrom(cellsOf(type), from, key, steps, sized(size));

  it('is a hex along the row, or to the next row and back, so a held key goes straight', () => {
    const from = on('hex-rows', { col: 3, row: 4 });
    expect(step('hex-rows', from, 'ArrowRight', 1)).toEqual(on('hex-rows', { col: 4, row: 4 }));
    expect(step('hex-rows', from, 'ArrowLeft', 5)).toEqual(on('hex-rows', { col: 0, row: 4 }));
    expect(step('hex-rows', from, 'ArrowUp', 1)).toEqual(on('hex-rows', { col: 3, row: 3 }));
    expect(step('hex-rows', from, 'ArrowUp', 2)).toEqual({ x: from.x, y: roundPosition(from.y + Math.sqrt(3)) });
    expect(step('hex-rows', from, 'ArrowDown', 5)).toEqual(on('hex-rows', { col: 3, row: 9 }));
  });

  it('is a hex down the column, or to the next column and back', () => {
    const from = on('hex-columns', { col: 4, row: 3 });
    expect(step('hex-columns', from, 'ArrowUp', 1)).toEqual(on('hex-columns', { col: 4, row: 2 }));
    expect(step('hex-columns', from, 'ArrowRight', 1)).toEqual(on('hex-columns', { col: 5, row: 3 }));
    expect(step('hex-columns', from, 'ArrowRight', 2)).toEqual(on('hex-columns', { col: 6, row: 3 }));
  });

  it.each(LAYOUTS)('starts from the nearest hex for a token that is on none (%s)', (type) => {
    const { x, y } = on(type, { col: 5, row: 5 });
    expect(step(type, { x: x + 0.2, y: y - 0.2 }, 'ArrowRight', 1)).toEqual(step(type, { x, y }, 'ArrowRight', 1));
  });

  it.each(LAYOUTS)('leaves no crumbs over many steps (%s)', (type) => {
    let at = on(type, { col: 1, row: 1 });
    const places: Position[] = [];
    for (let i = 0; i < 12; i++) places.push(at = step(type, at, 'ArrowRight', 1));
    for (let i = 10; i >= 0; i--) expect(at = step(type, at, 'ArrowLeft', 1)).toEqual(places[i]);
  });
});

describe('the place of a copy', () => {
  const beside = (type: HexLayout, from: Position, size: Size, cells: GridCells = cellsOf(type)) => besidePosition(cells, { position: from, size }, size);

  it.each([1, 2, 3])('is to the right along the row, as far as the token is wide: %i', (side) => {
    const from = [...placesOn('hex-rows', sized(side), 1)][0];
    const at = { ...from, x: from.x > 10 ? from.x - 8 : from.x };
    expect(beside('hex-rows', at, sized(side))).toEqual({ x: roundPosition(at.x + side), y: at.y });
  });

  it('is to the left where there is no room on the right', () => {
    const last = on('hex-rows', { col: 19, row: 4 });
    expect(beside('hex-rows', last, sized(1))).toEqual({ x: 18, y: last.y });
    const wide = keptOnMap(cellsOf('hex-rows'), { x: 18, y: on('hex-rows', { col: 0, row: 4 }, 2).y }, sized(2));
    expect(beside('hex-rows', wide, sized(2)).x).toBeLessThan(wide.x - 1.4);
  });

  it.each(LAYOUTS)('shares no hex with the original, wherever it stands and however large it is (%s)', (type) => {
    for (const size of [sized(1), sized(2), sized(3), sized(4), { width: 2, height: 1 }, { width: 1, height: 3 }]) {
      const met = [...placesOn(type, size)].filter((position) =>
        footprintsOverlap(cellsOf(type), { position, size }, { position: beside(type, position, size), size }));
      expect(met).toEqual([]);
    }
  });

  it.each(LAYOUTS)('is on the map where neither side has room (%s)', (type) => {
    const tight: GridCells = { type, cols: 2, rows: 2 };
    const at = droppedPosition(tight, { x: 1, y: 1 }, sized(2));
    expect(keptOnMap(tight, beside(type, at, sized(2), tight), sized(2))).toEqual(beside(type, at, sized(2), tight));
  });
});

describe('the place of a token nobody dropped', () => {
  it.each(LAYOUTS)('is the hex the point is in, and the nearest that is free once a token is there (%s)', (type) => {
    const cells = cellsOf(type);
    const seen = { x: 9.7, y: 7.2 };
    const placed: { position: Position; size: Size }[] = [];
    for (const size of [1, 2, 3, 1, 4, 1]) {
      const position = freePosition(cells, seen, sized(size), placed);
      expect(position).toEqual(droppedPosition(cells, { x: position.x + size / 2, y: position.y + size / 2 }, sized(size)));
      expect(placed.filter((other) => footprintsOverlap(cells, other, { position, size: sized(size) }))).toEqual([]);
      if (placed.length === 0) expect(position).toEqual(droppedPosition(cells, seen, sized(size)));
      placed.push({ position, size: sized(size) });
    }
  });

  it.each(LAYOUTS)('is on the map for a view of what is past its edge (%s)', (type) => {
    const cells = cellsOf(type);
    for (const seen of [{ x: -8, y: 40 }, { x: 31, y: -2 }]) {
      const position = freePosition(cells, seen, sized(2), []);
      expect(position).toEqual(keptOnMap(cells, position, sized(2)));
      expect(position).toEqual(droppedPosition(cells, seen, sized(2)));
    }
  });

  it.each(LAYOUTS)('is the hex the point is in where none is free (%s)', (type) => {
    const cells = mapCells({ width: 3, height: 3, gridType: type });
    const full = hexesOfMap({ type, cellPx: 1, cols: 3, rows: 3 })
      .map((hex) => ({ position: standPosition({ type, cellPx: 1, cols: 3, rows: 3 }, hexCentre({ type, cellPx: 1 }, hex), sized(1)), size: sized(1) }));
    expect(freePosition(cells, { x: 1.4, y: 1.4 }, sized(1), full)).toEqual(droppedPosition(cells, { x: 1.4, y: 1.4 }, sized(1)));
  });

  it.each<GridType>(['square', 'none'])('is the square the point is in on a map of the kind %s, for the server to look from', (gridType) => {
    const cells = mapCells({ width: 20, height: 15, gridType });
    const there = [{ position: { x: 9, y: 7 }, size: sized(1) }];
    expect(freePosition(cells, { x: 9.7, y: 7.2 }, sized(3), there)).toEqual({ x: 9, y: 7 });
    expect(freePosition(cells, { x: 40, y: -3 }, sized(3), there)).toEqual({ x: 19, y: 0 });
  });
});

describe('the place of a token whose size changes', () => {
  it.each(LAYOUTS)('is as near to where its middle was as the new size can stand (%s)', (type) => {
    const at = on(type, { col: 6, row: 6 });
    expect(resizedPosition(cellsOf(type), { position: at, size: sized(1) }, sized(3))).toEqual({ x: roundPosition(at.x - 1), y: roundPosition(at.y - 1) });
    const wide = resizedPosition(cellsOf(type), { position: at, size: sized(1) }, sized(2));
    // A corner of the hex it stood on: its middle is 0.577 of a cell from where it was.
    expect(wide && Math.hypot(wide.x + 1 - at.x - 0.5, wide.y + 1 - at.y - 0.5)).toBeCloseTo(1 / Math.sqrt(3), 2);
    expect(wide && droppedPosition(cellsOf(type), { x: wide.x + 1, y: wide.y + 1 }, sized(2))).toEqual(wide);
  });

  it.each(LAYOUTS)('is the same way from every hex (%s)', (type) => {
    const ways = new Set<string>();
    for (const place of placesOn(type, sized(1), 120)) {
      if (place.x < 2 || place.x > 17 || place.y < 2 || place.y > 12) continue;
      const wide = resizedPosition(cellsOf(type), { position: place, size: sized(1) }, sized(2));
      if (wide) ways.add(`${(wide.x - place.x).toFixed(2)},${(wide.y - place.y).toFixed(2)}`);
    }
    expect(ways.size).toBe(1);
  });

  /** The hex a token is said to be on after each of some changes of size. */
  const hexesAfter = (type: HexLayout, hex: Hex, sizes: number[]): (Hex | null)[] => {
    let token = { position: on(type, hex), size: sized(1) };
    return sizes.map((n) => {
      token = { position: resizedPosition(cellsOf(type), token, sized(n)) ?? token.position, size: sized(n) };
      return hexOfToken(hexMapOf(type), token);
    });
  };

  it.each(LAYOUTS)('leaves it on its hex, there and back, from every hex with room about it (%s)', (type) => {
    const away: string[] = [];
    let tried = 0;
    for (const hex of hexesOfMap(hexMapOf(type))) {
      const middle = hexCentre(hexMapOf(type), hex);
      // Room for the largest of these sizes on every side.
      if (middle.x < 3 || middle.x > 17 || middle.y < 3 || middle.y > 12) continue;
      tried += 1;
      for (const sizes of [[2, 1], [2, 3, 2, 1], [4, 1], [3, 4, 3, 1], [2, 1, 2, 1, 2, 1]]) {
        const after = hexesAfter(type, hex, sizes);
        if (after.some((now) => now?.col !== hex.col || now.row !== hex.row)) away.push(`${hex.col},${hex.row} by ${sizes.join()}: ${JSON.stringify(after)}`);
      }
    }
    expect(tried).toBeGreaterThan(100);
    expect(away).toEqual([]);
  });

  it.each<[HexLayout, Hex, Position]>([
    // The top point of a hex in a row, and the top right corner of one in a column.
    ['hex-rows', { col: 5, row: 2 }, { x: 4.5, y: 12.268 }],
    ['hex-rows', { col: 5, row: 5 }, { x: 5, y: 9.67 }],
    ['hex-columns', { col: 2, row: 5 }, { x: 1.598, y: 9 }],
    ['hex-columns', { col: 5, row: 5 }, { x: 4.196, y: 8.5 }],
  ])('is the top corner of its hex for a token that becomes two wide (%s, %o)', (type, hex, wide) => {
    expect(resizedPosition(cellsOf(type), { position: on(type, hex), size: sized(1) }, sized(2))).toEqual(wide);
  });

  // The top point of the second row has no room under the map's edge, and the corner to its left has.
  it('is the next corner that keeps its hex where the top one has no room, so it still goes back', () => {
    expect(resizedPosition(cellsOf('hex-rows'), { position: on('hex-rows', { col: 6, row: 1 }), size: sized(1) }, sized(2))).toEqual({ x: 5.5, y: 12.845 });
    expect(hexesAfter('hex-rows', { col: 6, row: 1 }, [2, 1, 2, 1])).toEqual(Array.from({ length: 4 }, () => ({ col: 6, row: 1 })));
  });

  it.each<[HexLayout, Hex]>([['hex-rows', { col: 6, row: 0 }], ['hex-columns', { col: 6, row: 0 }], ['hex-rows', { col: 0, row: 6 }]])(
    'is a corner as near where the map has no room for that one (%s, %o)', (type, hex) => {
      const wide = resizedPosition(cellsOf(type), { position: on(type, hex), size: sized(1) }, sized(2));
      expect(wide).toEqual(wide && keptOnMap(cellsOf(type), wide, sized(2)));
      expect(wide && droppedPosition(cellsOf(type), { x: wide.x + 1, y: wide.y + 1 }, sized(2))).toEqual(wide);
    });

  it.each(['square', 'none'] as const)("is the server's to say on a map of kind %s", (type) => {
    expect(resizedPosition({ type, cols: 20, rows: 15 }, { position: { x: 3, y: 3 }, size: sized(1) }, sized(2))).toBeNull();
  });

  it('is nowhere for a token with no place', () => {
    expect(resizedPosition(cellsOf('hex-rows'), { position: { x: NaN, y: 3 } }, sized(2))).toBeNull();
  });
});

describe('who stands in whose way', () => {
  const meet = (type: HexLayout, a: { position: Position; size: Size }, b: { position: Position; size: Size }) => footprintsOverlap(cellsOf(type), a, b);

  it.each(LAYOUTS)('a creature on a hex stops one on that hex, and none on the six about it (%s)', (type) => {
    const own = { col: 7, row: 6 };
    const guard = { position: on(type, own), size: sized(1) };
    expect(meet(type, guard, { position: on(type, own), size: sized(1) })).toBe(true);
    for (const hex of hexNeighbours(type, own)) expect(meet(type, guard, { position: on(type, hex), size: sized(1) })).toBe(false);
  });

  // Every place where the two touch and share no hex; for a token two wide, both ways it can point are counted.
  it.each<[number, number, number]>([[1, 1, 6], [1, 2, 18], [1, 3, 12], [2, 2, 24], [2, 3, 15], [3, 3, 18]])(
    'a token %i wide has one %i wide beside it in %i places', (a, b, places) => {
      for (const type of LAYOUTS) {
        const map = hexMapOf(type);
        const still = { position: droppedPosition(cellsOf(type), { x: 10, y: 7.5 }, sized(a)), size: sized(a) };
        const under = hexesUnder(map, still);
        const about = new Set(under.flatMap((h) => hexNeighbours(type, h)).map(({ col, row }) => `${col},${row}`));
        const stands = new Map<string, Position>();
        for (let x = 5; x < 15; x += 0.19) {
          for (let y = 2.5; y < 12.5; y += 0.19) {
            const position = droppedPosition(cellsOf(type), { x, y }, sized(b));
            stands.set(JSON.stringify(position), position);
          }
        }
        const beside = [...stands.values()].filter((position) => {
          const other = { position, size: sized(b) };
          return !meet(type, still, other) && hexesUnder(map, other).some(({ col, row }) => about.has(`${col},${row}`));
        });
        expect(beside).toHaveLength(places);
      }
    });

  it.each(LAYOUTS)('one left off the hexes is judged by the hex it would go to (%s)', (type) => {
    const { x, y } = on(type, { col: 7, row: 6 });
    const strayed = { position: { x: x + 0.3, y: y + 0.2 }, size: sized(1) };
    expect(meet(type, strayed, { position: { x, y }, size: sized(1) })).toBe(true);
    expect(meet(type, strayed, { position: on(type, { col: 9, row: 6 }), size: sized(1) })).toBe(false);
  });

  it('says so in one sentence, since a hex is taken or it is not', () => {
    const [mara, mover] = [{ name: 'Mara', size: sized(1) }, { size: sized(2) }];
    expect(standingThereNote(mara, mover, 'hex-rows')).toBe('Mara is already standing there.');
    expect(standingThereNote(mara, mover, 'none')).toBe('Mara is already standing there. Leave a little more room.');
  });

  // Two rows off a picture five hexes long and one wide the ground is its own.
  it.each(LAYOUTS)('says whose ground it is where a long token takes more than its picture shows (%s)', (type) => {
    const [barge, small] = [{ name: 'Barge', size: { width: 5, height: 1 } }, { size: sized(1) }];
    const stands = { position: standPosition(hexMapOf(type), hexCentre(hexMapOf(type), { col: 7, row: 7 }), barge.size), size: barge.size };
    const twoLinesOff = type === 'hex-rows' ? { col: 7, row: 9 } : { col: 9, row: 7 };
    expect(meet(type, stands, { position: on(type, twoLinesOff), size: small.size })).toBe(true);
    expect(standingThereNote(barge, small, type)).toBe("Barge's ground reaches there. A long token takes a round area on hexes.");
    expect(standingThereNote({ name: 'Mara', ...small }, barge, type)).toBe("Your token's ground reaches Mara. A long token takes a round area on hexes.");
    // One not drawn is said to be there and no more, and squares and open ground are taken as the picture shows.
    expect(standingThereNote(null, small, type)).toBe('Someone is already standing there.');
    expect(standingThereNote(barge, small, 'square')).toBe('Barge is already standing there.');
    expect(standingThereNote(barge, small, 'none')).toBe('Barge is already standing there. Leave a little more room.');
  });
});

describe('a tap on a token held by a tap', () => {
  it.each(LAYOUTS)('puts it back, also where a corner of it is over the next hex (%s)', (type) => {
    const held = { id: 'held', imageUrl: '', rotation: 0, position: on(type, { col: 4, row: 4 }), size: sized(1) };
    const at = (across: number, up: number) => {
      const point = { x: held.position.x + across, y: held.position.y + up };
      return { position: point, point, images: new Map() };
    };
    const tap = { byMouse: false, carried: false };
    expect(pressPutsBack(held, { ...tap, at: at(0.04, 0.04) }, mapOf(type))).toBe(true);
    expect(pressPutsBack(held, { ...tap, at: at(1.2, 0.5) }, mapOf(type))).toBe(false);
    expect(pressPutsBack(held, { ...tap, byMouse: true, at: at(0, 0) }, mapOf(type))).toBe(false);
  });
});

it.each(LAYOUTS)('every hex with room for a token is one it can be put on (%s)', (type) => {
  const map = hexMapOf(type);
  const missed = hexesOfMap(map).filter((hex) => {
    const position = on(type, hex);
    const kept = keptOnMap(cellsOf(type), position);
    if (kept.x !== position.x || kept.y !== position.y) return false;
    const lands = droppedPosition(cellsOf(type), { x: position.x + 0.5, y: position.y + 0.5 }, sized(1));
    return lands.x !== position.x || lands.y !== position.y;
  });
  expect(missed).toEqual([]);
});
