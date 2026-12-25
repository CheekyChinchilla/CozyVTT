// ============================================
// The size of a map whose grid is lined up with its picture, as Create Map
// and Edit Map work it out: the squares the whole picture needs, from the
// size of a printed square and where the first one starts. Where the picture
// is then drawn is picturePlacement's (components/campaign/map/).
// ============================================

import { MAP_LIMITS } from '@/constants/mapLimits';
import { toHundredths } from '@/utils/distance';

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * The distance to the first printed line, from the distance to any of them:
 * 96.4 with squares of 70.4 is 26. Counted in whole hundredths, so that a
 * line exactly on a square's edge comes to 0. One inside the first square is
 * left as it is.
 */
export function toFirstLine(offset: number, cellSize: number): number {
  return offset < cellSize ? offset : (Math.round(offset * 100) % Math.round(cellSize * 100)) / 100;
}

/**
 * How many of the map's squares it takes to hold all of a side of the
 * picture. Where the first whole square starts inside the picture, the strip
 * before it has a square of its own, and so has what is left at the far end,
 * unless that is less than one pixel of the picture: 845 pixels with squares
 * of 70.4 are 12, a fifth of a pixel over.
 */
export function squaresToHold(pixels: number, cellSize: number, offset: number): number {
  const before = offset > 0 ? 1 : 0;
  const after = Math.max(0, Math.floor((pixels - offset - 1) / cellSize) + 1);
  return Math.max(MAP_LIMITS.minSide, before + after);
}

/** How many printed squares long a side of the picture is, to two decimals. */
export const squaresAlong = (pixels: number, cellSize: number): number => toHundredths(pixels / cellSize);

/** The square size a picture stretched over so many squares has already, inside the limits. */
export function squareSizeAcross(pixels: number, squares: number): number {
  return clamp(toHundredths(pixels / squares), MAP_LIMITS.minImageCellSize, MAP_LIMITS.maxImageCellSize);
}

/** The Grid Size nearest to a picture's own square size, inside the limits. */
export const gridSizeNearest = (cellSize: number): number =>
  clamp(Math.round(cellSize), MAP_LIMITS.minGridSize, MAP_LIMITS.maxGridSize);
