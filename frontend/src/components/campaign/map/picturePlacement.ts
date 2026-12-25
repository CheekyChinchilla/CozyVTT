// ============================================
// Where a map's picture is drawn
//
// With no `imageCellSize` the picture is stretched over the whole map. With
// one it keeps its own shape, each cell of the grid over that many of its
// pixels, and its first whole square on a line of the grid: where an offset
// is above 0, the part of a square before it takes a column, or a row, of its
// own. The server moves walls, lights and tokens by the same rule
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
import type { PxRect } from './coords';

/** The three stored fields, as the server sends them. They are checked here before anything is worked out from them. */
export interface StoredPlacement {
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
  if (!isNumberWithin(offsetX, 0, cellSize) || !isNumberWithin(offsetY, 0, cellSize)) return STRETCHED;
  return offsetX < cellSize && offsetY < cellSize ? { cellSize, offsetX, offsetY } : STRETCHED;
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
  map: Pick<CampaignMap, 'width' | 'height' | 'gridSize'>,
  placement: PicturePlacement,
  picture: PictureSize,
): PxRect {
  if (!placement || !(picture.width > 0 && picture.height > 0)) {
    return { x: 0, y: 0, w: map.width * map.gridSize, h: map.height * map.gridSize };
  }
  const { cellSize, offsetX, offsetY } = placement;
  const start = (offset: number) => (offset === 0 ? 0 : ((cellSize - offset) * map.gridSize) / cellSize);
  const drawn = (pixels: number) => (pixels * map.gridSize) / cellSize;
  return { x: start(offsetX), y: start(offsetY), w: drawn(picture.width), h: drawn(picture.height) };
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
