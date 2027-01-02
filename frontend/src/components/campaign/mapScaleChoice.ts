// ============================================
// mapScaleChoice
// The unit and the scale as Create Map and Edit Map offer them: the usual
// scales of each unit, and whether the Custom box shows. The unit is chosen
// in MapScaleField.
// ============================================

import { STARTING_SCALE } from '@/utils/distance';
import type { DistanceUnit, MapScale } from '@/utils/rules/mapGrid';

/** The scales each unit has a button for, the one a map goes to when the unit is chosen first. */
export const USUAL_SCALES: Record<DistanceUnit, readonly [number, ...number[]]> = {
  ft: [5, 10],
  m: [1.5, 2],
  mi: [1, 6],
  km: [1, 10],
};

/** A map's scale as the form holds it. `custom` shows the box, which stays while a usual scale is typed in it. */
export interface ScaleChoice extends MapScale {
  custom: boolean;
}

/** How a form opens on a scale: on its button, or on Custom where its unit has none for it. */
export function scaleChoice({ perCell, unit }: MapScale): ScaleChoice {
  return { perCell, unit, custom: !USUAL_SCALES[unit].includes(perCell) };
}

export const STARTING_CHOICE = scaleChoice(STARTING_SCALE);

/**
 * The choice once another unit is chosen. Nothing is converted: it is the
 * new unit's first usual scale, or the saved one where the map was saved in
 * that unit.
 */
export function choiceInUnit(unit: DistanceUnit, saved?: MapScale): ScaleChoice {
  return scaleChoice(saved?.unit === unit ? saved : { perCell: USUAL_SCALES[unit][0], unit });
}
