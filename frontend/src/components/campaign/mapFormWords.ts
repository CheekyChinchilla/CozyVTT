// ============================================
// mapFormWords
// What Create Map and Edit Map call the boxes and the preview that
// depend on the kind of grid chosen. A map with no grid is still sized
// by squares, which nobody sees, so its boxes are named after the
// map's scale: "Width (squares of 5 ft)". And the line under a map's name
// in the Map Library, which says its size in the same words.
// ============================================

import type { CampaignMap } from '@/types';
import { mapScale, type GridType } from '@/utils/rules/mapGrid';

export interface MapFormWords {
  width: string;
  height: string;
  cellSize: string;
  scaleHint: string;
  preview: string;
}

/** The forms' words for a map of this kind of grid, at `feetPerSquare`. */
export function mapFormWords(gridType: GridType, feetPerSquare: number): MapFormWords {
  if (gridType === 'none') {
    return {
      width: `Width (squares of ${feetPerSquare} ft)`,
      height: `Height (squares of ${feetPerSquare} ft)`,
      cellSize: `Pixels per ${feetPerSquare} ft`,
      scaleHint: "How many feet one square of the map's scale is.",
      preview: 'Map Preview',
    };
  }
  return {
    width: 'Width (grid squares)',
    height: 'Height (grid squares)',
    cellSize: 'Grid Size (px/square)',
    scaleHint: 'How many feet each grid square represents.',
    preview: 'Grid Preview',
  };
}

/** A map's size as its card in the Map Library says it. */
export function mapSizeLine(map: Pick<CampaignMap, 'width' | 'height' | 'gridSize' | 'gridType' | 'feetPerSquare' | 'distancePerCell' | 'distanceUnit'>): string {
  if (map.gridType !== 'none') return `${map.width}×${map.height} grid · ${map.gridSize}px/sq`;
  const { perCell, unit } = mapScale(map);
  return `${map.width}×${map.height} squares of ${perCell} ${unit} · ${map.gridSize}px per ${perCell} ${unit}`;
}
