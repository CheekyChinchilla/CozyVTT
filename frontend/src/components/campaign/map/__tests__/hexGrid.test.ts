/**
 * The geometry of a map of hexes, on both layouts: tables worked out by hand
 * at a cell of 100 pixels, and random points, always the same ones, held to
 * what a hex is: the points nearer its centre than any other.
 */

import { describe, it, expect, vi } from 'vitest';
import { MAP_LIMITS } from '@/constants/mapLimits';
import type { Position, Size } from '@/types';
import type { HexLayout } from '@/utils/rules/mapGrid';
import { clampTokenPosition, standsOnCorner, standsOnOther, tokenCentre } from '@/utils/tokenCentre';
import type { ArrowKey } from '../coords';
import type { Point } from '../mapGeometry';
import {
  hexAt, hexCentre, hexCorners, hexesBetween, hexesOfMap, hexesUnder, hexesWithin, hexesWithRoom, hexExitPoint, hexName, hexNeighbours, hexOfToken, hexRepeatPx,
  hexStep, hexSteps, isFreeStand, isHexOnMap, nearestFreeStand, nearestHexCentre, nearestHexCorner, nearestStand, standAfterSteps, standPosition, standWithin,
  type Hex, type HexGrid, type HexMap,
} from '../hexGrid';

// The search marks the places each token takes, a run of them at a time, and then asks of places whether they are marked.
const work = vi.hoisted(() => ({ marked: 0, asked: 0 }));
vi.mock('@/utils/rules/markedRuns', async (original) => {
  const real = await original<typeof import('@/utils/rules/markedRuns')>();
  return {
    ...real,
    markRun: (...run: Parameters<typeof real.markRun>) => { work.marked += 1; real.markRun(...run); },
    isMarked: (...place: Parameters<typeof real.isMarked>) => { work.asked += 1; return real.isMarked(...place); },
  };
});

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

/** A point moved in so that a token centred there is whole on the map, or has its bottom left corner on the map's the way it is larger. */
function keptOn(map: HexMap, { x, y }: Point, { width, height }: Size): Point {
  const within = (at: number, room: number): number => Math.max(0, Math.min(at, room));
  const left = within(x / map.cellPx - width / 2, map.cols - width);
  const bottom = within(map.rows - y / map.cellPx - height / 2, map.rows - height);
  return { x: (left + width / 2) * map.cellPx, y: (map.rows - bottom - height / 2) * map.cellPx };
}

/**
 * Every place a token may stand on a map, by the rule alone: each hex's middle,
 * or corner, where it is whole on the map; and the way none leaves it whole,
 * where the map keeps it, on the one it is nearest to then.
 */
