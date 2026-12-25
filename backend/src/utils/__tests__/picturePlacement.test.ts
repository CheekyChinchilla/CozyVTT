/**
 * Where a map's picture is drawn, and where an edit takes a point of it.
 *
 * The page draws the picture by the same rule: from 0 where an offset is 0
 * and otherwise from `(imageCellSize - offset) * gridSize / imageCellSize`,
 * at `gridSize / imageCellSize` of its own size, or stretched across the map
 * where there is no cell size. `drawnAt` below writes it out on its own.
 */

import { cellsKept, moves, needsPictureSize, pictureMove, pictureStart, type PicturedMap } from '../picturePlacement';

const map = (width: number, height: number, gridSize: number, imageCellSize: number | null = null, imageOffsetX = 0, imageOffsetY = 0): PicturedMap =>
  ({ width, height, gridSize, imageCellSize, imageOffsetX, imageOffsetY });

/** Where the point `px`, `py` of a picture is drawn on a map, in map pixels. */
function drawnAt(m: PicturedMap, picture: { width: number; height: number }, [px, py]: [number, number]): [number, number] {
  const { imageCellSize: cell } = m;
  if (cell === null) return [(px / picture.width) * m.width * m.gridSize, (py / picture.height) * m.height * m.gridSize];
  const scale = m.gridSize / cell;
  const start = (offset: number) => (offset > 0 ? (cell - offset) * scale : 0);
  return [start(m.imageOffsetX) + px * scale, start(m.imageOffsetY) + py * scale];
}

describe('where a lined-up picture starts', () => {
  it.each([
    ['no offset', map(20, 10, 70, 70.4), 0, 0],
    ['part of a cell first', map(36, 25, 112, 112, 26), 86, 0],
    ['the same, drawn at half the size', map(36, 25, 56, 112, 26), 43, 0],
    ['a cell of a fraction of a pixel', map(22, 13, 70, 70.4, 26), 44.1477, 0],
    ['from its top too', map(20, 10, 70, 70, 26, 60), 44, 10],
    ['stretched', map(20, 10, 70), 0, 0],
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
