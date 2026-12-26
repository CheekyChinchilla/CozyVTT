// ============================================
// Where a map's picture is drawn
//
// With no `imageCellSize` the picture is stretched over the whole map. With
// one it keeps its own shape, each cell of the grid over that many of its
// pixels, and its first whole square on a line of the grid: where an offset
// is above 0, the part of a square before it takes a column, or a row, of its
// own. On hexes that is up to one repeat of them (GRID_REPEAT). The server
// moves walls, lights and tokens by the same rule
// (backend/src/utils/picturePlacement.ts), and keepInStep.test.ts there holds
// the two together.
//
// Everything that draws a map's picture asks here, and draws it with
// `drawPictureOver`, which cuts it at the map's edge. Fog and darkness cover
// the map and nothing past it, so a picture drawn past it would show players
// what the GM has not revealed.
//
// Pure but for the one draw: no React.
// ============================================

import type { CampaignMap } from '@/types';
import { MAP_LIMITS } from '@/constants/mapLimits';
import { GRID_REPEAT, gridTypeOf, type GridType } from '@/utils/rules/mapGrid';
import type { PxRect } from './coords';

/** The three stored fields and the kind of grid they are for, as the server sends them. They are checked here before anything is worked out from them. */
export interface StoredPlacement {
  gridType?: string;
  imageCellSize?: unknown;
  imageOffsetX?: unknown;
  imageOffsetY?: unknown;
}

/** How a picture lies under its grid, in the picture's own pixels; null for one stretched over the whole map. */
export type PicturePlacement = { cellSize: number; offsetX: number; offsetY: number } | null;

export const STRETCHED: PicturePlacement = null;

/** A picture's size in its own pixels. */
export interface PictureSize { width: number; height: number }

/** Part of a picture: where it goes, and which part it is, as shares of the picture's width and height. */
export interface PicturePart { to: PxRect; from: PxRect }

const isNumberWithin = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && value >= min && value <= max;

/** A map's placement, with a stretched picture for one that makes no sense. */
export function placementOf(map: StoredPlacement | null | undefined): PicturePlacement {
  const { imageCellSize: cellSize, imageOffsetX: offsetX, imageOffsetY: offsetY } = map ?? {};
  if (!isNumberWithin(cellSize, MAP_LIMITS.minImageCellSize, MAP_LIMITS.maxImageCellSize)) return STRETCHED;
  const repeat = GRID_REPEAT[gridTypeOf(map?.gridType)];
  const [endX, endY] = [repeat.x * cellSize, repeat.y * cellSize];
  if (!isNumberWithin(offsetX, 0, endX) || !isNumberWithin(offsetY, 0, endY)) return STRETCHED;
  return offsetX < endX && offsetY < endY ? { cellSize, offsetX, offsetY } : STRETCHED;
}

/** A placement as a save sends it: all three fields, since one alone would be stored beside the others as the server has them. */
export function placementFields(placement: PicturePlacement): { imageCellSize: number | null; imageOffsetX: number; imageOffsetY: number } {
  return { imageCellSize: placement?.cellSize ?? null, imageOffsetX: placement?.offsetX ?? 0, imageOffsetY: placement?.offsetY ?? 0 };
}

/**
 * The rectangle of the map the whole picture covers, in map pixels. It may
 * reach past the map's edge; one with no size of its own covers the map.
 */
export function pictureArea(
  map: Pick<CampaignMap, 'width' | 'height' | 'gridSize' | 'gridType'>,
  placement: PicturePlacement,
  picture: PictureSize,
): PxRect {
  if (!placement || !(picture.width > 0 && picture.height > 0)) {
    return { x: 0, y: 0, w: map.width * map.gridSize, h: map.height * map.gridSize };
  }
  const { cellSize, offsetX, offsetY } = placement;
  const repeat = GRID_REPEAT[gridTypeOf(map.gridType)];
  const start = (offset: number, cells: number) => (offset === 0 ? 0 : ((cells * cellSize - offset) * map.gridSize) / cellSize);
  const drawn = (pixels: number) => (pixels * map.gridSize) / cellSize;
  return { x: start(offsetX, repeat.x), y: start(offsetY, repeat.y), w: drawn(picture.width), h: drawn(picture.height) };
}