function standsOf(map: HexMap, size: Size): { site: Point; centre: Point }[] {
  const around = { x: -6 * map.cellPx, y: -6 * map.cellPx, w: (map.cols + 12) * map.cellPx, h: (map.rows + 12) * map.cellPx };
  const sites = hexesWithin(map, around).flatMap((h) => (standsOnCorner(size) ? hexCorners(map, h) : [hexCentre(map, h)]));
  // As a position is stored, to a thousandth of a cell.
  const isMoved = (a: number, b: number): boolean => Math.abs(a - b) > map.cellPx / 2000;
  const moved = sites.map((site) => { const kept = keptOn(map, site, size); return { site, kept, x: isMoved(kept.x, site.x), y: isMoved(kept.y, site.y) }; });
  const held = { x: size.width > map.cols || moved.every(({ x }) => x), y: size.height > map.rows || moved.every(({ y }) => y) };
  const isNearest = (site: Point, to: Point): boolean => {
    const least = Math.min(...sites.map((other) => apart(other, to)));
    // Of several as near, the lowest, then the one furthest right.
    const [first] = sites.filter((other) => apart(other, to) < least + 1e-6).sort((a, b) => (Math.abs(a.y - b.y) > 1e-6 ? b.y - a.y : b.x - a.x));
    return apart(first, site) < 1e-6;
  };
  return moved
    .filter(({ x, y }) => (!x || held.x) && (!y || held.y))
    .filter(({ site, kept, x, y }) => (!x && !y) || isNearest(site, kept))
    .map(({ site, kept }) => ({ site, centre: { x: held.x ? kept.x : site.x, y: held.y ? kept.y : site.y } }));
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
    let kept = 0;
    for (const [cols, rows] of [[1, 2], [2, 1], [2, 2], [3, 3], [2, 5], [5, 3], [6, 6]]) {
      const map = mapOf(type, cols, rows, 70.4);
      for (const side of [1, 2, 3]) {
        const size = square(side);
        const all = standsOf(map, size);
        for (let i = 0; i < 20; i++) {
          const from = keptOn(map, { x: random() * cols * 70.4, y: random() * rows * 70.4 }, size);
          const found = standWithin(map, from, size);
          const least = Math.min(...all.map(({ site }) => apart(site, from)));
          const isNearest = all.some(({ site, centre }) => apart(centre, found) < 0.05 && apart(site, from) < least + 1e-6);
          if (all.length > 0 ? !isNearest : apart(found, from) > 1e-6) wrong.push(`${cols}x${rows} size ${side}`);
          if (all.length === 0) kept += 1;
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(kept).toBeLessThan(100);
  });

  it('is the middle of the box where there is one place: a token as large as the map, or larger', () => {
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

  it('goes from hex to hex along a map one cell high, kept to it, and not off it', () => {
    const map = mapOf('hex-rows', 3, 1);
    expect(rounded(standAfterSteps(map, { x: 150, y: 50 }, 'ArrowRight', 1, square(1)))).toEqual([250, 50]);
    expect(rounded(standAfterSteps(map, { x: 150, y: 50 }, 'ArrowRight', 9, square(1)))).toEqual([250, 50]);
    expect(rounded(standAfterSteps(map, { x: 150, y: 50 }, 'ArrowDown', 1, square(1)))).toEqual([150, 50]);
  });

  // On a map of columns one hex high every second column holds two half hexes.
  // The whole hex after it is two columns on, and is not beside this one.
  it.each<[HexLayout, number, number, ArrowKey, ArrowKey]>([
    ['hex-columns', 12, 1, 'ArrowRight', 'ArrowLeft'],
    ['hex-rows', 1, 12, 'ArrowDown', 'ArrowUp'],
  ])('stays where the hexes beside it are half ones, on %s of %i by %i', (type, cols, rows, on, back) => {
    const map = mapOf(type, cols, rows);
    for (const line of [0, 2, 4]) {
      const from = hexCentre(map, type === 'hex-columns' ? { col: line, row: 0 } : { col: 0, row: line });
      for (const key of [on, back]) expect(standAfterSteps(map, from, key, 1, square(1))).toEqual(from);
    }
    expect(hexesWithRoom(map)).toMatchObject({ first: 1, second: 0 });
  });

  it.each(LAYOUTS)('goes to a whole hex beside it that way wherever there is one, and nowhere else, on every small map of %s', (type) => {
    const ways: [ArrowKey, Pair][] = [['ArrowLeft', [-1, 0]], ['ArrowRight', [1, 0]], ['ArrowUp', [0, -1]], ['ArrowDown', [0, 1]]];
    for (let along = 1; along <= 4; along += 1) {
      for (let across = 2; across <= 5; across += 1) {
        const map = type === 'hex-rows' ? mapOf(type, along, across) : mapOf(type, across, along);
        const isWhole = (at: Hex) => {
          const { x, y } = hexCentre(map, at);
          return Math.min(x, y, map.cols * 100 - x, map.rows * 100 - y) >= 50 - 1e-6;
        };
        for (const from of hexesOfMap(map).filter(isWhole)) {
          const middle = hexCentre(map, from);
          for (const [key, [x, y]] of ways) {
            const beside = hexNeighbours(type, from).filter((to) => {
              const at = hexCentre(map, to);
              return isWhole(to) && (at.x - middle.x) * x + (at.y - middle.y) * y > 60;
            });
            const to = hexAt(map, standAfterSteps(map, middle, key, 1, square(1)));
            expect(beside.length > 0 ? beside : [from], `${key} from ${pair(from).join()} on ${map.cols} by ${map.rows}`).toContainEqual(to);
          }
        }
      }
    }
  });

  it('moves nothing on a map with one place', () => {
    for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'] as const) {
      expect(standAfterSteps(mapOf('hex-rows', 3, 3), { x: 150, y: 150 }, key, 1, square(3))).toEqual({ x: 150, y: 150 });
    }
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

/** A token of `size` put down at a point of the map, as it is stored. */
const putAt = (map: HexMap, at: Point, size: Size) => ({ position: standPosition(map, standWithin(map, at, size), size), size });

describe('the hexes a token covers', () => {
  const middle = { x: 1000, y: 1000 };

  it.each(LAYOUTS)('are 1, 3, 7, 12, 19 and 30 for one to six hexes wide, wherever it stands (%s)', (type) => {
    const map = mapOf(type, 20, 20);
    // Both kinds of corner, and lines of both kinds.
    const spots = [middle, { x: 1050, y: 1087 }, { x: 1087, y: 1050 }, { x: 1000, y: 1058 }, { x: 1058, y: 1000 }];
    for (const [i, count] of [1, 3, 7, 12, 19, 30].entries()) {
      for (const at of spots) expect(hexesUnder(map, putAt(map, at, square(i + 1)))).toHaveLength(count);
    }
  });

  it.each<[HexLayout, number, Hex[]]>([
    ['hex-rows', 1, [{ col: 3, row: 2 }]],
    ['hex-rows', 2, [{ col: 2, row: 1 }, { col: 3, row: 1 }, { col: 3, row: 2 }]],
    ['hex-rows', 3, [{ col: 3, row: 2 }, ...hexNeighbours('hex-rows', { col: 3, row: 2 })]],
    ['hex-columns', 1, [{ col: 2, row: 3 }]],
    ['hex-columns', 2, [{ col: 1, row: 2 }, { col: 1, row: 3 }, { col: 2, row: 3 }]],
    ['hex-columns', 3, [{ col: 2, row: 3 }, ...hexNeighbours('hex-columns', { col: 2, row: 3 })]],
  ])('%s, %i wide', (type, side, covered) => {
    const map = mapOf(type, 8, 8);
    const own = type === 'hex-rows' ? { col: 3, row: 2 } : { col: 2, row: 3 };
    const at = side === 2 ? hexCorners(map, own)[0] : hexCentre(map, own);
    expect(sorted(hexesUnder(map, putAt(map, at, square(side))))).toEqual(sorted(covered));
  });

  // By its longer side, as the place it stands on is, so a creature takes no more or fewer hexes when it is turned or goes to the next corner.
  it.each<[number, number, number]>([[2, 1, 3], [3, 1, 7], [3, 2, 7], [4, 1, 12], [4, 3, 12], [5, 2, 19]])(
    'are as many for one that is not square whichever way it is turned and wherever it stands: %i by %i, %i', (longer, shorter, count) => {
      const random = seeded(23);
      for (const type of LAYOUTS) {
        const map = mapOf(type, 20, 20);
        for (const size of [{ width: longer, height: shorter }, { width: shorter, height: longer }]) {
          for (let i = 0; i < 60; i++) {
            const token = putAt(map, { x: 300 + random() * 1400, y: 300 + random() * 1400 }, size);
            expect(hexesUnder(map, token)).toHaveLength(count);
          }
        }
      }
    });

  it.each(LAYOUTS)('hold the hex it is counted from, for every size there is, and are on the map for a square one (%s)', (type) => {
    const random = seeded(31);
    const map = mapOf(type, 14, 14, 70.4);
    const wrong: string[] = [];
    for (let i = 0; i < 300; i++) {
      const size = { width: 1 + Math.floor(random() * 10), height: 1 + Math.floor(random() * 10) };
      const token = putAt(map, { x: random() * 14 * 70.4, y: random() * 14 * 70.4 }, size);
      const covered = hexesUnder(map, token);
      const counted = hexOfToken(map, token);
      if (!covered.some((h) => h.col === counted?.col && h.row === counted.row)) wrong.push(`${size.width}x${size.height}: not its own`);
      if (new Set(sorted(covered)).size !== covered.length) wrong.push(`${size.width}x${size.height}: one twice`);
      if (size.width === size.height && !covered.every((h) => isHexOnMap(map, h))) wrong.push(`${size.width}x${size.height}: off the map`);
    }
    expect(wrong).toEqual([]);
  });

  it.each(LAYOUTS)('leave every hex about it to another token (%s)', (type) => {
    const map = mapOf(type, 20, 20);
    for (const [side, beside] of [[1, 6], [2, 9], [3, 12]]) {
      const covered = hexesUnder(map, putAt(map, middle, square(side)));
      const own = new Set(sorted(covered));
      const about = new Map(covered.flatMap((h) => hexNeighbours(type, h)).map((h) => [pair(h).join(), h]));
      const free = [...about.values()].filter((h) => !own.has(pair(h).join()));
      expect(free).toHaveLength(beside);
      const shared = free.flatMap((h) => hexesUnder(map, putAt(map, hexCentre(map, h), square(1)))).filter((h) => own.has(pair(h).join()));
      expect(shared).toEqual([]);
    }
  });

  it.each<[HexLayout, Position, Hex]>([
    ['hex-rows', { x: 5, y: 4 }, { col: 4, row: 1 }],
    ['hex-columns', { x: 1, y: 0 }, { col: 1, row: 4 }],
  ])('are those of the hex it would go to, for one beside a half hex at the edge (%s)', (type, position, on) => {
    const map = mapOf(type, 6, 6);
    const token = { position, size: square(1) };
    expect(hexesUnder(map, token)).toEqual([on]);
    expect(hexOfToken(map, token)).toEqual(on);
  });

  // No request stores a larger one, but a map may hold one from before, and it is asked for each token at each click.
  it.each(LAYOUTS)('are no more than those of the widest token there may be, however wide the one stored (%s)', (type) => {
    const map = mapOf(type, 60, 60);
    const count = (size: Size): number => hexesUnder(map, putAt(map, { x: 3000, y: 3000 }, size)).length;
    expect([count(square(10)), count(square(9))]).toEqual([90, 73]);
    for (const [size, most] of [[square(40), 90], [{ width: 1, height: 24 }, 90], [square(31), 91]] as const) {
      expect(count(size)).toBeGreaterThan(80);
      expect(count(size)).toBeLessThanOrEqual(most);
    }
    for (const side of [1e6, 1e17, 1e299]) {
      const under = hexesUnder(map, { position: { x: 0, y: 0 }, size: { width: side, height: 1 } });
      expect(under.length).toBeGreaterThan(0);
      // So far off the map one hex cannot be told from the next, which adds some.
      expect(under.length).toBeLessThanOrEqual(200);
    }
  });

  it('are none for a token with no place', () => {
    expect(hexesUnder(mapOf('hex-rows', 6, 6), { position: { x: NaN, y: 1 }, size: square(3) })).toEqual([]);
  });
});

describe('the nearest free place', () => {
  const covers = (map: HexMap, token: ReturnType<typeof putAt>): Set<string> => new Set(sorted(hexesUnder(map, token)));
  const shareHex = (map: HexMap, a: ReturnType<typeof putAt>, b: ReturnType<typeof putAt>): boolean => {
    const under = covers(map, b);
    return [...covers(map, a)].some((h) => under.has(h));
  };

  it.each(LAYOUTS)('is where a token put down there would stand, with nothing in the way (%s)', (type) => {
    const random = seeded(41);
    const map = mapOf(type, 14, 11, 70);
    for (let i = 0; i < 200; i++) {
      const size = { width: 1 + Math.floor(random() * 6), height: 1 + Math.floor(random() * 6) };
      const at = { x: (random() * 1.4 - 0.2) * 980, y: (random() * 1.4 - 0.2) * 770 };
      const free = nearestFreeStand(map, at, size, []);
      expect(free && rounded(free)).toEqual(rounded(standWithin(map, at, size)));
    }
  });

  it.each(LAYOUTS)('goes round a token before it goes further out (%s)', (type) => {
    const map = mapOf(type, 12, 12);
    const middle = nearestHexCentre(map, { x: 600, y: 600 });
    const placed = [putAt(map, middle, square(1))];
    const next = () => {
      const free = nearestFreeStand(map, middle, square(1), placed);
      if (!free) throw new Error('no free hex on an empty map');
      placed.push(putAt(map, free, square(1)));
      return apart(free, middle) / map.cellPx;
    };
    for (let i = 0; i < 6; i++) expect(next()).toBeCloseTo(1, 9);
    for (let i = 0; i < 6; i++) expect(next()).toBeCloseTo(Math.sqrt(3), 9);
    expect(new Set(placed.flatMap((token) => [...covers(map, token)])).size).toBe(13);
  });

  it.each(LAYOUTS)('is the nearest of all the places on the map that share no hex with another token (%s)', (type) => {
    const random = seeded(43);
    const map = mapOf(type, 12, 12);
    for (let i = 0; i < 8; i++) {
      const others = Array.from({ length: 1 + Math.floor(random() * 12) }, () =>
        putAt(map, { x: random() * 1200, y: random() * 1200 }, square(1 + Math.floor(random() * 4))));
      const size = square(1 + (i % 4));
      const at = { x: 200 + random() * 800, y: 200 + random() * 800 };
      const places = hexesOfMap(map).flatMap((h) => (standsOnCorner(size) ? hexCorners(map, h) : [hexCentre(map, h)]))
        .filter((place) => apart(place, standWithin(map, place, size)) < 0.01)
        .filter((place) => !others.some((other) => shareHex(map, putAt(map, place, size), other)));
      const free = nearestFreeStand(map, at, size, others);
      if (places.length === 0) expect(free).toBeNull();
      else expect(free && apart(free, at)).toBeCloseTo(Math.min(...places.map((place) => apart(place, at))), 6);
    }
  });

  it.each(LAYOUTS)('is far from the point where that is the nearest (%s)', (type) => {
    const map = mapOf(type, 40, 40);
    const others = hexesOfMap(map).filter((h) => apart(hexCentre(map, h), { x: 500, y: 500 }) < 1500).map((h) => putAt(map, hexCentre(map, h), square(1)));
    const free = nearestFreeStand(map, { x: 500, y: 500 }, square(1), others);
    expect(free && apart(free, { x: 500, y: 500 })).toBeGreaterThan(1490);
    expect(free && apart(free, { x: 500, y: 500 })).toBeLessThan(1600);
  });

  // Such a token may be centred past the map's edge, before the first of its lines or of their hexes.
  it.each(LAYOUTS)('is the nearest of all of them for a token wider than the map too (%s)', (type) => {
    const wrong: string[] = [];
    let found = 0;
    for (const [cols, rows] of [[13, 1], [12, 2], [11, 3], [1, 13], [2, 12], [3, 11]]) {
      const map = mapOf(type, cols, rows);
      for (const size of [2, 3, 6].map(square)) {
        const places = standsOf(map, size).map(({ centre }) => centre);
        for (const at of [{ x: 0, y: 0 }, { x: map.cols * 55, y: map.rows * 55 }].map((point) => standWithin(map, point, size))) {
          const one = putAt(map, at, size);
          const clear = places.filter((place) => !shareHex(map, putAt(map, place, size), one));
          const free = nearestFreeStand(map, at, size, [one]);
          const [far, least] = [free ? apart(free, at) : NaN, Math.min(...clear.map((place) => apart(place, at)))];
          if (clear.length > 0) found += 1;
          if (clear.length === 0 ? free !== null : !(Math.abs(far - least) < 1e-6)) wrong.push(`${map.cols} by ${map.rows}, size ${size.width}: ${far} and not ${least}`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(found).toBeGreaterThan(20);
  });

  it('is none on a full map, for a token larger than it too', () => {
    const map = mapOf('hex-rows', 3, 3);
    const full = hexesOfMap(map).map((h) => putAt(map, hexCentre(map, h), square(1)));
    expect(nearestFreeStand(map, { x: 150, y: 150 }, square(1), full)).toBeNull();
    expect(nearestFreeStand(map, { x: 150, y: 150 }, square(5), full)).toBeNull();
    // It has one place, its corner on the map's.
    expect(nearestFreeStand(map, { x: 150, y: 150 }, square(5), [])).toEqual({ x: 250, y: 50 });
  });

  it.each([
    ['hex-rows', 'one place left', [5150, 5138.417]],
    ['hex-columns', 'one place left', [5138.417, 5150]],
    ['hex-rows', 'none', null],
    ['hex-columns', 'none', null],
  ] as const)('marks what each token takes once, and asks each place once, on a crowded map (%s, %s)', (type, left, expected) => {
    const map = mapOf(type, 72, 72);
    const crowd = Array.from({ length: 36 }, (_, i) => putAt(map, { x: 600 + (i % 6) * 1200, y: 600 + Math.floor(i / 6) * 1200 }, square(10)));
    const others = left === 'none' ? crowd : crowd.filter((_, i) => i !== 28);
    Object.assign(work, { marked: 0, asked: 0 });
    const free = nearestFreeStand(map, { x: 600, y: 600 }, square(10), others);
    expect(free && rounded(free)).toEqual(expected);
    // A token ten wide is kept off another by a run on each of 23 lines, for either kind of corner.
    expect(work.marked).toBe(others.length * 2 * 23);
    // Of either kind there are 72 lines or so of 62 places or so, and with none left each is asked about.
    expect(work.asked).toBeGreaterThanOrEqual(left === 'none' ? 2 * 71 * 62 : 2 * others.length);
    expect(work.asked).toBeLessThanOrEqual(2 * 75 * 66);
  });

  it('asks nothing of a token with no place', () => {
    const map = mapOf('hex-rows', 8, 8);
    const at = hexCentre(map, { col: 3, row: 3 });
    const free = nearestFreeStand(map, at, square(1), [{ position: { x: 'far', y: 2 }, size: square(3) }]);
    expect(free && rounded(free)).toEqual(rounded(at));
  });

  // The server asks the same, of the place and of the tokens it has by then.
  it.each(LAYOUTS)('is one the server keeps, beside a token that was put on no hex too (%s)', (type) => {
    const random = seeded(47);
    const map = mapOf(type, 16, 16);
    for (let i = 0; i < 300; i++) {
      const others = Array.from({ length: 6 }, () => {
        const size = { width: 1 + Math.floor(random() * 6), height: 1 + Math.floor(random() * 6) };
        return { position: clampTokenPosition({ x: Math.floor(random() * 16), y: Math.floor(random() * 16) }, size, { width: 16, height: 16 }), size };
      });
      const size = square(1 + (i % 4));
      const free = nearestFreeStand(map, { x: random() * 1600, y: random() * 1600 }, size, others);
      if (!free) continue;
      const placed = { position: standPosition(map, free, size), size };
      expect(others.filter((other) => standsOnOther(other, placed))).toEqual([]);
      expect(others.filter((other) => shareHex(map, placed, other))).toEqual([]);
      expect(isFreeStand(map, placed, others)).toBe(true);
    }
  });

  // Odd and even sizes stand differently (a middle, a corner); the largest a token can be is 10.
  const SIZES_TRIED = [1, 2, 3, 4, 5, 10];

  it.each(LAYOUTS)('of two tokens on hexes that share none, neither stands on the other, for odd, even and the largest sizes (%s)', (type) => {
    const map = mapOf(type, 40, 40);
    const wrong: string[] = [];
    let apartCount = 0;
    for (const a of SIZES_TRIED) {
      const one = putAt(map, { x: 2000, y: 2000 }, square(a));
      const covered = covers(map, one);
      for (const b of SIZES_TRIED) {
        const reach = 100 * (a + b);
        const near = hexesWithin(map, { x: 2000 - reach, y: 2000 - reach, w: 2 * reach, h: 2 * reach });
        const places = b % 2 === 0 ? near.map((h) => hexCorners(map, h)[0]) : near.map((h) => hexCentre(map, h));
        for (const place of places) {
          const other = putAt(map, place, square(b));
          if (sorted(hexesUnder(map, other)).some((h) => covered.has(h))) continue;
          apartCount += 1;
          if (standsOnOther(one, other)) wrong.push(`${a} beside ${b} at ${rounded(place).join()}`);
        }
      }
    }
    expect(apartCount).toBeGreaterThan(10000);
    expect(wrong).toEqual([]);
  });
});

describe("a hex's name", () => {
  it.each<[HexLayout, Pair, ReturnType<typeof hexName>]>([
    ['hex-rows', [0, 0], { of: 'row', line: 1, hex: 1 }],
    ['hex-rows', [3, 4], { of: 'row', line: 5, hex: 4 }],
    ['hex-rows', [-1, 1], { of: 'row', line: 2, hex: 0 }],
    ['hex-columns', [0, 0], { of: 'column', line: 1, hex: 1 }],
    ['hex-columns', [4, 3], { of: 'column', line: 5, hex: 4 }],
    ['hex-columns', [1, -1], { of: 'column', line: 2, hex: 0 }],
  ])('%s %j', (type, at, name) => {
    expect(hexName(type, hex(at))).toEqual(name);
  });
});

describe('the hexes a move comes to', () => {
  const cells = (type: HexLayout): HexGrid => ({ type, cellPx: 1 });

  it.each(LAYOUTS)('are the count between the two hexes, for a token on one, as it is stored (%s)', (type) => {
    const random = seeded(53);
    const map = mapOf(type, 500, 500, 1);
    const wrong: string[] = [];
    for (let i = 0; i < 500; i++) {
      const size = square(i % 2 === 0 ? 1 : 3);
      const [a, b] = [0, 1].map(() => putAt(map, { x: random() * 500, y: random() * 500 }, size));
      const [from, to] = [hexOfToken(map, a), hexOfToken(map, b)];
      const steps = hexSteps(type, a.position, b.position);
      if (!from || !to || steps !== hexesBetween(type, from, to)) wrong.push(`${i}: ${steps}`);
      if (steps !== hexSteps(type, b.position, a.position)) wrong.push(`${i}: one way and back`);
    }
    expect(wrong).toEqual([]);
  });

  it.each(LAYOUTS)('are the same both ways and with y counted from the other end, between any two points (%s)', (type) => {
    const random = seeded(67);
    const some = (): Point => ({ x: random() * 40, y: random() * 40 });
    const wrong: number[] = [];
    for (let i = 0; i < 1000; i++) {
      const [a, b] = [some(), some()];
      const steps = hexSteps(type, a, b);
      if (steps !== hexSteps(type, b, a) || steps !== hexSteps(type, { x: a.x, y: -a.y }, { x: b.x, y: -b.y })) wrong.push(i);
    }
    expect(wrong).toEqual([]);
  });

  // How far a token two wide goes, in cells, how many corners are that far, and what is shown.
  it.each(LAYOUTS)('are never 0 for a token two wide that moved, and 1 to the next corner whichever way it is (%s)', (type) => {
    const from = nearestHexCorner(cells(type), { x: 20, y: 20 });
    const about = new Map(hexesWithin(cells(type), { x: from.x - 4, y: from.y - 4, w: 8, h: 8 })
      .flatMap((h) => hexCorners(cells(type), h)).map((p) => [rounded(p).join(), p]));
    const shown = new Map<string, number[]>();
    for (const to of about.values()) {
      const far = apart(from, to).toFixed(3);
      if (Number(far) < 2.05) shown.set(far, [...(shown.get(far) ?? []), hexSteps(type, from, to)]);
    }
    expect(Object.fromEntries(shown)).toEqual({
      '0.000': [0], '0.577': Array(3).fill(1), '1.000': Array(6).fill(1), '1.155': Array(3).fill(1),
      '1.528': Array(6).fill(2), '1.732': Array(6).fill(2), '2.000': Array(6).fill(2),
    });
  });

  it.each(LAYOUTS)('are one for each press of an arrow, at every size (%s)', (type) => {
    const map = mapOf(type, 14, 14, 1);
    for (const side of [1, 2, 3, 4]) {
      const from = putAt(map, { x: 7, y: 7 }, square(side)).position;
      for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const) {
        const to = [1, 2, 3].map((n) => standPosition(map, standAfterSteps(map, { x: 7, y: 7 }, key, n, square(side)), square(side)));
        expect(to.map((at) => hexSteps(type, from, at))).toEqual([1, 2, 3]);
      }
    }
  });
});

describe('where an aim leaves a hex', () => {
  const degrees = (n: number) => (n * Math.PI) / 180;

  it.each<[HexGrid, number, Pair]>([
    [ROWS, 0, [100, 57.735]],
    [ROWS, 30, [100, 86.603]],
    [ROWS, 60, [75, 101.036]],
    [ROWS, 90, [50, 115.47]],
    [ROWS, 180, [0, 57.735]],
    [ROWS, -90, [50, 0]],
    [COLUMNS, 0, [115.47, 50]],
    [COLUMNS, 30, [101.036, 75]],
    [COLUMNS, 60, [86.603, 100]],
    [COLUMNS, 90, [57.735, 100]],
    [COLUMNS, 180, [0, 50]],
    [COLUMNS, -90, [57.735, 0]],
  ])('%o at %i degrees', (grid, angle, at) => {
    expect(rounded(hexExitPoint(grid, hexCentre(grid, { col: 0, row: 0 }), degrees(angle)))).toEqual(at);
  });

  it.each(LAYOUTS)('is on the outline at every angle, on the side it is aimed at, with no jump (%s)', (type) => {
    const grid = { type, cellPx: 70.4 };
    const own = { col: 3, row: 3 };
    const centre = hexCentre(grid, own);
    const corners = hexCorners(grid, own);
    const wrong: number[] = [];
    let before = hexExitPoint(grid, centre, degrees(-0.5));
    for (let angle = 0; angle < 360; angle += 0.5) {
      const at = hexExitPoint(grid, centre, degrees(angle));
      // On a side of the outline, the way to one end and to the other come to its length.
      const onOutline = corners.some((c, i) => Math.abs(apart(c, at) + apart(at, corners[(i + 1) % 6]) - apart(c, corners[(i + 1) % 6])) < 1e-9);
      const aimed = Math.cos(degrees(angle)) * (at.x - centre.x) + Math.sin(degrees(angle)) * (at.y - centre.y);
      if (!onOutline || Math.abs(aimed - apart(at, centre)) > 1e-9 || apart(at, before) > 0.012 * grid.cellPx) wrong.push(angle);
      before = at;
    }
    expect(wrong).toEqual([]);
  });

  it.each([NaN, Infinity])('is the middle for an angle that is no number, as in a square: %s', (angle) => {
    expect(hexExitPoint(ROWS, { x: 50, y: 60 }, angle)).toEqual({ x: 50, y: 60 });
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

describe('the hexes a map has room for', () => {
  it.each([
    [20, 20, { lines: 22, first: 20, second: 19 }],
    [26, 18, { lines: 20, first: 26, second: 25 }],
    [21, 13, { lines: 14, first: 21, second: 20 }],
    [20, 2, { lines: 2, first: 20, second: 19 }],
    [1, 20, { lines: 22, first: 1, second: 0 }],
    [20, 1, { lines: 0, first: 20, second: 19 }],
  ])('on %d by %d are %j, and turned over in columns', (cols, rows, room) => {
    expect(hexesWithRoom({ type: 'hex-rows', cellPx: 1, cols, rows })).toEqual(room);
    expect(hexesWithRoom({ type: 'hex-columns', cellPx: 1, cols: rows, rows: cols })).toEqual(room);
  });

  it('are those a token one hex wide can stand on, however high the map', () => {
    for (let side = 1; side <= 500; side++) {
      const map = { type: 'hex-rows', cellPx: 1, cols: 3, rows: side } as const;
      const { lines } = hexesWithRoom(map);
      const stands = (row: number) => {
        const centre = hexCentre(map, { col: 0, row });
        const stood = standWithin(map, centre, { width: 1, height: 1 });
        return Math.hypot(stood.x - centre.x, stood.y - centre.y) < 1e-6;
      };
      expect([side, lines === 0 || stands(lines - 1), stands(lines)]).toEqual([side, true, false]);
    }
  });
});
