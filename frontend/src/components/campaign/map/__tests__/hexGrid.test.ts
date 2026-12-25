/**
 * The geometry of a map of hexes, on both layouts: tables worked out by hand
 * at a cell of 100 pixels, and random points, always the same ones, held to
 * what a hex is: the points nearer its centre than any other.
 */

import { describe, it, expect } from 'vitest';
import { MAP_LIMITS } from '@/constants/mapLimits';
import type { Size } from '@/types';
import { clampTokenPosition, tokenCentre } from '@/utils/tokenCentre';
import type { ArrowKey } from '../coords';
import type { Point } from '../mapGeometry';
import {
  hexAt, hexCentre, hexCorners, hexesBetween, hexesOfMap, hexesWithin, hexNeighbours, hexOfToken, hexRepeatPx, hexStep, isHexOnMap,
  nearestHexCentre, nearestHexCorner, nearestStand, standAfterSteps, standPosition, standsOnCorner, standWithin,
  type Hex, type HexGrid, type HexLayout, type HexMap,
} from '../hexGrid';

const ROWS: HexGrid = { type: 'hex-rows', cellPx: 100 };
const COLUMNS: HexGrid = { type: 'hex-columns', cellPx: 100 };
const LAYOUTS: HexLayout[] = ['hex-rows', 'hex-columns'];
const mapOf = (type: HexLayout, cols: number, rows: number, cellPx = 100): HexMap => ({ type, cols, rows, cellPx });

type Pair = [number, number];
const hex = ([col, row]: Pair): Hex => ({ col, row });
const pair = ({ col, row }: Hex): Pair => [col, row];
const rounded = ({ x, y }: Point): Pair => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000];
const sorted = (hexes: Hex[]): string[] => hexes.map((h) => pair(h).join()).sort();
const apart = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
const square = (side: number): Size => ({ width: side, height: side });

