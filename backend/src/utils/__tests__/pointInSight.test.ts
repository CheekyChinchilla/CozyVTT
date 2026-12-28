/**
 * isPointInSight answers as isPointVisible does, for every point and polygon,
 * whatever it knows of the polygon from the points before: it decides which
 * tokens and lights a player is sent, and their browser draws by the other.
 */
import { outlineOf } from '../outline';
import { isPointInSight } from '../pointInSight';
import { computeVisibility, isPointVisible, type Point, type VisibilityPolygon } from '../raycasting';

/** The same numbers in every run. */
function numbersFrom(seed: number): () => number {
  let at = seed;
  return () => {
    at = (at * 48271) % 2147483647;
    return at / 2147483647;
  };
}

const polygonOf = (points: Point[]): VisibilityPolygon => ({ points });

/** Points all over a polygon and round it, and some at the height of its corners and on them, where a side's end counts for one of its two sides. */
function pointsToAsk({ points }: VisibilityPolygon, random: () => number): Point[] {
  const [xs, ys] = [points.map(({ x }) => x), points.map(({ y }) => y)];
  const span = (of: number[]) => {
    const [from, to] = [Math.min(...of), Math.max(...of)];
    return () => from - 10 + random() * (to - from + 20);
  };
  const [x, y] = [span(xs), span(ys)];
  const corner = () => points[Math.floor(random() * points.length)];
  return [
    ...Array.from({ length: 200 }, () => ({ x: x(), y: y() })),
    ...Array.from({ length: 100 }, () => ({ x: x(), y: corner().y })),
    ...Array.from({ length: 50 }, corner),
  ];
}

function expectTheSame(polygon: VisibilityPolygon, asked: Point[]) {
  const outline = outlineOf(polygon);
  expect(asked.map((at) => isPointInSight(at, outline))).toEqual(asked.map((at) => isPointVisible(at, polygon)));
}

describe('a point asked of a polygon that is asked about many', () => {
  it.each([3, 40, 255, 256, 257, 3000])('is in one of %i corners that cross each other when it is by going round them all', (corners) => {
    const random = numbersFrom(corners);
    const polygon = polygonOf(Array.from({ length: corners }, () => ({ x: random() * 1000, y: random() * 1000 })));
    expectTheSame(polygon, pointsToAsk(polygon, random));
  });

  it('is in what a token looks out on past thousands of walls when it is by going round it', () => {
    const random = numbersFrom(7);
    const side = 5000;
    const walls = Array.from({ length: 2000 }, (_, i) => {
      const [x1, y1, turn] = [random() * side, random() * side, random() * Math.PI];
      return { id: `w${i}`, x1, y1, x2: x1 + Math.cos(turn) * 120, y2: y1 + Math.sin(turn) * 120, type: 'wall' as const };
    });
    const polygon = computeVisibility({ x: 2503, y: 2507 }, walls, side, side, 0);
    expect(polygon.points.length).toBeGreaterThan(256);
    const asked = pointsToAsk(polygon, random);
    expect(new Set(asked.map((at) => isPointVisible(at, polygon))).size).toBe(2);
    expectTheSame(polygon, asked);
  });

  it('is in one whose sides nearly all run its whole height when it is by going round it', () => {
    const polygon = polygonOf(Array.from({ length: 2000 }, (_, i) => ({ x: i, y: i % 2 === 0 ? 0 : 1000 })));
    expectTheSame(polygon, pointsToAsk(polygon, numbersFrom(3)));
  });

  it('is in one with no height, or with corners that share a few heights, when it is by going round it', () => {
    const flat = polygonOf(Array.from({ length: 300 }, (_, i) => ({ x: i, y: 5 })));
    const stairs = polygonOf([
      ...Array.from({ length: 300 }, (_, i) => ({ x: i * 2, y: Math.floor(i / 50) * 10 })),
      { x: 600, y: 200 }, { x: 0, y: 200 },
    ]);
    for (const polygon of [flat, stairs]) expectTheSame(polygon, pointsToAsk(polygon, numbersFrom(5)));
  });

  it('is in no polygon when it has no place', () => {
    const polygon = polygonOf(Array.from({ length: 400 }, (_, i) => ({
      x: 500 + Math.cos((i / 400) * 2 * Math.PI) * 400, y: 500 + Math.sin((i / 400) * 2 * Math.PI) * 400,
    })));
    const outline = outlineOf(polygon);
    expect(isPointInSight({ x: 500, y: 500 }, outline)).toBe(true);
    const nowhere = [{ x: NaN, y: 500 }, { x: 500, y: NaN }, { x: Infinity, y: 500 }, { x: 500, y: -Infinity }];
    expect(nowhere.map((at) => isPointInSight(at, outline))).toEqual([false, false, false, false]);
    expectTheSame(polygon, nowhere);
  });

  it('is asked of the few sides that pass its height, and not of every one', () => {
    const { x, y } = outlineOf(polygonOf(Array.from({ length: 20_000 }, (_, i) => ({
      x: 500 + Math.cos((i / 20_000) * 2 * Math.PI) * 400, y: 500 + Math.sin((i / 20_000) * 2 * Math.PI) * 400,
    }))));
    let read = 0;
    const counted = new Proxy(y, {
      get(ys, key) {
        if (typeof key === 'string' && /^\d+$/.test(key)) read += 1;
        const value: unknown = Reflect.get(ys, key, ys);
        return typeof value === 'function' ? value.bind(ys) : value;
      },
    });
    const outline = { x, y: counted };
    isPointInSight({ x: 500, y: 510 }, outline);
    read = 0;
    for (let i = 0; i < 100; i += 1) isPointInSight({ x: 300 + i, y: 450 + i }, outline);
    expect(read).toBeGreaterThan(0);
    expect(read).toBeLessThan(100 * 4 * 200);
  });
});
