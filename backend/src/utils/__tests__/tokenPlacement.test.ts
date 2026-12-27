/**
 * Where and under what name a token placed with no drop position goes:
 * the nearest square its footprint fits on without touching another token
 * of its layer, and the name with a number when the map already has it. On a
 * map of hexes the place asked for is kept while it is free, which is when no
 * hex is under it and under another token, and is otherwise the nearest that is.
 */

import { GRID_TYPES, HEX_GRID_TYPES, roundPosition, type HexLayout } from '../rules/mapGrid';
import { nearestFreePosition, numberedName, placeKeptClear, placeWithNoDrop } from '../tokenPlacement';

// The search marks the places each token takes, a run of them at a time, and then asks of places whether they are marked.
const mockWork = { marked: 0, asked: 0 };
jest.mock('../rules/markedRuns', () => {
  const real = jest.requireActual<typeof import('../rules/markedRuns')>('../rules/markedRuns');
  return {
    ...real,
    markRun: (...run: Parameters<typeof real.markRun>) => { mockWork.marked += 1; real.markRun(...run); },
    isMarked: (...place: Parameters<typeof real.isMarked>) => { mockWork.asked += 1; return real.isMarked(...place); },
  };
});

const map = { width: 10, height: 10 };
const one = { width: 1, height: 1 };
const two = { width: 2, height: 2 };
const at = (x: number, y: number, size = one, layer = 'token') => ({ position: { x, y }, size, layer });

/** A number from 0 up to 1, the same ones in every run. */
function numbers(seed: number): () => number {
  let held = seed;
  return () => {
    held = (held * 1103515245 + 12345) % 2 ** 31;
    return held / 2 ** 31;
  };
}

