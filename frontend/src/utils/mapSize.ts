// ============================================
// The size of a map whose grid is lined up with its picture, as Create Map
// and Edit Map work it out: the squares the whole picture needs, from the
// size of a printed square, or hex, and where the first one starts. Where the
// picture is then drawn is picturePlacement's (components/campaign/map/).
//
// `repeat` is how far the grid goes along that side before it repeats, in
// cells (GRID_REPEAT): one for squares, and more from line to line of hexes.
// ============================================

import { MAP_LIMITS } from '@/constants/mapLimits';
import { toHundredths } from '@/utils/distance';

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * The distance to the first printed line, from the distance to any of them:
 * 96.4 with squares of 70.4 is 26. Counted in whole hundredths, so that a
 * line exactly on a square's edge comes to 0. One inside the first square, or
 * inside the first repeat of hexes, is left as it is.
 */
export function toFirstLine(offset: number, cellSize: number, repeat: number): number {
  const end = cellSize * repeat;
  if (offset < end) return offset;
  if (repeat === 1) return (Math.round(offset * 100) % Math.round(cellSize * 100)) / 100;
  // The repeat is no whole number of hundredths: what is left may round up to all of it, which is the next first line.
  const left = toHundredths(offset - Math.floor(offset / end) * end);
  return left < end ? left : 0;
}

/**
 * How many of the map's squares it takes to hold all of a side of the
 * picture. Where the first whole square starts inside the picture, the strip
 * before it has a square of its own, or before the first whole hex as much as
 * the hexes repeat by, and what is left at the far end has one too, unless
 * that is less than one pixel of the picture: 845 pixels with squares of 70.4
 * are 12, a fifth of a pixel over.
 */
export function squaresToHold(pixels: number, cellSize: number, offset: number, repeat: number): number {
  const starts = offset > 0;
  const after = Math.max(0, Math.floor((pixels - offset - 1) / cellSize + (starts ? repeat - 1 : 0)) + 1);
  return Math.max(MAP_LIMITS.minSide, (starts ? 1 : 0) + after);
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