/** Whether a picture that lies by the same numbers is drawn elsewhere under another kind of grid: where it has an offset on a side they do not repeat alike on. */
export function movedByGridType(placement: PicturePlacement, from: GridType, to: GridType): boolean {
  if (!placement) return false;
  const [before, after] = [GRID_REPEAT[from], GRID_REPEAT[to]];
  return (placement.offsetX > 0 && before.x !== after.x) || (placement.offsetY > 0 && before.y !== after.y);
}

/** What decides which place a numbered square of a map is, and which part of the picture it shows. */
export type DrawnMap = Pick<CampaignMap, 'width' | 'height' | 'imageCellSize' | 'imageOffsetX' | 'imageOffsetY'>;

/**
 * That of a map as the server sent it. A report of explored ground says it,
 * and the server drops one of a map that has changed since (DrawnMapSchema in
 * its validators/walls.ts).
 */
export function drawnMapOf({ width, height, imageCellSize, imageOffsetX, imageOffsetY }: DrawnMap): DrawnMap {
  return { width, height, imageCellSize: imageCellSize ?? null, imageOffsetX: imageOffsetX ?? 0, imageOffsetY: imageOffsetY ?? 0 };
}

/** A map as its picture lies on it: its size in squares, its kind of grid, and the placement. */
export interface PictureLying extends PictureSize { gridType: GridType; placement: PicturePlacement }

/** How far from one square a move of one may come out, worked out in fractions. */
const NEARLY = 1e-6;

/**
 * Whether a save moves any corner of the picture by a square or more, across
 * or down. The server then covers the fog of war and forgets explored areas,
 * by the same rule (movedASquare in its picturePlacement.ts), and Edit Map
 * says so first. With no `picture`, a new square size is taken to move it
 * that far, since nobody can say it does not.
 */
export function movedASquare(before: PictureLying, after: PictureLying, picture: PictureSize | null): boolean {
  if (!picture && before.placement?.cellSize !== after.placement?.cellSize) return true;
  // At one square size any picture gives the same answer: all of it moves alike.
  const size = picture ?? { width: 1, height: 1 };
  const edges = ({ width, height, gridType, placement }: PictureLying) => {
    const { x, y, w, h } = pictureArea({ width, height, gridType, gridSize: 1 }, placement, size);
    return [x, y, x + w, y + h];
  };
  const to = edges(after);
  return edges(before).some((from, edge) => Math.abs(to[edge] - from) >= 1 - NEARLY);
}

/** The part of a picture covering `area` that lies inside `window`, or null where none does. */
export function partWithin(area: PxRect, window: PxRect): PicturePart | null {
  const left = Math.max(area.x, window.x);
  const top = Math.max(area.y, window.y);
  const w = Math.min(area.x + area.w, window.x + window.w) - left;
  const h = Math.min(area.y + area.h, window.y + window.h) - top;
  if (!(w > 0 && h > 0)) return null;
  return {
    to: { x: left, y: top, w, h },
    from: { x: (left - area.x) / area.w, y: (top - area.y) / area.h, w: w / area.w, h: h / area.h },
  };
}

/** The size a picture, or a canvas standing in for one, is held at. */
export function sizeOfPicture(image: CanvasImageSource): PictureSize {
  if ('naturalWidth' in image) return { width: image.naturalWidth, height: image.naturalHeight };
  return 'width' in image && typeof image.width === 'number' && typeof image.height === 'number'
    ? { width: image.width, height: image.height }
    : { width: 0, height: 0 };
}

/** Draws a picture over `area`, and none of it outside `window`: the map, or a part of it. */
export function drawPictureOver(ctx: CanvasRenderingContext2D, image: CanvasImageSource, area: PxRect, window: PxRect): void {
  const part = partWithin(area, window);
  if (!part) return;
  const { to, from } = part;
  if (from.x === 0 && from.y === 0 && from.w === 1 && from.h === 1) {
    ctx.drawImage(image, to.x, to.y, to.w, to.h);
    return;
  }
  const { width, height } = sizeOfPicture(image);
  if (!(width > 0 && height > 0)) return;
  ctx.drawImage(image, from.x * width, from.y * height, from.w * width, from.h * height, to.x, to.y, to.w, to.h);
}