describe('nearestFreePosition', () => {
  it.each([[0, 1], [-2, 1], [0.5, 0.5]])('counts a token stored with the size %p by %p as standing on its square', (width, height) => {
    expect(nearestFreePosition({ x: 5, y: 5 }, one, 'token', map, [at(5, 5, { width, height })])).not.toEqual({ x: 5, y: 5 });
  });

  it('keeps the square asked for when it is free', () => {
    expect(nearestFreePosition({ x: 5, y: 5 }, one, 'token', map, [])).toEqual({ x: 5, y: 5 });
  });

  it('steps to the nearest free square, a side before a corner', () => {
    const got = nearestFreePosition({ x: 5, y: 5 }, one, 'token', map, [at(5, 5)]);
    expect(Math.abs(got.x - 5) + Math.abs(got.y - 5)).toBe(1);
  });

  it('fills the squares around the start before going further out, never twice', () => {
    const placed = [at(5, 5)];
    for (let i = 0; i < 8; i++) {
      const next = nearestFreePosition({ x: 5, y: 5 }, one, 'token', map, placed);
      expect(placed.some((t) => t.position.x === next.x && t.position.y === next.y)).toBe(false);
      expect(Math.max(Math.abs(next.x - 5), Math.abs(next.y - 5))).toBe(1);
      placed.push(at(next.x, next.y));
    }
    const ninth = nearestFreePosition({ x: 5, y: 5 }, one, 'token', map, placed);
    expect(Math.max(Math.abs(ninth.x - 5), Math.abs(ninth.y - 5))).toBe(2);
  });

  it('keeps a large footprint clear of every token it would touch', () => {
    const got = nearestFreePosition({ x: 4, y: 4 }, { width: 2, height: 2 }, 'token', map, [at(5, 5)]);
    const overlaps = got.x < 6 && got.x + 2 > 5 && got.y < 6 && got.y + 2 > 5;
    expect(overlaps).toBe(false);
  });

  it('counts a large token already there as every square it covers', () => {
    const got = nearestFreePosition({ x: 3, y: 3 }, one, 'token', map, [at(2, 2, { width: 3, height: 3 })]);
    expect(got.x >= 5 || got.x < 2 || got.y >= 5 || got.y < 2).toBe(true);
  });

  it('is not blocked by a token on the other layer', () => {
    expect(nearestFreePosition({ x: 5, y: 5 }, one, 'token', map, [at(5, 5, one, 'spirit')])).toEqual({ x: 5, y: 5 });
  });

  it('pulls the start back onto the map first, as a placement does', () => {
    expect(nearestFreePosition({ x: 9, y: 9 }, { width: 2, height: 2 }, 'token', map, [])).toEqual({ x: 8, y: 8 });
  });

  it('stays at the start when no square is free', () => {
    const full = Array.from({ length: 100 }, (_, i) => at(i % 10, Math.floor(i / 10)));
    expect(nearestFreePosition({ x: 3, y: 4 }, one, 'token', map, full)).toEqual({ x: 3, y: 4 });
  });

  // On a map with no grid the start, and the tokens there, may be fractions.
  it('gives a whole square whatever fraction it starts from', () => {
    expect(nearestFreePosition({ x: 3.4, y: 4.6 }, one, 'token', map, [])).toEqual({ x: 3, y: 5 });
    expect(nearestFreePosition({ x: 8.9, y: 8.9 }, { width: 2, height: 2 }, 'token', map, [])).toEqual({ x: 8, y: 8 });
    const full = Array.from({ length: 100 }, (_, i) => at(i % 10, Math.floor(i / 10)));
    expect(nearestFreePosition({ x: 3.4, y: 4.6 }, one, 'token', map, full)).toEqual({ x: 3, y: 5 });
  });

  it('counts a token across two squares as standing on both', () => {
    const across = [at(4.5, 5)];
    for (const square of [{ x: 4, y: 5 }, { x: 5, y: 5 }]) {
      const got = nearestFreePosition(square, one, 'token', map, across);
      expect(got.y !== 5 || got.x + 1 <= 4.5 || got.x >= 5.5).toBe(true);
    }
    expect(nearestFreePosition({ x: 6, y: 5 }, one, 'token', map, across)).toEqual({ x: 6, y: 5 });
  });

  it('is the square the rule gives, whatever the tokens there cover', () => {
    const next = numbers(5);
    const [width, height] = [13, 11];
    let moved = 0;
    for (let round = 0; round < 60; round++) {
      const size = { width: 1 + (round % 4), height: 1 + (Math.floor(round / 4) % 3) };
      const whole = round % 2 === 0;
      const put = (length: number) => (whole ? Math.floor(next() * (length + 2)) - 1 : roundPosition(next() * (length + 2) - 1));
      // Some past the edges, some uneven, and one as wide as an old map may hold.
      const others = Array.from({ length: round / 3 }, (_, i) => at(put(width), put(height), { width: i === 9 ? 1e6 : 1 + Math.floor(next() * 3), height: 1 + Math.floor(next() * 3) }));
      const start = { x: Math.max(0, Math.min(put(width), width - size.width)), y: Math.max(0, Math.min(put(height), height - size.height)) };
      const meets = (from: number, length: number, otherFrom: number, otherLength: number) => from < Math.ceil(otherFrom + otherLength) && from + length > Math.floor(otherFrom);
      const squares = Array.from({ length: width * height }, (_, i) => ({ x: i % width, y: Math.floor(i / width) }))
        .filter(({ x, y }) => x + size.width <= width && y + size.height <= height)
        .filter(({ x, y }) => !others.some((other) => meets(x, size.width, other.position.x, other.size.width) && meets(y, size.height, other.position.y, other.size.height)))
        .map((square) => ({ ...square, far: (square.x - start.x) ** 2 + (square.y - start.y) ** 2 }))
        .sort((a, b) => a.far - b.far || a.y - b.y || a.x - b.x);
      const expected = squares[0] ?? { x: Math.round(start.x), y: Math.round(start.y) };
      const got = nearestFreePosition(start, size, 'token', { width, height }, others);
      expect(got).toEqual({ x: expected.x, y: expected.y });
      if (got.x !== start.x || got.y !== start.y) moved += 1;
    }
    expect(moved).toBeGreaterThan(20);
  });

  // It is asked while the map is locked, and a map may hold tokens stored before sizes had a limit.
  // The new one may stand with its bottom edge on 99 lines. One ten squares wide takes 11 of them, or 10 at the edge, and one far wider all from its own up.
  it.each([
    [10, 10 * (10 + 9 * 11), { x: 91, y: 3 }],
    [1e6, 10 * (99 + 91 + 82 + 73 + 64 + 55 + 46 + 37 + 28 + 19), { x: 3, y: 3 }],
  ])('marks each line a token %i squares wide takes once, however much of it that is', (wide, lines, expected) => {
    const others = Array.from({ length: 100 }, (_, i) => at((i % 10) * 9, Math.floor(i / 10) * 9, { width: wide, height: wide }));
    Object.assign(mockWork, { marked: 0, asked: 0 });
    const got = nearestFreePosition({ x: 3, y: 3 }, two, 'token', { width: 100, height: 100 }, others);
    expect(got).toEqual(expected);
    expect(mockWork.marked).toBe(lines);
    // Each of its places is asked about once at most, and with none free every one is.
    expect(mockWork.asked).toBeGreaterThanOrEqual(wide > 10 ? 99 * 99 : 99);
    expect(mockWork.asked).toBeLessThanOrEqual(99 * 99);
  });

  it('keeps a token larger than the map at the start where another is in its only way', () => {
    expect(nearestFreePosition({ x: 3, y: 3 }, { width: 10, height: 3 }, 'token', { width: 4, height: 4 }, [at(1, 1)])).toEqual({ x: 0, y: 1 });
  });
});

