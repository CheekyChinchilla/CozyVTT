/**
 * Where a map's picture is drawn, and where a point of the picture goes when
 * an edit moves it under the grid.
 *
 * With no `imageCellSize` the picture is stretched across the whole map.
 * With one it is drawn at its own shape, each cell over that many of its
 * pixels, its first whole cell on a line of the grid: where an offset is
 * above 0, the part of a cell before it takes a column, or a row, of its own.
 *
 * Every point here counts from the map's top left corner, down the page.
 */

import type { PicturePlacement } from '../validators/maps';
import type { Token } from '../websocket/shared';
import { placeOf, sizeInCells } from './tokenCentre';

/** What decides where a map's picture is drawn. A `gridSize` of 1 gives every length in cells. */
export interface PicturedMap extends PicturePlacement {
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
  const offset = map[SIDES[side].offset];
  return map.imageCellSize === null || offset === 0 ? 0 : ((map.imageCellSize - offset) * map.gridSize) / map.imageCellSize;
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

/** Whether a move moves anything. */
export function moves({ x, y }: PictureMove): boolean {
  return [x, y].some(({ by, plus }) => by !== 1 || plus !== 0);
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
