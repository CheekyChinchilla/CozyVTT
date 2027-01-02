/**
 * Where a map's picture is drawn, and where an edit takes a point of it.
 *
 * The page draws the picture by the same rule: from 0 where an offset is 0
 * and otherwise from `(imageCellSize - offset) * gridSize / imageCellSize`,
 * with the √3 cells hexes repeat in for the one on that side of a hex map,
 * at `gridSize / imageCellSize` of its own size, or stretched across the map
 * where there is no cell size. `drawnAt` below writes it out on its own.
 */

import { cellsKept, lightMoved, movedASquare, moves, needsPictureSize, pictureMove, pictureStart, wallMoved, type PictureMove, type PicturedMap } from '../picturePlacement';
import type { WallSegment } from '../../types/walls';

const map = (width: number, height: number, gridSize: number, imageCellSize: number | null = null, imageOffsetX = 0, imageOffsetY = 0, gridType = 'square'): PicturedMap =>
  ({ gridType, width, height, gridSize, imageCellSize, imageOffsetX, imageOffsetY });

/** Where the point `px`, `py` of a picture is drawn on a map, in map pixels. */
function drawnAt(m: PicturedMap, picture: { width: number; height: number }, [px, py]: [number, number]): [number, number] {
  const { imageCellSize: cell } = m;
  if (cell === null) return [(px / picture.width) * m.width * m.gridSize, (py / picture.height) * m.height * m.gridSize];
  const scale = m.gridSize / cell;
  const start = (offset: number, repeat: number) => (offset > 0 ? (repeat * cell - offset) * scale : 0);
  return [
    start(m.imageOffsetX, m.gridType === 'hex-columns' ? Math.sqrt(3) : 1) + px * scale,
    start(m.imageOffsetY, m.gridType === 'hex-rows' ? Math.sqrt(3) : 1) + py * scale,
  ];
}

describe('where a lined-up picture starts', () => {
  it.each([
    ['no offset', map(20, 10, 70, 70.4), 0, 0],
    ['part of a cell first', map(36, 25, 112, 112, 26), 86, 0],
    ['the same, drawn at half the size', map(36, 25, 56, 112, 26), 43, 0],
    ['a cell of a fraction of a pixel', map(22, 13, 70, 70.4, 26), 44.1477, 0],
    ['from its top too', map(20, 10, 70, 70, 26, 60), 44, 10],
    ['stretched', map(20, 10, 70), 0, 0],
    ['part of a hex first, its rows repeating every √3 cells down', map(20, 10, 70, 70, 26, 60, 'hex-rows'), 44, 61.2436],
    ['more than a cell into the picture', map(20, 10, 70, 70, 105, 26, 'hex-columns'), 16.2436, 44],
    ['hexes from its corner', map(20, 10, 70, 70, 0, 0, 'hex-rows'), 0, 0],
    ['no grid', map(20, 10, 70, 70, 26, 60, 'none'), 44, 10],
    ['a kind this version does not know, as squares', map(20, 10, 70, 70, 26, 60, 'triangles'), 44, 10],
  ])('%s', (_what, m, x, y) => {
    expect(pictureStart(m, 'x')).toBeCloseTo(x, 4);
    expect(pictureStart(m, 'y')).toBeCloseTo(y, 4);
  });
});

describe('an edit that draws the picture elsewhere', () => {
  const picture = { width: 1464, height: 845 };
  const placements: [string, PicturedMap][] = [
    ['stretched', map(20, 12, 50)],
    ['stretched over another size', map(31, 9, 64)],
    ['lined up', map(22, 13, 70, 70.4, 26)],
    ['lined up at another size', map(40, 40, 35, 33.33, 5.5, 33.32)],
    ['lined up with rows of hexes', map(22, 13, 70, 70.4, 26, 100, 'hex-rows')],
    ['lined up with columns of hexes', map(24, 13, 70, 70.4, 121, 26, 'hex-columns')],
  ];
  const pairs = placements.flatMap(([from, before]) => placements.map(([to, after]) => [from, to, before, after] as const));

  it.each(pairs)('takes each point of it to where that point is drawn: %s, then %s', (_from, _to, before, after) => {
    const move = pictureMove(before, after, picture);
    for (const point of [[0, 0], [1464, 845], [26, 700], [900.5, 3]] as [number, number][]) {
      const [x, y] = drawnAt(before, picture, point);
      const [toX, toY] = drawnAt(after, picture, point);
      expect(x * move.x.by + move.x.plus).toBeCloseTo(toX, 6);
      expect(y * move.y.by + move.y.plus).toBeCloseTo(toY, 6);
    }
  });

  it.each(placements)('is no move at all where the placement stays: %s', (_what, m) => {
    expect(moves(pictureMove(m, { ...m }, null))).toBe(false);
  });

  // Every resize before the fields were there moved walls by this fraction.
  it('scales a stretched picture by its two sizes alone', () => {
    const [before, after] = [map(35, 24, 112), map(33, 7, 49)];
    expect(pictureMove(before, after, null)).toEqual({ x: { by: (33 * 49) / (35 * 112), plus: 0 }, y: { by: (7 * 49) / (24 * 112), plus: 0 } });
  });

  it('needs the picture\'s size only between the two ways of drawing it, and keeps the cells without it', () => {
    const [stretched, lined] = [map(20, 12, 50), map(22, 13, 70, 70.4, 26)];
    expect([needsPictureSize(stretched, lined), needsPictureSize(lined, stretched)]).toEqual([true, true]);
    expect([needsPictureSize(stretched, stretched), needsPictureSize(lined, lined)]).toEqual([false, false]);
    expect(pictureMove(stretched, lined, null)).toEqual(cellsKept(stretched, lined));
    expect(cellsKept(stretched, lined)).toEqual({ x: { by: 1.4, plus: 0 }, y: { by: 1.4, plus: 0 } });
  });
});