describe('placeWithNoDrop', () => {
  type Point = { x: number; y: number };
  type Size = typeof one;
  type HexMap = { width: number; height: number; gridType: HexLayout };
  type Placed = ReturnType<typeof at>;
  const LINE_APART = Math.sqrt(3) / 2;
  const TO_CORNER = 1 / Math.sqrt(3);
  const between = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
  const sideOf = ({ size }: Placed) => Math.max(size.width, size.height);
  const middleOf = ({ position, size }: Placed) => ({ x: position.x + size.width / 2, y: position.y + size.height / 2 });

  /** A hex near the middle of a map ten by ten, as a token one hex wide on it is stored, and its neighbour to the right or above. */
  const HEX: Record<HexLayout, Point> = { 'hex-rows': { x: 4, y: 5.459 }, 'hex-columns': { x: 3.541, y: 5 } };
  const BESIDE: Record<HexLayout, Point> = { 'hex-rows': { x: 5, y: 5.459 }, 'hex-columns': { x: 3.541, y: 6 } };

  /** The middle of every hex of a map and of those past its edges, worked out from its first: in cells from its bottom left corner. */
  function hexesOf({ width, height, gridType }: HexMap): Point[] {
    const isRows = gridType === 'hex-rows';
    const [along, across] = isRows ? [width, height] : [height, width];
    const found: Point[] = [];
    for (let line = -8; line * LINE_APART < across + 7; line++) {
      for (let place = -7; place < along + 7; place++) {
        const [far, down] = [place + (line % 2 === 0 ? 0.5 : 1), TO_CORNER + line * LINE_APART];
        found.push(isRows ? { x: far, y: height - down } : { x: down, y: height - far });
      }
    }
    return found;
  }

  /** Where a token of a size is stored that is centred on a point, and the size of one as high as it is wide. */
  const aboutPoint = (point: Point, size: Size): Point => ({ x: roundPosition(point.x - size.width / 2), y: roundPosition(point.y - size.height / 2) });
  const square = (side: number): Size => ({ width: side, height: side });

  /** Every point of a map a token of a size may be centred on, whole on the map: a hex's middle, or for one whose longer side is even a corner. */
  function placesFor(hexes: HexMap, size: Size): Point[] {
    const corners = hexes.gridType === 'hex-rows' ? [{ x: 0, y: TO_CORNER }, { x: 0, y: -TO_CORNER }] : [{ x: TO_CORNER, y: 0 }, { x: -TO_CORNER, y: 0 }];
    return hexesOf(hexes)
      .flatMap(({ x, y }) => (Math.max(size.width, size.height) % 2 === 0 ? corners.map((to) => ({ x: x + to.x, y: y + to.y })) : [{ x, y }]))
      .filter((point) => {
        const { x, y } = aboutPoint(point, size);
        return x >= 0 && y >= 0 && x + size.width <= hexes.width && y + size.height <= hexes.height;
      });
  }

  const nearest = (places: Point[], to: Point) => places.reduce((best, place) => (between(place, to) < between(best, to) ? place : best));

  /** The hexes under a token, by its place among `places`: those with their middle nearer than half its longer side. */
  const under = (hexes: Point[], places: Point[], token: Placed) => {
    const stand = nearest(places, middleOf(token));
    return hexes.flatMap((hex, i) => (between(hex, stand) < sideOf(token) / 2 - 1e-6 ? [i] : []));
  };

  /** The place by the rule alone: every one there is tried in turn, against the hexes under each token. */
  function byTheRule(from: Point, size: Size, hexes: HexMap, others: Placed[]): Point {
    const all = hexesOf(hexes);
    const taken = [...new Set(others.flatMap((other) => under(all, placesFor(hexes, other.size), other)))].map((i) => all[i]);
    const side = Math.max(size.width, size.height);
    const isClear = (place: Point) => {
      const { x, y } = aboutPoint(place, size);
      return taken.every((hex) => between(hex, place) >= side / 2 - 1e-6)
        && others.every((other) => between(middleOf(other), middleOf(at(x, y, size))) >= Math.max(side, sideOf(other)) / 2);
    };
    const places = placesFor(hexes, size);
    const start = nearest(places, middleOf(at(from.x, from.y, size)));
    const clear = places.filter(isClear).map((place) => ({ ...aboutPoint(place, size), far: Math.round(1e6 * between(place, start)) }));
    const best = clear.sort((a, b) => a.far - b.far || a.y - b.y || a.x - b.x)[0];
    return best ? { x: best.x, y: best.y } : from;
  }

  it.each(HEX_GRID_TYPES)('keeps the place asked for on a map of %s, fraction and all, while it is free', (gridType) => {
    const hexes = { ...map, gridType };
    const [hex, beside] = [HEX[gridType], BESIDE[gridType]];
    expect(placeWithNoDrop(hex, one, 'token', hexes, [])).toEqual(hex);
    expect(placeWithNoDrop(hex, one, 'token', hexes, [at(beside.x, beside.y), at(2 * hex.x - beside.x, 2 * hex.y - beside.y)])).toEqual(hex);
    expect(placeWithNoDrop(hex, one, 'token', hexes, [at(hex.x, hex.y, one, 'spirit')])).toEqual(hex);
    expect(placeWithNoDrop(hex, one, 'spirit', hexes, [at(hex.x, hex.y)])).toEqual(hex);
    // One between hexes is kept there too.
    expect(placeWithNoDrop({ x: hex.x + 0.3, y: hex.y - 0.2 }, one, 'token', hexes, [at(beside.x, beside.y)])).toEqual({ x: hex.x + 0.3, y: hex.y - 0.2 });
  });

  /** The six hexes about one, the lower row first and then the lower column, by how far each is from it. */
  const about = {
    'hex-rows': [[-0.5, -LINE_APART], [0.5, -LINE_APART], [-1, 0], [1, 0], [-0.5, LINE_APART], [0.5, LINE_APART]],
    'hex-columns': [[0, -1], [-LINE_APART, -0.5], [LINE_APART, -0.5], [-LINE_APART, 0.5], [LINE_APART, 0.5], [0, 1]],
  } as const;

  it.each(HEX_GRID_TYPES)('fills the six hexes about the one asked for on a map of %s, one after another, before any further out', (gridType) => {
    const hexes = { ...map, gridType };
    const hex = HEX[gridType];
    const placed = [at(hex.x, hex.y)];
    for (const [across, up] of about[gridType]) {
      const next = placeWithNoDrop(hex, one, 'token', hexes, placed);
      expect(Math.abs(next.x - hex.x - across)).toBeLessThan(0.0011);
      expect(Math.abs(next.y - hex.y - up)).toBeLessThan(0.0011);
      placed.push(at(next.x, next.y));
    }
    const eighth = placeWithNoDrop(hex, one, 'token', hexes, placed);
    expect(between(eighth, hex)).toBeCloseTo(Math.sqrt(3), 2);
  });

  // Four hexes wide and three to the right: their middles are far enough apart, and hexes between them are under both.
  it.each(HEX_GRID_TYPES)('gives up a place that shares a hex with another token, on a map of %s', (gridType) => {
    const hexes = { width: 16, height: 16, gridType };
    const four = { width: 4, height: 4 };
    const [first] = [...placesFor(hexes, four)].sort((a, b) => between(a, { x: 6, y: 8 }) - between(b, { x: 6, y: 8 }));
    const step = gridType === 'hex-rows' ? { x: 3, y: 0 } : { x: 0, y: 3 };
    const there = at(roundPosition(first.x - 2), roundPosition(first.y - 2), four);
    const asked = { x: roundPosition(first.x + step.x - 2), y: roundPosition(first.y + step.y - 2) };
    const got = placeWithNoDrop(asked, four, 'token', hexes, [there]);
    expect(got).not.toEqual(asked);
    expect(got).toEqual(byTheRule(asked, four, hexes, [there]));
  });

  it.each(HEX_GRID_TYPES)('gives up its place to a token standing partly on it, and goes to a hex, on a map of %s', (gridType) => {
    const hexes = { ...map, gridType };
    const hex = HEX[gridType];
    for (const others of [[at(hex.x - 0.2, hex.y + 0.1)], [at(hex.x - 1, hex.y - 1, { width: 3, height: 3 })], [{ position: hex }]]) {
      const got = placeWithNoDrop(hex, one, 'token', hexes, others);
      expect(got).not.toEqual(hex);
      const stands = placesFor(hexes, one).map((place) => aboutPoint(place, one));
      expect(stands).toContainEqual(got);
    }
  });

  // Seventeen tokens two hexes wide fit there, a hex left between some of them.
  it.each(HEX_GRID_TYPES)('puts as many tokens on a small map of %s as have room, none sharing a hex', (gridType) => {
    const hexes = { width: 8, height: 8, gridType };
    const start = placesFor(hexes, two).map((place) => aboutPoint(place, two)).sort((a, b) => between(a, { x: 3, y: 3 }) - between(b, { x: 3, y: 3 }))[0];
    const placed: Placed[] = [];
    for (let i = 0; i < 40; i++) {
      const place = placeWithNoDrop(start, two, 'token', hexes, placed);
      if (placed.some(({ position }) => position.x === place.x && position.y === place.y)) break;
      placed.push(at(place.x, place.y, two));
    }
    const covered = placed.flatMap((token) => under(hexesOf(hexes), placesFor(hexes, two), token));
    expect(new Set(covered).size).toBe(covered.length);
    expect(placed.length).toBeGreaterThanOrEqual(16);
    expect(byTheRule(start, two, hexes, placed)).toEqual(start);
  });

  it.each(HEX_GRID_TYPES)('finds the one free hex left at the far end of a map of %s', (gridType) => {
    // Two lines of hexes, the second half a hex further along and one shorter.
    const lines = [...Array.from({ length: 40 }, (_, i) => [i, 0.923]), ...Array.from({ length: 39 }, (_, i) => [i + 0.5, 0.057])];
    const long = gridType === 'hex-rows' ? { width: 40, height: 2, gridType } : { width: 2, height: 40, gridType };
    // Across is counted from the top in rows and from the left in columns.
    const placed = lines.map(([along, across]) => (gridType === 'hex-rows' ? at(along, across) : at(roundPosition(1 - across), along)));
    const [last] = placed.splice(39, 1);
    expect(placeWithNoDrop(placed[0].position, one, 'token', long, placed)).toEqual(last.position);
  });

  /** The new tokens it is asked for: of every longer side up to the ten there may be, some as high as wide and some not. */
  const SIZES = [
    [1, 1], [2, 1], [3, 1], [4, 4], [1, 5], [6, 2], [7, 7], [3, 8], [9, 4], [10, 10],
    [1, 2], [2, 2], [3, 3], [2, 4], [5, 5], [6, 6], [2, 7], [8, 8], [9, 9], [10, 1],
    [1, 3], [3, 2], [4, 1], [5, 4], [1, 6], [10, 3],
  ] as const;

  // Half of the tokens there stand on hexes and half between them, as after the map's kind was changed.
  it.each(HEX_GRID_TYPES)('is the place the rule gives on a map of %s, however the tokens there stand', (gridType) => {
    const next = numbers(7);
    const hexes = { width: 16, height: 14, gridType };
    let moved = 0;
    for (const [round, [width, height]] of [...SIZES, ...SIZES].entries()) {
      const put = (size: Size, onHex: boolean) => {
        const free = { x: roundPosition(next() * (hexes.width - size.width)), y: roundPosition(next() * (hexes.height - size.height)) };
        const { x, y } = onHex ? aboutPoint(nearest(placesFor(hexes, size), middleOf(at(free.x, free.y, size))), size) : free;
        return at(x, y, size);
      };
      const asked = put({ width, height }, round % 3 !== 0);
      const others = Array.from({ length: Math.max(width, height) > 6 ? 5 : round % SIZES.length }, (_, i) => put({ width: 1 + Math.floor(next() * 5), height: 1 + Math.floor(next() * 5) }, i % 2 === 0));
      // A small one in the middle of where it is asked for, so that it is not free, and a large one has places left. A little off, or it would be as near to three hexes.
      const { x, y } = aboutPoint(middleOf(asked), one);
      others.push(at(x + 0.07, y - 0.04));
      const got = placeWithNoDrop(asked.position, asked.size, 'token', hexes, others);
      expect(got).toEqual(byTheRule(asked.position, asked.size, hexes, others));
      if (got.x !== asked.position.x || got.y !== asked.position.y) moved += 1;
    }
    expect(moved).toBeGreaterThan(25);
  });

  // A map may hold a token stored before sizes had a limit.
  it.each(HEX_GRID_TYPES.flatMap((gridType) => [11, 12, 14, 16].map((wide) => [gridType, wide] as const)))('is off the ground of a stored token on hexes, on a map of %s, %i hexes wide', (gridType, wide) => {
    const hexes = { width: 40, height: 40, gridType };
    const size = square(wide);
    const stand = nearest(placesFor(hexes, size), { x: 18, y: 18 });
    const { x, y } = aboutPoint(stand, size);
    const there = at(x, y, size);
    for (const side of [1, 2, 3, 4, 7]) {
      const own = square(side);
      const got = placeWithNoDrop(aboutPoint(nearest(placesFor(hexes, own), stand), own), own, 'token', hexes, [there]);
      expect(between(middleOf(at(got.x, got.y, own)), middleOf(there))).toBeGreaterThanOrEqual(wide / 2);
      expect(between(middleOf(at(got.x, got.y, own)), middleOf(there))).toBeLessThan((wide + side) / 2 + 1);
      // No hex of its own is on that ground either.
      const theirs = under(hexesOf(hexes), placesFor(hexes, size), there);
      expect(under(hexesOf(hexes), placesFor(hexes, own), at(got.x, got.y, own)).filter((hex) => theirs.includes(hex))).toEqual([]);
      // And it is kept where it was put.
      expect(placeWithNoDrop(got, own, 'token', hexes, [there])).toEqual(got);
    }
  });

  // Up to eighteen wide, over each other and over the rest.
  it.each(HEX_GRID_TYPES)('is the place the rule gives among tokens stored wider than there may be now, on a map of %s', (gridType) => {
    const next = numbers(5);
    const hexes = { width: 27, height: 25, gridType };
    const put = (size: Size, onHex: boolean) => {
      const free = { x: roundPosition(next() * (hexes.width - size.width)), y: roundPosition(next() * (hexes.height - size.height)) };
      const { x, y } = onHex ? aboutPoint(nearest(placesFor(hexes, size), middleOf(at(free.x, free.y, size))), size) : free;
      return at(x, y, size);
    };
    let moved = 0;
    for (const [round, [width, height]] of SIZES.entries()) {
      const asked = put({ width, height }, true);
      const wide = Array.from({ length: 1 + (round % 3) }, (_, i) => put(i % 2 === 0 ? square(11 + Math.floor(next() * 8)) : { width: 1 + Math.floor(next() * 4), height: 11 + Math.floor(next() * 8) }, i % 2 === 0));
      const others = [...wide, put(square(1 + Math.floor(next() * 4)), false)];
      const got = placeWithNoDrop(asked.position, asked.size, 'token', hexes, others);
      expect(got).toEqual(byTheRule(asked.position, asked.size, hexes, others));
      if (got.x !== asked.position.x || got.y !== asked.position.y) moved += 1;
    }
    expect(moved).toBeGreaterThan(12);
  });

  // It is asked while the map is locked, so a map made to be slow must not be.
  it.each([
    ['hex-rows', 'one place left'],
    ['hex-columns', 'one place left'],
    ['hex-rows', 'none'],
    ['hex-columns', 'none'],
  ] as const)('marks what each token takes once, and asks each place once, on a crowded map of %s with %s', (gridType, left) => {
    const ten = { width: 10, height: 10 };
    const hexes = { width: 150, height: 150, gridType };
    // Tokens ten by ten, too close together for another between them.
    const every = Array.from({ length: 169 }, (_, i) => at(roundPosition((i % 13) * (140 / 12)), roundPosition(Math.floor(i / 13) * (140 / 12)), ten));
    const others = every.filter((_, i) => left === 'none' || i !== 84);
    Object.assign(mockWork, { marked: 0, asked: 0 });
    const got = placeWithNoDrop({ x: 0, y: 0 }, ten, 'token', hexes, others);
    // The gap is about where the one left out stood, in the middle of the map.
    if (left === 'none') expect(got).toEqual({ x: 0, y: 0 });
    else expect(between(got, { x: 70, y: 70 })).toBeLessThan(4);
    // What a token takes is a run on each of 23 lines for either kind of corner, and what it stands on, being between hexes, one on each of 12 or so.
    expect(mockWork.marked).toBeGreaterThanOrEqual(others.length * 2 * 23);
    expect(mockWork.marked).toBeLessThanOrEqual(others.length * 2 * (23 + 12));
    // With none left every place is asked about: 161 lines or so of 140 or so, for either kind.
    expect(mockWork.asked).toBeGreaterThanOrEqual(left === 'none' ? 2 * 161 * 140 : others.length);
    expect(mockWork.asked).toBeLessThanOrEqual(2 * 165 * 144);
  });

  it.each(HEX_GRID_TYPES)('passes over tokens stored far off a map of %s, or too large to be on one', (gridType) => {
    const hexes = { ...map, gridType };
    const hex = HEX[gridType];
    const alone = placeWithNoDrop(hex, one, 'token', hexes, [at(hex.x, hex.y)]);
    const far = [at(1e300, 4), at(-1e300, 4), at(4, 1e300), at(1e16, 5), at(-1e16, 5), at(-1e300, -1e300, { width: 1e299, height: 1 })];
    const got = placeWithNoDrop(hex, one, 'token', hexes, [at(hex.x, hex.y), ...far]);
    // Each is counted from the edge of the map it is nearest to, and none of those is near here.
    expect(got).toEqual(alone);
    expect(placeWithNoDrop(hex, one, 'token', hexes, [at(hex.x, hex.y), at(-1e6, 0, { width: 2e6, height: 10 })])).toEqual(hex);
    expect(placeWithNoDrop(hex, { width: 10, height: 1 }, 'token', { width: 1, height: 1, gridType }, [at(0, 0, { width: 1e300, height: 1e300 })])).toEqual({ x: 0, y: 0 });
  });

  it.each(HEX_GRID_TYPES)('stays where it was asked for on a map of %s with no free hex', (gridType) => {
    const small = { width: 2, height: 2, gridType };
    expect(placeWithNoDrop({ x: 0.5, y: 0.423 }, one, 'token', small, [at(0, 0, two)])).toEqual({ x: 0.5, y: 0.423 });
  });

  it.each(HEX_GRID_TYPES)('is not kept from its place by a token with no place, on a map of %s', (gridType) => {
    const hex = HEX[gridType];
    expect(placeWithNoDrop(hex, one, 'token', { ...map, gridType }, [{ position: { x: hex.x, y: NaN }, size: { width: 9, height: 9 }, layer: 'token' }])).toEqual(hex);
  });

  it.each([...GRID_TYPES.filter((type) => !HEX_GRID_TYPES.some((hexType) => hexType === type)), 'spiral'])(
    'is the nearest free square on a map of the type %s, whatever is asked for', (gridType) => {
      const other = { ...map, gridType };
      expect(placeWithNoDrop({ x: 4, y: 5.077 }, one, 'token', other, [])).toEqual({ x: 4, y: 5 });
      expect(placeWithNoDrop({ x: 4, y: 5 }, one, 'token', other, [at(4, 5)])).toEqual(nearestFreePosition({ x: 4, y: 5 }, one, 'token', other, [at(4, 5)]));
    });
});

