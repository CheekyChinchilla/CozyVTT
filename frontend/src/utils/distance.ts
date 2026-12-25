// ============================================
// A distance on a map, in words and in the map's own unit. Every distance a
// person reads on a map is written here: the ruler's, a carried token's,
// where a token stands, a spell area's size, the darkvision hint's and the
// map forms'. What one cell comes to is mapScale's (utils/rules/mapGrid.ts).
// ============================================

import type { CampaignMap } from '@/types';
import { roundPosition, type DistanceUnit, type MapScale } from '@/utils/rules/mapGrid';

/** The fields of a stored map its scale is read from, by mapScale. */
export type ScaledMap = Pick<CampaignMap, 'feetPerSquare' | 'distancePerCell' | 'distanceUnit'>;

/** The units' names, as the map forms offer them. */
export const UNIT_NAMES: Record<DistanceUnit, string> = { ft: 'Feet', m: 'Metres', mi: 'Miles', km: 'Kilometres' };

/** The scale a map starts with, and what is shown while there is no map. */
export const STARTING_SCALE: MapScale = { perCell: 5, unit: 'ft' };

/**
 * To two decimal places, which is what a map's scale is kept to: a count of
 * cells at a scale of 0.1 is 0.3, and not the 0.30000000000000004 it is held
 * as.
 */
export function toHundredths(value: number): number {
  return Math.round(value * 100) / 100;
}

/** A distance as it is written everywhere, "4.5 m": to two places at most, with no trailing zero. */
export function distanceText(distance: number, unit: DistanceUnit): string {
  return `${toHundredths(distance)} ${unit}`;
}

/**
 * A distance measured in a straight line, as it is shown: to the nearest
 * whole foot, and to one decimal place in the other units. It is taken to a
 * thousandth first, so a half goes up however the sum is held.
 */
export function straightDistance(distance: number, unit: DistanceUnit): number {
  const places = unit === 'ft' ? 1 : 10;
  return Math.round(roundPosition(distance) * places) / places;
}