// The box is 100 pixels past each edge of a map of 1000 by 500.
describe('a wall an edit moves', () => {
  const box = { minX: -100, minY: -100, maxX: 1100, maxY: 600 };
  const twice: PictureMove = { x: { by: 2, plus: 0 }, y: { by: 2, plus: 0 } };
  const across: PictureMove = { x: { by: 10, plus: 0 }, y: { by: 1, plus: 0 } };
  type Ends = [number, number, number, number];
  const wall = ([x1, y1, x2, y2]: Ends): WallSegment => ({ id: 'w', type: 'wall', x1, y1, x2, y2 });
  const moved = (ends: Ends, move: PictureMove): Ends => {
    const { x1, y1, x2, y2 } = wallMoved(wall(ends), move, box);
    return [x1, y1, x2, y2];
  };

  it.each<[string, Ends, PictureMove, Ends]>([
    ['goes with the picture, to whole pixels', [10.2, 20, 100, 200.3], twice, [20, 40, 200, 401]],
    ['with an end past the box is shortened along its line', [0, 0, 1000, 500], twice, [0, 0, 1100, 550]],
    ['is shortened at its first end the same', [1000, 500, 0, 0], twice, [1100, 550, 0, 0]],
    ['with both ends past it is shortened at both', [-500, 125, 1000, 125], twice, [-100, 250, 1100, 250]],
    ['is shortened where it leaves the box, the nearer side first', [0, 0, 500, 1000], twice, [0, 0, 300, 600]],
    ['no part of which is in the box goes where the picture takes it', [-500, 50, 250, -750], twice, [-1000, 100, 500, -1500]],
    ['has no bound on a side that nothing moves along', [10, 9000, 20, 100.5], across, [100, 9000, 200, 100.5]],
    ['is shortened off that side too, where the other takes it out', [10, 0, 210, 200], across, [100, 0, 1100, 100]],
    ['along an edge of the box stays on it', [-50, 0, -50, 100], twice, [-100, 0, -100, 200]],
  ])('%s', (_what, ends, move, to) => {
    expect(moved(ends, move)).toEqual(to);
  });

  it('that gives no number for an end moves by the others, and keeps that one as it is stored', () => {
    const stored = { ...wall([0, 0, 0, 0]), x1: '900' as unknown, y1: 'a' as unknown, x2: null as unknown, y2: 30 } as WallSegment;
    expect(wallMoved(stored, twice, box)).toEqual({ ...stored, x1: 1800, x2: 0, y2: 60 });
  });

  it('is never moved to a number that cannot be stored', () => {
    for (const end of moved([1e308, 1e308, 1.1e308, -1e308], twice)) expect(Number.isSafeInteger(end)).toBe(true);
  });

  // The wall as it would be with no box, and as it is with one, are the same
  // line across the map, to the pixel each end is rounded to.
  it('crosses the map along the same line, however far out its ends are', () => {
    let seed = 7;
    const random = (from: number, to: number) => {
      seed = (seed * 48271) % 2147483647;
      return from + (seed / 2147483647) * (to - from);
    };
    const nowhere = { minX: -Infinity, minY: -Infinity, maxX: Infinity, maxY: Infinity };
    const onMap = ([x, y]: number[]) => x >= 0 && x <= 1000 && y >= 0 && y <= 500;
    const along = (w: WallSegment, t: number) => [w.x1 + (w.x2 - w.x1) * t, w.y1 + (w.y2 - w.y1) * t];
    const distance = ([x, y]: number[], w: WallSegment) => {
      const [dx, dy] = [w.x2 - w.x1, w.y2 - w.y1];
      const t = Math.min(Math.max(((x - w.x1) * dx + (y - w.y1) * dy) / (dx * dx + dy * dy || 1), 0), 1);
      return Math.hypot(x - w.x1 - dx * t, y - w.y1 - dy * t);
    };
    let shortened = 0;
    for (let i = 0; i < 2000; i++) {
      const move: PictureMove = {
        x: { by: random(0.2, 12), plus: random(-300, 300) },
        y: i % 4 === 0 ? { by: 1, plus: 0 } : { by: random(0.2, 12), plus: random(-300, 300) },
      };
      const reach = 10 ** random(2, 5);
      const from = wall([random(-reach, reach), random(-reach, reach), random(-reach, reach), random(-reach, reach)]);
      const [free, held] = [wallMoved(from, move, nowhere), wallMoved(from, move, box)];
      if (free.x1 !== held.x1 || free.x2 !== held.x2 || free.y1 !== held.y1 || free.y2 !== held.y2) shortened++;
      for (const [one, other] of [[free, held], [held, free]]) {
        for (let step = 0; step <= 400; step++) {
          const point = along(one, step / 400);
          if (onMap(point)) expect(distance(point, other)).toBeLessThan(1.5);
        }
      }
    }
    expect(shortened).toBeGreaterThan(200);
  });
});