// Such a token has its bottom left corner on the map's, whichever way it hangs over, and may still go along the other side.
describe('a token as large as its map along one side, or larger', () => {
  it.each([
    ['square', [9, 2], 3, [[3, 0], [6, 0]]],
    ['none', [9, 2], 3, [[3, 0], [6, 0]]],
    ['square', [2, 9], 3, [[0, 3], [0, 6]]],
    ['none', [2, 9], 3, [[0, 3], [0, 6]]],
    ['hex-rows', [9, 2], 3, [[3, 0], [6, 0]]],
    ['hex-rows', [11, 3], 4, [[3.5, 0], [7, 0]]],
    ['hex-rows', [9, 3], 3, [[3.5, 0]]],
    ['hex-rows', [4, 1], 1, [[1, 0], [2, 0], [3, 0]]],
    ['hex-columns', [3, 9], 4, [[0, 3.5]]],
    ['hex-columns', [2, 7], 3, [[0, 3.5]]],
    ['hex-columns', [1, 4], 1, [[0, 1], [0, 2], [0, 3]]],
  ] as const)('goes to the nearest free place, on a map of the type %s of %j at size %i', (gridType, [width, height], side, places) => {
    const larger = { width, height, gridType };
    const size = { width: side, height: side };
    for (const place of [placeKeptClear, placeWithNoDrop]) {
      const placed = [at(0, 0, size)];
      for (const [x, y] of places) {
        const got = place({ x: 0, y: 0 }, size, 'token', larger, placed);
        expect(got).toEqual({ x, y });
        placed.push(at(got.x, got.y, size));
      }
      // With no other left it stays where it was asked for.
      expect(place({ x: 0, y: 0 }, size, 'token', larger, placed)).toEqual({ x: 0, y: 0 });
    }
  });
});

