// ============================================
// mapFormWords
// What Create Map and Edit Map call the boxes and the preview that
// depend on the kind of grid chosen. A map with no grid is still sized
// by squares, which nobody sees, so its boxes are named after the
// map's scale: "Width (squares of 5 ft)". And the line under a map's name
// in the Map Library, which says its size in the same words.
// ============================================

import type { CampaignMap } from '@/types';
import { UNIT_NAMES, distanceText, type ScaledMap } from '@/utils/distance';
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
