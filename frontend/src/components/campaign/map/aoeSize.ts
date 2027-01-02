// ============================================
// The sizes the spell area tool offers and takes, in the map's unit. They
// follow the map's scale: a preset is a count of its squares, and the
// smallest size is one square's worth.
//
// Pure: no React, no canvas.
// ============================================

import { toHundredths } from '@/utils/distance';
import type { MapScale } from '@/utils/rules/mapGrid';
import type { AoEConfig } from './layers';

/** The presets, in squares: 10, 15, 20, 30 and 60 ft at 5 ft a square. */
const PRESET_SQUARES = [2, 3, 4, 6, 12];
/** The size the tool starts at, in squares. */
const START_SQUARES = 4;
/** The largest size, in squares: past the far corner of the largest map from anywhere on it. */
const LARGEST_SQUARES = 1000;
/** In feet a line is 5 ft wide unless it says otherwise, and an area may be as small on a map with larger squares. */
const LINE_FEET = 5;

export interface AreaSizes {
  presets: number[];
  start: number;
  smallest: number;
  largest: number;
  /** A line's width until one is given. */
  lineWidth: number;
}

export function areaSizes({ perCell, unit }: MapScale): AreaSizes {
  const inFeet = unit === 'ft';
  return {
    presets: PRESET_SQUARES.map((squares) => toHundredths(squares * perCell)),
    start: toHundredths(START_SQUARES * perCell),
    smallest: inFeet ? Math.min(LINE_FEET, perCell) : perCell,
    largest: toHundredths(LARGEST_SQUARES * perCell),
    lineWidth: inFeet ? LINE_FEET : perCell,
  };
}

/**
 * A spell area taken from a map at one scale to a map at another. In the
 * same unit it keeps its numbers, brought inside the new map's limits; in
 * another unit they would mean something else, so it starts again.
 */
export function areaOnScale(area: AoEConfig, from: MapScale, to: MapScale): AoEConfig {
  const { start, smallest, largest } = areaSizes(to);
  if (from.unit !== to.unit) return { shape: area.shape, size: start };
  const within = (size: number) => Math.min(largest, Math.max(smallest, size));
  return { ...area, size: within(area.size), ...(area.width === undefined ? {} : { width: within(area.width) }) };
}