describe('placeKeptClear with no grid', () => {
  it('finds the one free place against the edges of the map, whatever the fraction asked for', () => {
    const cells = { width: 4, height: 3, gridType: 'none' };
    const asked = { x: 2.96, y: 1.93 };
    const everywhereElse = Array.from({ length: 11 }, (_, i) => at((i + 1) % 4, Math.floor((i + 1) / 4)));
    expect(placeKeptClear(asked, one, 'token', cells, everywhereElse)).toEqual({ x: 0, y: 0 });
  });
});

describe('numberedName', () => {
  it('leaves a name the map does not have', () => {
    expect(numberedName('Goblin', ['Wolf', 'Goblin 2'])).toBe('Goblin');
  });

  it('numbers from 2, and from the next free number', () => {
    expect(numberedName('Goblin', ['Goblin'])).toBe('Goblin 2');
    expect(numberedName('Goblin', ['Goblin', 'Goblin 2'])).toBe('Goblin 3');
    expect(numberedName('Goblin', ['Goblin', 'Goblin 3'])).toBe('Goblin 2');
  });

  it('reads case and the spaces around a name as the same name', () => {
    expect(numberedName('goblin', [' Goblin '])).toBe('goblin 2');
  });

  it('numbers a numbered name on from its own name', () => {
    expect(numberedName('Goblin 2', ['Goblin', 'Goblin 2'])).toBe('Goblin 3');
  });

  it('keeps the name within 200 characters', () => {
    const long = 'x'.repeat(200);
    const got = numberedName(long, [long]);
    expect(got).toHaveLength(200);
    expect(got.endsWith(' 2')).toBe(true);
  });
});
