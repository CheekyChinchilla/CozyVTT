/**
 * Where a map's picture is drawn, and where a point of the picture goes when
 * an edit moves it under the grid.
 *
 * With no `imageCellSize` the picture is stretched across the whole map.
 * With one it is drawn at its own shape, each cell over that many of its
 * pixels, its first whole cell on a line of the grid: where an offset is
 * above 0, the part of a cell before it takes a column, or a row, of its own.
 * On hexes that is up to one repeat of them (GRID_REPEAT).
 *
 * Every point here counts from the map's top left corner, down the page.
 */

import type { LightSource, WallSegment } from '../types/walls';
import { MAP_LIMITS } from '../validators/mapLimits';
import type { PicturePlacement, Region } from '../validators/maps';
import type { Token } from '../websocket/shared';
import { GRID_REPEAT, gridTypeOf } from './rules/mapGrid';
import { coordinateAsRead, wallEnds, type WallEnds } from './storedGeometry';
import { placeOf, sizeInCells } from './tokenCentre';

/** What decides where a map's picture is drawn. A `gridSize` of 1 gives every length in cells. */
export interface PicturedMap extends PicturePlacement {
  /** As the map's row holds it. */
  gridType: string;
  width: number;
  height: number;
  gridSize: number;
}

/** A picture's size as it is shown, in its own pixels (pictureSize in utils/pictureLimits.ts). */
export interface PictureSize { width: number; height: number }

/** Where a point goes along one side: to `p * by + plus`. */
interface SideMove { by: number; plus: number }
export interface PictureMove { x: SideMove; y: SideMove }

const SIDES = {
  x: { cells: 'width', offset: 'imageOffsetX' },
  y: { cells: 'height', offset: 'imageOffsetY' },
} as const;

/** How far from the map's corner its picture's corner is drawn, along one side. */
export function pictureStart(map: PicturedMap, side: 'x' | 'y'): number {
  const { gridSize, imageCellSize: cell } = map;
  const offset = map[SIDES[side].offset];
  return cell === null || offset === 0 ? 0 : ((GRID_REPEAT[gridTypeOf(map.gridType)][side] * cell - offset) * gridSize) / cell;
}

/**
 * How many of a square map's squares it takes to hold all of a side of its picture:
 * one for the part of a square before the first whole one, and one for what
 * is left at the far end unless that is less than a pixel of the picture.
 * The map forms work a map's size out the same way (frontend/src/utils/mapSize.ts).
 */
export function squaresToHold(pixels: number, cellSize: number, offset: number): number {
  const before = offset > 0 ? 1 : 0;
  const after = Math.max(0, Math.floor((pixels - offset - 1) / cellSize) + 1);
  return Math.max(MAP_LIMITS.minSide, before + after);
}

/** Whether where a point goes depends on the picture's own size: it is stretched before the edit or after it, and not both. */
export function needsPictureSize(before: PicturePlacement, after: PicturePlacement): boolean {
  return (before.imageCellSize === null) !== (after.imageCellSize === null);
}

/** The move of an edit that leaves everything on its cells: a new grid size alone changes where a cell is drawn. */
export function cellsKept(before: PicturedMap, after: PicturedMap): PictureMove {
  const side = { by: after.gridSize / before.gridSize, plus: 0 };
  return { x: side, y: side };
}

/**
 * Where an edit takes each point of the picture. `picture` is asked for only
 * where needsPictureSize says so; with none there, nobody can say where a
 * point goes, and everything stays on its cells.
 *
 * Each factor is one fraction, so a placement sent back as it is stored is a
 * move of exactly nothing.
 */
export function pictureMove(before: PicturedMap, after: PicturedMap, picture: PictureSize | null): PictureMove {
  if (needsPictureSize(before, after) && !picture) return cellsKept(before, after);
  const along = (side: 'x' | 'y'): SideMove => {
    const { cells } = SIDES[side];
    // So many of the map's pixels over so many of the picture's. Stretched
    // both times, the picture's own number is the same and drops out.
    const drawn = (map: PicturedMap) => (map.imageCellSize === null ? map[cells] * map.gridSize : map.gridSize);
    const over = (map: PicturedMap) => map.imageCellSize ?? picture?.[cells] ?? 1;
    const by = (drawn(after) * over(before)) / (drawn(before) * over(after));
    return { by, plus: pictureStart(after, side) - pictureStart(before, side) * by };
  };
  return { x: along('x'), y: along('y') };
}

/** Whether nothing moves along a side. */
export const isStill = ({ by, plus }: SideMove): boolean => by === 1 && plus === 0;

/** Whether a move moves anything. */
export function moves({ x, y }: PictureMove): boolean {
  return !isStill(x) || !isStill(y);
}

/** How far from one square a move of one may come out, worked out in fractions. */
const NEARLY = 1e-6;

/** Where a picture's two edges along one side are drawn, in squares of the map. */
function edgesInSquares(map: PicturedMap, picture: PictureSize, side: 'x' | 'y'): [number, number] {
  const { cells } = SIDES[side];
  const start = pictureStart({ ...map, gridSize: 1 }, side);
  return [start, start + (map.imageCellSize === null ? map[cells] : picture[cells] / map.imageCellSize)];
}