/** Numbers from 0 to 1 that are the same on every run. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

describe("a hex's centre", () => {
  it.each<[HexGrid, Pair, Pair]>([
    [ROWS, [0, 0], [50, 57.735]],
    [ROWS, [1, 0], [150, 57.735]],
    [ROWS, [0, 1], [100, 144.338]],
    [ROWS, [0, 2], [50, 230.94]],
    [ROWS, [3, 5], [400, 490.748]],
    [ROWS, [-1, 1], [0, 144.338]],
    [ROWS, [0, -1], [100, -28.868]],
    [COLUMNS, [0, 0], [57.735, 50]],
    [COLUMNS, [0, 1], [57.735, 150]],
    [COLUMNS, [1, 0], [144.338, 100]],
    [COLUMNS, [2, 0], [230.94, 50]],
    [COLUMNS, [5, 3], [490.748, 400]],
    [COLUMNS, [1, -1], [144.338, 0]],
    [COLUMNS, [-1, 0], [-28.868, 100]],
  ])('%o %j', (grid, at, centre) => {
    expect(rounded(hexCentre(grid, hex(at)))).toEqual(centre);
  });
});

describe("a hex's six corners", () => {
  it.each<[HexGrid, Pair, Pair[]]>([
    [ROWS, [0, 0], [[50, 0], [100, 28.868], [100, 86.603], [50, 115.47], [0, 86.603], [0, 28.868]]],
    [ROWS, [0, 1], [[100, 86.603], [150, 115.47], [150, 173.205], [100, 202.073], [50, 173.205], [50, 115.47]]],
    [COLUMNS, [0, 0], [[0, 50], [28.868, 100], [86.603, 100], [115.47, 50], [86.603, 0], [28.868, 0]]],
    [COLUMNS, [1, 0], [[86.603, 100], [115.47, 150], [173.205, 150], [202.073, 100], [173.205, 50], [115.47, 50]]],
  ])('%o %j', (grid, at, corners) => {
    expect(hexCorners(grid, hex(at)).map(rounded)).toEqual(corners);
  });
});

describe('the hex under a point', () => {
  it.each<[string, HexGrid, Point, Pair]>([
    ['its centre', ROWS, { x: 50, y: 57.735 }, [0, 0]],
    ['the centre of one in an offset row', ROWS, { x: 100, y: 144.338 }, [0, 1]],
    ['just inside its left edge', ROWS, { x: 100.01, y: 57.735 }, [1, 0]],
    ['just inside its right edge', ROWS, { x: 99.99, y: 57.735 }, [0, 0]],
    ['above the slanted edge between two rows', ROWS, { x: 75, y: 101 }, [0, 0]],
    ['below it', ROWS, { x: 75, y: 101.1 }, [0, 1]],
    ["the map's corner, outside the first hex", ROWS, { x: 0, y: 0 }, [-1, -1]],
    ['the half hex at the left edge', ROWS, { x: 10, y: 144.338 }, [-1, 1]],
    ['its centre', COLUMNS, { x: 57.735, y: 50 }, [0, 0]],
    ['the centre of one in an offset column', COLUMNS, { x: 144.338, y: 100 }, [1, 0]],
    ['just inside its top edge', COLUMNS, { x: 57.735, y: 100.01 }, [0, 1]],
    ['just inside its bottom edge', COLUMNS, { x: 57.735, y: 99.99 }, [0, 0]],
    ['left of the slanted edge between two columns', COLUMNS, { x: 101, y: 75 }, [0, 0]],
    ['right of it', COLUMNS, { x: 101.1, y: 75 }, [1, 0]],
    ["the map's corner, outside the first hex", COLUMNS, { x: 0, y: 0 }, [-1, -1]],
    ['the half hex at the top edge', COLUMNS, { x: 144.338, y: 10 }, [1, -1]],
  ])('%s %o %j', (_what, grid, at, found) => {
    expect(pair(hexAt(grid, at))).toEqual(found);
  });

  // The middle of each edge, then each corner, in the order of hexCorners. A
  // point equally near two or three hexes is in the lowest, then the rightmost.
  it.each<[HexGrid, Pair[], Pair[]]>([
    [ROWS,
      [[3, 2], [4, 2], [3, 3], [2, 3], [3, 2], [3, 2]],
      [[3, 2], [4, 2], [3, 3], [3, 3], [2, 3], [3, 2]]],
    [COLUMNS,
      [[1, 3], [2, 4], [3, 3], [2, 3], [2, 3], [2, 3]],
      [[1, 3], [2, 4], [2, 4], [3, 3], [2, 3], [2, 3]]],
  ])('on the edges and at the corners of a hex, %o', (grid, edges, corners) => {
    const own = grid.type === 'hex-rows' ? { col: 3, row: 2 } : { col: 2, row: 3 };
    const at = hexCorners(grid, own);
    const middles = at.map((from, i) => ({ x: (from.x + at[(i + 1) % 6].x) / 2, y: (from.y + at[(i + 1) % 6].y) / 2 }));
    expect(middles.map((p) => pair(hexAt(grid, p)))).toEqual(edges);
    expect(at.map((p) => pair(hexAt(grid, p)))).toEqual(corners);
  });

  it.each(LAYOUTS)('is one hex at an edge or a corner, whichever hex the point was worked out from (%s)', (type) => {
    for (const cellPx of [10, 70.4, 500]) {
      const grid = { type, cellPx };
      const wrong: string[] = [];
      for (const own of hexesOfMap(mapOf(type, 12, 12, cellPx))) {
        const mine = new Set(sorted([own, ...hexNeighbours(type, own)]));
        const corners = hexCorners(grid, own);
        corners.forEach((at, i) => {
          const next = corners[(i + 1) % 6];
          for (const p of [at, { x: (at.x + next.x) / 2, y: (at.y + next.y) / 2 }]) {
            // Off by what the arithmetic may lose, one way and the other.
            const near = [0, 1e-11, -1e-11].map((off) => pair(hexAt(grid, { x: p.x + off, y: p.y - off })).join());
            if (new Set(near).size !== 1 || !mine.has(near[0])) wrong.push(near.join(' '));
          }
        });
      }
      expect(wrong).toEqual([]);
    }
  });

  it.each(LAYOUTS)('takes one of two opposite edges, and never both of two opposite corners (%s)', (type) => {
    const grid = { type, cellPx: 70.4 };
    for (const own of [{ col: 4, row: 4 }, { col: 5, row: 7 }]) {
      const corners = hexCorners(grid, own);
      const isOwn = (p: Point) => pair(hexAt(grid, p)).join() === pair(own).join();
      const edges = corners.map((from, i) => isOwn({ x: (from.x + corners[(i + 1) % 6].x) / 2, y: (from.y + corners[(i + 1) % 6].y) / 2 }));
      expect([0, 1, 2].map((i) => edges[i] !== edges[i + 3])).toEqual([true, true, true]);
      const at = corners.map(isOwn);
      expect(at.filter(Boolean)).toHaveLength(2);
      expect([0, 1, 2].some((i) => at[i] && at[i + 3])).toBe(false);
    }
  });
});

describe("a hex's neighbours", () => {
  it.each<[HexLayout, Pair, Pair[]]>([
    ['hex-rows', [3, 2], [[4, 2], [3, 3], [2, 3], [2, 2], [2, 1], [3, 1]]],
    ['hex-rows', [3, 3], [[4, 3], [4, 4], [3, 4], [2, 3], [3, 2], [4, 2]]],
    ['hex-rows', [0, -1], [[1, -1], [1, 0], [0, 0], [-1, -1], [0, -2], [1, -2]]],
    ['hex-columns', [2, 3], [[2, 4], [3, 3], [3, 2], [2, 2], [1, 2], [1, 3]]],
    ['hex-columns', [3, 3], [[3, 4], [4, 4], [4, 3], [3, 2], [2, 3], [2, 4]]],
    ['hex-columns', [-1, 0], [[-1, 1], [0, 1], [0, 0], [-1, -1], [-2, 0], [-2, 1]]],
  ])('%s %j', (type, of, around) => {
    expect(hexNeighbours(type, hex(of)).map(pair)).toEqual(around);
  });
});

describe('the count of hexes between two', () => {
  it.each<[HexLayout, string, Pair, Pair, number]>([
    ['hex-rows', 'itself', [3, 2], [3, 2], 0],
    ['hex-rows', 'the next in its row', [3, 2], [4, 2], 1],
    ['hex-rows', 'the next row, offset right', [3, 2], [3, 3], 1],
    ['hex-rows', 'the next row, offset left', [3, 2], [2, 3], 1],
    ['hex-rows', 'the next row, one too far', [3, 2], [4, 3], 2],
    ['hex-rows', 'along a row', [0, 4], [7, 4], 7],
    ['hex-rows', 'along a slanted line', [2, 0], [5, 6], 6],
    ['hex-rows', 'straight down, two rows', [2, 0], [2, 2], 2],
    ['hex-rows', 'far along and a few rows down', [0, 0], [10, 3], 12],
    ['hex-rows', 'past the edge', [-1, -1], [1, 1], 3],
    ['hex-columns', 'itself', [2, 3], [2, 3], 0],
    ['hex-columns', 'the next in its column', [2, 3], [2, 4], 1],
    ['hex-columns', 'the next column, offset down', [2, 3], [3, 3], 1],
    ['hex-columns', 'the next column, offset up', [2, 3], [3, 2], 1],
    ['hex-columns', 'the next column, one too far', [2, 3], [3, 4], 2],
    ['hex-columns', 'along a column', [4, 0], [4, 7], 7],
    ['hex-columns', 'along a slanted line', [0, 2], [6, 5], 6],
    ['hex-columns', 'straight across, two columns', [0, 2], [2, 2], 2],
    ['hex-columns', 'far down and a few columns across', [0, 0], [3, 10], 12],
  ])('%s, %s: %j to %j is %i', (type, _what, from, to, count) => {
    expect(hexesBetween(type, hex(from), hex(to))).toBe(count);
  });

  it.each(LAYOUTS)('is the fewest steps from neighbour to neighbour (%s)', (type) => {
    for (const start of [{ col: 0, row: 0 }, { col: 1, row: 1 }]) {
      const steps = new Map([[pair(start).join(), 0]]);
      let edge = [start];
      for (let count = 1; count <= 6; count++) {
        edge = edge.flatMap((from) => hexNeighbours(type, from)).filter((to) => {
          const known = steps.has(pair(to).join());
          if (!known) steps.set(pair(to).join(), count);
          return !known;
        });
        expect(edge).toHaveLength(6 * count);
        expect(edge.filter((to) => hexesBetween(type, start, to) !== count)).toEqual([]);
      }
    }
  });
});

describe('the hexes that cover a map', () => {
  it.each<[HexLayout, number, number, Pair[]]>([
    ['hex-rows', 1, 1, [[-1, -1], [0, -1], [0, 0], [-1, 1], [0, 1]]],
    ['hex-rows', 2, 2, [
      [-1, -1], [0, -1], [1, -1], [0, 0], [1, 0], [-1, 1], [0, 1], [1, 1], [0, 2], [1, 2],
    ]],
    ['hex-columns', 1, 1, [[-1, -1], [-1, 0], [0, 0], [1, -1], [1, 0]]],
    ['hex-columns', 2, 2, [
      [-1, -1], [-1, 0], [-1, 1], [0, 0], [0, 1], [1, -1], [1, 0], [1, 1], [2, 0], [2, 1],
    ]],
  ])('%s, %i by %i', (type, cols, rows, all) => {
    expect(sorted(hexesOfMap(mapOf(type, cols, rows)))).toEqual(sorted(all.map(hex)));
  });

  it.each(LAYOUTS)('are those with some of their area on it, and no other (%s)', (type) => {
    for (const [cols, rows, cellPx] of [[1, 1, 10], [3, 7, 70.4], [8, 5, 500]]) {
      const map = mapOf(type, cols, rows, cellPx);
      const seen = new Set<string>();
      const n = 160;
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) seen.add(pair(hexAt(map, { x: ((i + 0.5) / n) * cols * cellPx, y: ((j + 0.5) / n) * rows * cellPx })).join());
      }
      const covering = sorted(hexesOfMap(map));
      expect(covering).toEqual([...seen].sort());
      const wide = hexesWithin(map, { x: -5 * cellPx, y: -5 * cellPx, w: (cols + 10) * cellPx, h: (rows + 10) * cellPx });
      expect(sorted(wide.filter((h) => isHexOnMap(map, h)))).toEqual(covering);
    }
  });

  it.each(LAYOUTS)('can be asked for a part of it (%s)', (type) => {
    const grid = { type, cellPx: 100 };
    const inside = nearestHexCentre(grid, { x: 420, y: 420 });
    expect(hexesWithin(grid, { x: inside.x - 5, y: inside.y - 5, w: 10, h: 10 })).toEqual([hexAt(grid, inside)]);
    const corner = nearestHexCorner(grid, { x: 420, y: 420 });
    expect(hexesWithin(grid, { x: corner.x - 5, y: corner.y - 5, w: 10, h: 10 })).toHaveLength(3);
  });

  it.each([
    { x: 0, y: 0, w: 0, h: 100 }, { x: 0, y: 0, w: 100, h: -1 }, { x: NaN, y: 0, w: 100, h: 100 }, { x: 0, y: 0, w: Infinity, h: 100 },
  ])('are none for no area, or one that is no number: %o', (area) => {
    expect(hexesWithin(ROWS, area)).toEqual([]);
    expect(hexesWithin(COLUMNS, area)).toEqual([]);
  });

  it.each<[HexGrid, Pair]>([[ROWS, [100, 173.205]], [COLUMNS, [173.205, 100]]])('repeat as a pattern, %o', (grid, repeat) => {
    const { w, h } = hexRepeatPx(grid);
    expect(rounded({ x: w, y: h })).toEqual(repeat);
    const at = { x: 333, y: 217 };
    const centre = nearestHexCentre(grid, at);
    for (const [dx, dy] of [[w, 0], [0, h]]) {
      const moved = nearestHexCentre(grid, { x: at.x + dx, y: at.y + dy });
      expect(rounded(moved)).toEqual(rounded({ x: centre.x + dx, y: centre.y + dy }));
    }
  });
});

describe('where a token stands, by its size', () => {
  it.each([[1, false], [2, true], [3, false], [4, true]])('%i wide is on a corner: %s', (side, corner) => {
    expect(standsOnCorner(square(side))).toBe(corner);
  });

  it('goes by the longer side of one that is not square', () => {
    expect(standsOnCorner({ width: 2, height: 1 })).toBe(true);
    expect(standsOnCorner({ width: 2, height: 3 })).toBe(false);
  });

  it.each<[HexGrid, number, Point, Pair]>([
    [ROWS, 1, { x: 70, y: 70 }, [50, 57.735]],
    [ROWS, 3, { x: 70, y: 70 }, [50, 57.735]],
    [ROWS, 2, { x: 70, y: 70 }, [100, 86.603]],
    [ROWS, 2, { x: 50, y: 20 }, [50, 0]],
    [COLUMNS, 1, { x: 70, y: 70 }, [57.735, 50]],
    [COLUMNS, 3, { x: 70, y: 70 }, [57.735, 50]],
    [COLUMNS, 2, { x: 70, y: 70 }, [86.603, 100]],
    [COLUMNS, 2, { x: 20, y: 50 }, [0, 50]],
  ])('%o, %i wide, from %j', (grid, side, at, centre) => {
    expect(rounded(nearestStand(grid, at, square(side)))).toEqual(centre);
  });

  it.each<[HexGrid, Pair]>([[ROWS, [50, 115.47]], [COLUMNS, [86.603, 100]]])('two wide on the middle of a hex goes to its lowest corner, then the rightmost, %o', (grid, corner) => {
    expect(rounded(nearestStand(grid, hexCentre(grid, { col: 0, row: 0 }), square(2)))).toEqual(corner);
  });

  it.each<[HexLayout, string, number, Point, Pair]>([
    ['hex-rows', 'on the map', 1, { x: 210, y: 150 }, [200, 144.338]],
    ['hex-rows', 'on the half hex at the right edge', 1, { x: 595, y: 150 }, [500, 144.338]],
    ['hex-rows', 'past the top left', 1, { x: -900, y: -900 }, [50, 57.735]],
    ['hex-rows', 'three wide at the corner', 3, { x: 0, y: 0 }, [150, 230.94]],
    ['hex-rows', 'two wide at the corner', 2, { x: 0, y: 0 }, [150, 115.47]],
    ['hex-columns', 'on the half hex at the bottom edge', 1, { x: 150, y: 595 }, [144.338, 500]],
    ['hex-columns', 'three wide at the corner', 3, { x: 0, y: 0 }, [230.94, 150]],
    ['hex-columns', 'two wide at the corner', 2, { x: 0, y: 0 }, [115.47, 150]],
  ])('is kept whole on the map: %s, %s, %i wide', (type, _what, side, at, centre) => {
    expect(rounded(standWithin(mapOf(type, 6, 6), at, square(side)))).toEqual(centre);
  });

  it.each(LAYOUTS)('is the nearest place with room for it, on small maps too (%s)', (type) => {
    const random = seeded(7);
    const wrong: string[] = [];
    for (const [cols, rows] of [[1, 2], [2, 1], [2, 2], [3, 3], [2, 5], [5, 3], [6, 6]]) {
      const map = mapOf(type, cols, rows, 70.4);
      for (const side of [1, 2, 3]) {
        const size = square(side);
        const all = hexesWithin(map, { x: -200, y: -200, w: cols * 70.4 + 400, h: rows * 70.4 + 400 })
          .flatMap((h) => (standsOnCorner(size) ? hexCorners(map, h) : [hexCentre(map, h)]))
          .filter((p) => {
            const position = standPosition(map, p, size);
            const kept = clampTokenPosition(position, size, { width: cols, height: rows });
            return kept.x === position.x && kept.y === position.y;
          });
        for (let i = 0; i < 20; i++) {
          const from = { x: (side / 2 + random() * Math.max(cols - side, 0)) * 70.4, y: (side / 2 + random() * Math.max(rows - side, 0)) * 70.4 };
          const found = standWithin(map, from, size);
          const least = Math.min(...all.map((p) => apart(p, from)));
          if (all.length > 0 ? Math.abs(apart(found, from) - least) > 1e-6 : apart(found, from) > 1e-6 && side <= Math.min(cols, rows)) {
            wrong.push(`${cols}x${rows} size ${side}`);
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('is the middle of the box where no hex has room: a token as large as the map, or larger', () => {
    expect(standWithin(mapOf('hex-rows', 1, 1), { x: 80, y: 80 }, square(1))).toEqual({ x: 50, y: 50 });
    expect(standWithin(mapOf('hex-columns', 2, 2), { x: 80, y: 80 }, square(4))).toEqual({ x: 200, y: 0 });
  });
});

describe('one press of an arrow', () => {
  it.each<[ArrowKey, Pair]>([
    ['ArrowLeft', [3, 5]], ['ArrowRight', [5, 5]], ['ArrowUp', [4, 4]], ['ArrowDown', [4, 6]],
  ])('%s goes to a neighbour on either layout', (key, to) => {
    expect(pair(hexStep({ col: 4, row: 5 }, key))).toEqual(to);
    for (const type of LAYOUTS) expect(hexesBetween(type, { col: 4, row: 5 }, hex(to))).toBe(1);
  });

  it.each<[HexLayout, ArrowKey, number, Pair[]]>([
    ['hex-rows', 'ArrowRight', 1, [[450, 404.145], [550, 404.145], [650, 404.145]]],
    ['hex-rows', 'ArrowDown', 1, [[400, 490.748], [350, 577.35], [400, 663.953]]],
    ['hex-rows', 'ArrowUp', 1, [[400, 317.543], [350, 230.94], [400, 144.338]]],
    ['hex-rows', 'ArrowUp', 2, [[400, 433.013], [350, 346.41], [400, 259.808]]],
    ['hex-columns', 'ArrowDown', 1, [[404.145, 450], [404.145, 550], [404.145, 650]]],
    ['hex-columns', 'ArrowRight', 1, [[490.748, 400], [577.35, 350], [663.953, 400]]],
    ['hex-columns', 'ArrowLeft', 3, [[317.543, 400], [230.94, 350]]],
  ])('held, runs straight: %s %s, %i wide', (type, key, side, stops) => {
    const map = mapOf(type, 12, 12);
    const from = side === 2 ? { x: 350, y: 519.615 } : hexCentre(map, type === 'hex-rows' ? { col: 3, row: 4 } : { col: 4, row: 3 });
    expect(stops.map((_, i) => rounded(standAfterSteps(map, from, key, i + 1, square(side))))).toEqual(stops);
    let held = from;
    const pressed = stops.map(() => rounded(held = standAfterSteps(map, held, key, 1, square(side))));
    expect(pressed).toEqual(stops);
  });

  it.each<[string, HexLayout, Hex, ArrowKey, number, Hex]>([
    ['stops at the edge', 'hex-rows', { col: 1, row: 0 }, 'ArrowLeft', 5, { col: 0, row: 0 }],
    ['stays at the edge', 'hex-rows', { col: 1, row: 0 }, 'ArrowUp', 1, { col: 1, row: 0 }],
    ['takes the other side where a half hex is in the way', 'hex-rows', { col: 5, row: 2 }, 'ArrowUp', 1, { col: 4, row: 1 }],
    ['and goes on from there', 'hex-rows', { col: 5, row: 2 }, 'ArrowUp', 2, { col: 4, row: 0 }],
    ['takes the other side where a half hex is in the way', 'hex-columns', { col: 2, row: 5 }, 'ArrowRight', 1, { col: 3, row: 4 }],
    ['stops at the edge', 'hex-columns', { col: 0, row: 4 }, 'ArrowDown', 5, { col: 0, row: 5 }],
  ])('%s: %s %j %s, %i', (_what, type, from, key, steps, to) => {
    const map = mapOf(type, 6, 6);
    expect(hexAt(map, standAfterSteps(map, hexCentre(map, from), key, steps, square(1)))).toEqual(to);
  });

  it('moves nothing on a map with no room on any hex', () => {
    expect(standAfterSteps(mapOf('hex-rows', 3, 1), { x: 150, y: 50 }, 'ArrowRight', 1, square(1))).toEqual({ x: 150, y: 50 });
  });

  it('starts from the nearest hex for a token that is on none', () => {
    const map = mapOf('hex-rows', 6, 6);
    expect(rounded(standAfterSteps(map, { x: 160, y: 60 }, 'ArrowRight', 1, square(1)))).toEqual([250, 57.735]);
  });
});

describe('a place as it is stored', () => {
  it.each<[HexLayout, number, Hex, { x: number; y: number }]>([
    ['hex-rows', 1, { col: 0, row: 0 }, { x: 0, y: 8.923 }],
    ['hex-rows', 1, { col: 2, row: 3 }, { x: 2.5, y: 6.325 }],
    ['hex-rows', 3, { col: 2, row: 3 }, { x: 1.5, y: 5.325 }],
    ['hex-columns', 1, { col: 0, row: 0 }, { x: 0.077, y: 9 }],
  ])('%s, %i wide on %j', (type, side, on, position) => {
    const map = mapOf(type, 10, 10);
    expect(standPosition(map, hexCentre(map, on), square(side))).toEqual(position);
  });

  it.each(LAYOUTS)('is on the hex it was put on, for every hex of the largest map (%s)', (type) => {
    const { maxSide, minGridSize, maxGridSize } = MAP_LIMITS;
    const size = square(1);
    for (const [cellPx, every] of [[70.4, 1], [minGridSize, 23], [maxGridSize, 23], [33.33, 23]]) {
      const map = mapOf(type, maxSide, maxSide, cellPx);
      const across = Math.ceil(maxSide / (Math.sqrt(3) / 2));
      const wrong: Hex[] = [];
      for (let n = 0; n < across * maxSide; n += every) {
        const line = Math.floor(n / maxSide);
        const place = n % maxSide;
        const on = type === 'hex-rows' ? { col: place, row: line } : { col: line, row: place };
        const centre = tokenCentre({ position: standPosition(map, hexCentre(map, on), size), size }, cellPx, maxSide);
        const read = centre && hexAt(map, centre);
        if (read?.col !== on.col || read.row !== on.row) wrong.push(on);
      }
      expect(wrong).toEqual([]);
    }
  });

  it.each(LAYOUTS)('settles: put down again it is the same place, sent through JSON and kept on the map as the server keeps it (%s)', (type) => {
    const random = seeded(11);
    const wrong: string[] = [];
    for (const cellPx of [MAP_LIMITS.minGridSize, 70, 70.4, MAP_LIMITS.maxGridSize]) {
      const map = mapOf(type, 500, 500, cellPx);
      for (let i = 0; i < 300; i++) {
        const size = square(1 + (i % 4));
        const at = { x: random() * 500 * cellPx, y: random() * 500 * cellPx };
        const sent = standPosition(map, standWithin(map, at, size), size);
        const kept = clampTokenPosition(JSON.parse(JSON.stringify(sent)) as typeof sent, size, { width: 500, height: 500 });
        const centre = tokenCentre({ position: kept, size }, cellPx, 500);
        const again = centre && standPosition(map, standWithin(map, centre, size), size);
        if (kept.x !== sent.x || kept.y !== sent.y || again?.x !== sent.x || again.y !== sent.y) wrong.push(`${cellPx} ${size.width}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it.each(LAYOUTS)('counts a token two hexes wide from one hex of its three, the same way along each line (%s)', (type) => {
    const map = mapOf(type, 12, 12, 70.4);
    const size = square(2);
    const from = standWithin(map, { x: 400, y: 400 }, size);
    const start = hexOfToken(map, { position: standPosition(map, from, size), size });
    for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const) {
      for (const steps of [1, 2, 3]) {
        const to = hexOfToken(map, { position: standPosition(map, standAfterSteps(map, from, key, steps, size), size), size });
        expect(start && to && hexesBetween(type, start, to)).toBe(steps);
      }
    }
  });

  it('is on no hex for a token with no place', () => {
    expect(hexOfToken(mapOf('hex-rows', 6, 6), { position: { x: 1, y: NaN }, size: square(1) })).toBeNull();
    expect(hexOfToken(mapOf('hex-rows', 6, 6), { position: null })).toBeNull();
  });
});

describe('any point at all', () => {
  const near = (type: HexLayout, h: Hex) => [h, ...hexNeighbours(type, h)].flatMap((n) => [n, ...hexNeighbours(type, n)]);

  it.each(LAYOUTS)('is in one hex, whose centre is the nearest and whose corners and neighbours are where they should be (%s)', (type) => {
    const random = seeded(104);
    const wrong: string[] = [];
    for (let i = 0; i < 1200; i++) {
      const grid = { type, cellPx: 10 + random() * 490 };
      const at = { x: (random() * 600 - 50) * grid.cellPx, y: (random() * 600 - 50) * grid.cellPx };
      const own = hexAt(grid, at);
      const centre = hexCentre(grid, own);
      const nearly = grid.cellPx * 1e-9;
      const others = near(type, own).filter((h) => h.col !== own.col || h.row !== own.row);
      if (others.some((h) => apart(hexCentre(grid, h), at) < apart(centre, at) - nearly)) wrong.push(`${i}: a nearer hex`);
      if (apart(centre, at) > grid.cellPx / Math.sqrt(3) + nearly) wrong.push(`${i}: outside its hex`);
      if (hexCorners(grid, own).some((c) => Math.abs(apart(c, centre) - grid.cellPx / Math.sqrt(3)) > nearly)) wrong.push(`${i}: a corner`);
      if (hexNeighbours(type, own).some((h) => Math.abs(apart(hexCentre(grid, h), centre) - grid.cellPx) > nearly)) wrong.push(`${i}: a neighbour`);
      const corner = nearestHexCorner(grid, at);
      if (near(type, own).some((h) => hexCorners(grid, h).some((c) => apart(c, at) < apart(corner, at) - nearly))) wrong.push(`${i}: a nearer corner`);
    }
    expect(wrong).toEqual([]);
  });

  it.each(LAYOUTS)('and the counts between hexes are a distance (%s)', (type) => {
    const random = seeded(29);
    const some = (): Hex => ({ col: Math.floor(random() * 60 - 30), row: Math.floor(random() * 60 - 30) });
    const wrong: string[] = [];
    for (let i = 0; i < 2000; i++) {
      const [a, b, c] = [some(), some(), some()];
      const count = hexesBetween(type, a, b);
      if (!Number.isInteger(count) || count !== hexesBetween(type, b, a)) wrong.push(`${i}: one way and back`);
      if (count > hexesBetween(type, a, c) + hexesBetween(type, c, b)) wrong.push(`${i}: shorter by way of a third`);
      // Each step covers one cell size at most, so no line of steps is shorter than the straight one.
      if (count < apart(hexCentre({ type, cellPx: 1 }, a), hexCentre({ type, cellPx: 1 }, b)) - 1e-9) wrong.push(`${i}: shorter than straight`);
    }
    expect(wrong).toEqual([]);
  });

  it.each(LAYOUTS)('gives numbers, however far off the map it is (%s)', (type) => {
    const map = mapOf(type, 500, 500, 10);
    for (const far of [1e6, -1e9, 1e15]) {
      const at = { x: far, y: -far };
      const found = [hexCentre(map, hexAt(map, at)), nearestHexCorner(map, at), standWithin(map, at, square(2)), standAfterSteps(map, at, 'ArrowUp', 5, square(3))];
      expect(found.flatMap(({ x, y }) => [x, y]).every(Number.isFinite)).toBe(true);
    }
  });

  it.each(LAYOUTS)('one that is no number is in no hex, as it is in no square (%s)', (type) => {
    const map = mapOf(type, 5, 5);
    expect(hexAt(map, { x: NaN, y: NaN })).toEqual({ col: NaN, row: NaN });
    expect(isHexOnMap(map, { col: NaN, row: NaN })).toBe(false);
    expect(Number.isNaN(standWithin(map, { x: NaN, y: NaN }, square(1)).x)).toBe(true);
  });
});
