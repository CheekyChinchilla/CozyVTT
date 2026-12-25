// ============================================
// mapFormWords
// What Create Map and Edit Map call the boxes and the preview that
// depend on the kind of grid chosen. A map with no grid is still sized
// by squares, which nobody sees, so its boxes are named after the
// map's scale: "Width (squares of 5 ft)". The same for lining the grid up
// with the picture. And the line under a map's name in the Map Library,
// which says its size in the same words.
//
// A name between two pairs of asterisks is shown in bold (BoldNames.tsx).
// ============================================

import type { CampaignMap } from '@/types';
import { MAP_LIMITS } from '@/constants/mapLimits';
import { UNIT_NAMES, distanceText, type ScaledMap } from '@/utils/distance';
import { squaresAlong } from '@/utils/mapSize';
import { mapScale, type GridType, type MapScale } from '@/utils/rules/mapGrid';
import { hasGridLines } from './map/coords';

export interface MapFormWords {
  width: string;
  height: string;
  cellSize: string;
  scaleHint: string;
  preview: string;
}

/** The forms' words for a map of this kind of grid, at the scale chosen. */
export function mapFormWords(gridType: GridType, { perCell, unit }: MapScale): MapFormWords {
  const units = UNIT_NAMES[unit].toLowerCase();
  if (!hasGridLines(gridType)) {
    const cell = distanceText(perCell, unit);
    return {
      width: `Width (squares of ${cell})`,
      height: `Height (squares of ${cell})`,
      cellSize: `Pixels per ${cell}`,
      scaleHint: `How many ${units} one square of the map's scale is.`,
      preview: 'Map Preview',
    };
  }
  return {
    width: 'Width (grid squares)',
    height: 'Height (grid squares)',
    cellSize: 'Grid Size (px/square)',
    scaleHint: `How many ${units} each grid square represents.`,
    preview: 'Grid Preview',
  };
}

/** A map's size as its card in the Map Library says it. */
export function mapSizeLine(map: ScaledMap & Pick<CampaignMap, 'width' | 'height' | 'gridSize' | 'gridType'>): string {
  if (hasGridLines(map.gridType)) return `${map.width}×${map.height} grid · ${map.gridSize}px/sq`;
  const { perCell, unit } = mapScale(map);
  const cell = distanceText(perCell, unit);
  return `${map.width}×${map.height} squares of ${cell} · ${map.gridSize}px per ${cell}`;
}

interface Size { width: number; height: number }

const count = (n: number) => n.toLocaleString('en-US');
const FROM_TO = `from ${count(MAP_LIMITS.minImageCellSize)} to ${count(MAP_LIMITS.maxImageCellSize)}`;

export interface LineUpWords {
  /** The tick box, and the line under it. */
  tick: string;
  hint: { unticked: string; ticked: string };
  /** The size of a square in the picture: its box, and what its two buttons call it. */
  cellSize: string;
  cellSizeName: string;
  cellSizeHint: string;
  /** Another picture was chosen. */
  sameSize: string;
  otherSize: string;
  failed: string;
}

export const READING_PICTURE = "Reading the picture's size…";
export const OFFSETS_HINT = 'Where the first whole square starts in the picture. You can enter the distance to any printed line: it is brought back to the first one.';
export const GRID_SIZE_HINT = 'How large a square is drawn on the map. It need not match the picture.';

/** What the forms say of lining the grid up with the picture, or on a map with no grid of the picture's scale. */
export function lineUpWords(gridType: GridType, { perCell, unit }: MapScale): LineUpWords {
  const unticked = 'The picture is stretched to fill the squares you enter.';
  if (!hasGridLines(gridType)) {
    const cell = distanceText(perCell, unit);
    return {
      tick: "Set the picture's scale",
      hint: { unticked, ticked: 'The picture keeps its shape, at the scale you enter.' },
      cellSize: `Picture Pixels per ${cell}`,
      cellSizeName: `Picture Pixels per ${cell}`,
      cellSizeHint: `How many of the picture's pixels ${cell} is, ${FROM_TO}.`,
      sameSize: 'This picture is the same size as the one before, so its scale stays as it was.',
      otherSize: "This picture is not the size of the one before, so **Set the picture's scale** has been unticked. Tick it to set the scale of this one.",
      failed: 'The picture did not load, so its scale cannot be set. Choose it again, or choose another.',
    };
  }
  return {
    tick: 'Line the grid up',
    hint: { unticked, ticked: 'The picture keeps its shape, and the grid is laid over the squares printed on it.' },
    cellSize: 'Square Size in Picture (px)',
    cellSizeName: 'Square Size in Picture',
    cellSizeHint: `How many of the picture's pixels one printed square is across, ${FROM_TO}. Measure ten squares and divide by ten.`,
    sameSize: 'This picture is the same size as the one before, so the grid stays lined up as it was.',
    otherSize: 'This picture is not the size of the one before, so **Line the grid up** has been unticked. Tick it to line the grid up with this one.',
    failed: 'The picture did not load, so the grid cannot be lined up with it. Choose it again, or choose another.',
  };
}

/** "squares", or on a map with no grid "squares of 5 ft". */
const squaresOf = (gridType: GridType, { perCell, unit }: MapScale) =>
  hasGridLines(gridType) ? 'squares' : `squares of ${distanceText(perCell, unit)}`;

/** How many squares a lined-up picture is, and the size of the map that holds it. */
export function pictureSquaresLine(gridType: GridType, scale: MapScale, picture: Size, cellSize: number, map: Size): string {
  const squares = squaresOf(gridType, scale);
  return `Your picture is ${squaresAlong(picture.width, cellSize)} ${squares} across and ${squaresAlong(picture.height, cellSize)} down. The map will be ${map.width} by ${map.height} ${squares}.`;
}

/** Why a map this large cannot be made. */
export function tooManySquares(gridType: GridType, scale: MapScale, { width, height }: Size): string {
  const side = width > MAP_LIMITS.maxSide ? `${count(width)} ${squaresOf(gridType, scale)} across` : `${count(height)} ${squaresOf(gridType, scale)} down`;
  const remedy = hasGridLines(gridType) ? 'enter a larger square size' : `enter more pixels per ${distanceText(scale.perCell, scale.unit)}`;
  return `At this size the map would be ${side}. A map can have up to ${MAP_LIMITS.maxSide} on each side, so ${remedy}.`;
}