/**
 * Whether an edit moves any corner of the picture by a square or more, across
 * or down. The squares revealed and explored are the grid's, so over a
 * picture moved that far they show other places than the ones they were
 * revealed for, and the edit starts them again. A new grid size alone moves
 * nothing: each corner is counted in the squares of its own time.
 *
 * With no `picture`, a new cell size is taken to move it that far, since
 * nobody can say it does not. The page asks the same before it saves
 * (frontend/src/components/campaign/map/picturePlacement.ts).
 */
export function movedASquare(before: PicturedMap, after: PicturedMap, picture: PictureSize | null): boolean {
  if (!picture && before.imageCellSize !== after.imageCellSize) return true;
  // At one cell size any picture gives the same answer: both edges move alike.
  const size = picture ?? { width: 1, height: 1 };
  return (['x', 'y'] as const).some((side) => {
    const to = edgesInSquares(after, size, side);
    return edgesInSquares(before, size, side).some((from, edge) => Math.abs(to[edge] - from) >= 1 - NEARLY);
  });
}

/** The furthest out a coordinate is moved where no box holds it: as far as whole pixels are exact. */
const FURTHEST = Number.MAX_SAFE_INTEGER;

/**
 * One stored coordinate moved, to a whole pixel from `min` to `max`, read as
 * sight reads it (storedNumber). One on a side nothing moves along, or that
 * gives no number, stays as it is stored.
 */
function coordinateMoved(stored: number, side: SideMove, min = -FURTHEST, max = FURTHEST): number {
  const at = coordinateAsRead(stored);
  if (isStill(side) || !Number.isFinite(at)) return stored;
  return Math.min(Math.max(Math.round(at * side.by + side.plus), min), max);
}

/** A stored light where `move` takes it, kept inside `region`. Its radii are in cells and stay. */
export function lightMoved(light: LightSource, { x, y }: PictureMove, region: Region): LightSource {
  return { ...light, x: coordinateMoved(light.x, x, region.minX, region.maxX), y: coordinateMoved(light.y, y, region.minY, region.maxY) };
}

/**
 * The part of a wall that `move` leaves inside `region`, as how far along the
 * wall it starts and ends, 0 to 1; null where no part is. A side nothing
 * moves along has no bound.
 */
function partInside(ends: WallEnds, move: PictureMove, region: Region): [number, number] | null {
  let [from, to] = [0, 1];
  const sides: [SideMove, number, number, number, number][] = [
    [move.x, ends.x1, ends.x2, region.minX, region.maxX],
    [move.y, ends.y1, ends.y2, region.minY, region.maxY],
  ];
  for (const [side, first, second, min, max] of sides) {
    if (isStill(side)) continue;
    const start = first * side.by + side.plus;
    const length = (second - first) * side.by;
    if (length === 0) {
      if (start < min || start > max) return null;
      continue;
    }
    const [enters, leaves] = length > 0 ? [min, max] : [max, min];
    from = Math.max(from, (enters - start) / length);
    to = Math.min(to, (leaves - start) / length);
  }
  return from < to ? [from, to] : null;
}

/**
 * A stored wall where `move` takes it. One that reaches out of `region` is
 * shortened along its own line to end there: brought in side by side, its
 * end would leave that line, and the wall would cross the map somewhere
 * else. One no part of which is inside it is nowhere near the map, and goes
 * where the move takes it.
 */
export function wallMoved(wall: WallSegment, move: PictureMove, region: Region): WallSegment {
  const moved = {
    ...wall,
    x1: coordinateMoved(wall.x1, move.x), y1: coordinateMoved(wall.y1, move.y),
    x2: coordinateMoved(wall.x2, move.x), y2: coordinateMoved(wall.y2, move.y),
  };
  const ends = wallEnds(wall);
  const inside = ends && partInside(ends, move, region);
  if (!inside) return moved;
  const at = (along: number) => ({
    x: Math.round((ends.x1 + (ends.x2 - ends.x1) * along) * move.x.by + move.x.plus),
    y: Math.round((ends.y1 + (ends.y2 - ends.y1) * along) * move.y.by + move.y.plus),
  });
  const [from, to] = inside;
  if (from > 0) ({ x: moved.x1, y: moved.y1 } = at(from));
  if (to < 1) ({ x: moved.x2, y: moved.y2 } = at(to));
  return moved;
}

/**
 * A token whose centre has gone where `move` takes it, `move` being in
 * cells; tokenOnMap then puts it where the map takes a token. Its position
 * counts from the bottom of a map `before` cells tall, and then of one
 * `after` tall. A centre past the map's edge is brought to it, so no stored
 * position can come out as a number too large to store. One with no place
 * (placeOf) stays as it is stored.
 */
export function tokenWithPicture(token: Token, move: PictureMove, before: PicturedMap, after: PicturedMap): Token {
  const place = placeOf(token.position);
  if (!place) return token;
  const { width, height } = sizeInCells(token.size);
  const gone = ({ by, plus }: SideMove, centre: number, cells: number) => Math.min(Math.max(centre * by + plus, 0), cells);
  return {
    ...token,
    position: {
      x: gone(move.x, place.x + width / 2, after.width) - width / 2,
      y: after.height - gone(move.y, before.height - place.y - height / 2, after.height) - height / 2,
    },
  };
}