describe('whether an edit moves the picture by a square or more', () => {
  const picture = { width: 1400, height: 700 };
  const square = (over: Partial<PicturedMap> = {}) => ({ ...map(20, 10, 70, 70), ...over });

  it.each<[string, PicturedMap, PicturedMap, boolean]>([
    ['the same placement', square(), square(), false],
    ['another grid size alone, which draws the same squares larger', square(), square({ gridSize: 140 }), false],
    ['an offset, which always moves it by less', square(), square({ imageOffsetX: 0.01, imageOffsetY: 0.01 }), false],
    ['its far edge by just under a square', square(), square({ imageCellSize: 66.67 }), false],
    ['its far edge by just over one', square(), square({ imageCellSize: 66.66 }), true],
    ['its far edge by one exactly', map(2, 1, 70, 700), map(2, 1, 70, 1400), true],
    ['its lower edge alone, by one', map(20, 9, 70), map(20, 9, 70, 70), true],
    ['both its edges, each by less', square({ imageCellSize: 100 }), square({ imageCellSize: 104, imageOffsetX: 1 }), false],
    ['from stretched, to where it already was', map(20, 10, 70), square(), false],
    ['from stretched, a square in', map(21, 10, 70), square({ width: 21 }), true],
    ['back to stretched', square({ width: 21 }), map(21, 10, 70), true],
    ['stretched over another number of squares', map(20, 10, 70), map(21, 10, 70), true],
  ])('%s', (_what, before, after, moved) => {
    expect(movedASquare(before, after, picture)).toBe(moved);
    expect(movedASquare(after, before, picture)).toBe(moved);
  });

  // Hexes repeat every √3 cells on one side, so there an offset may move the picture by more than a square.
  it.each<[string, PicturedMap, PicturedMap, boolean]>([
    ['the first offset there is, on the side hexes repeat in √3 cells', square({ gridType: 'hex-rows' }), square({ gridType: 'hex-rows', imageOffsetY: 0.01 }), true],
    ['the same on the other side', square({ gridType: 'hex-rows' }), square({ gridType: 'hex-rows', imageOffsetX: 0.01 }), false],
    ['an offset a cell and more longer', square({ gridType: 'hex-columns', imageOffsetX: 10 }), square({ gridType: 'hex-columns', imageOffsetX: 80 }), true],
    ['one a little less than a cell longer', square({ gridType: 'hex-columns', imageOffsetX: 10 }), square({ gridType: 'hex-columns', imageOffsetX: 79.99 }), false],
    ['another kind of grid alone', square({ imageOffsetX: 26, imageOffsetY: 26 }), square({ gridType: 'hex-rows', imageOffsetX: 26, imageOffsetY: 26 }), false],
  ])('on hexes, %s', (_what, before, after, moved) => {
    expect(movedASquare(before, after, null)).toBe(moved);
    expect(movedASquare(after, before, null)).toBe(moved);
  });

  // 582 / 17.46 is one more than 582 / 18, and comes out a hair less.
  it('counts a move of one square that the arithmetic puts just under it', () => {
    expect(582 / 17.46 - 582 / 18).toBeLessThan(1);
    expect(movedASquare(map(33, 2, 70, 18), map(33, 2, 70, 17.46), { width: 582, height: 20 })).toBe(true);
  });

  it('says it does where nobody knows how large the picture is and that decides it', () => {
    expect(movedASquare(square(), square({ imageCellSize: 70.01 }), null)).toBe(true);
    expect(movedASquare(square(), map(20, 10, 70), null)).toBe(true);
    expect(movedASquare(square(), square({ imageOffsetX: 69.99 }), null)).toBe(false);
    expect(movedASquare(map(20, 10, 70), map(20, 10, 70), null)).toBe(false);
  });
});

describe('a light an edit moves', () => {
  const box = { minX: -100, minY: -100, maxX: 1100, maxY: 600 };
  const light = (x: number, y: number) => ({ id: 'l', x, y, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true });

  it('goes with the picture and keeps its radii, and one past the box stops at its edge', () => {
    const twice: PictureMove = { x: { by: 2, plus: 1 }, y: { by: 2, plus: 0 } };
    expect(lightMoved(light(10.3, 20), twice, box)).toEqual(light(22, 40));
    expect(lightMoved(light(-900, 900), twice, box)).toEqual(light(-100, 600));
  });

  it('stays where it is on a side that nothing moves along', () => {
    expect(lightMoved(light(9000.5, 20), { x: { by: 1, plus: 0 }, y: { by: 2, plus: 0 } }, box)).toEqual(light(9000.5, 40));
  });
});
