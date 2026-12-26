// ============================================
// MapScaleField
// The Distance Unit and Grid Scale of Create Map and Edit Map: the unit the
// map's distances are in, and how far one square is, from the unit's usual
// scales or typed in the Custom box.
// ============================================

import { useId } from 'react';
import { MAP_LIMITS } from '@/constants/mapLimits';
import { UNIT_NAMES, distanceText } from '@/utils/distance';
import { DISTANCE_UNITS, type MapScale } from '@/utils/rules/mapGrid';
import DistanceBox from './DistanceBox';
import { USUAL_SCALES, choiceInUnit, type ScaleChoice } from './mapScaleChoice';

interface MapScaleFieldProps {
  value: ScaleChoice;
  onChange: (choice: ScaleChoice) => void;
  /** What the map is saved with, which choosing its unit again puts back. */
  saved?: MapScale;
  /** What the scale is, for the line under it. */
  hint: string;
}

const scaleButton = (chosen: boolean) => `touch-target px-3 py-1.5 rounded-lg text-sm transition-colors border ${
  chosen
    ? 'bg-moss-green text-brand-text border-moss-green'
    : 'bg-paper-white text-stone-gray border-moss-green/30 hover:border-moss-green/60'
}`;

export default function MapScaleField({ value, onChange, saved, hint }: MapScaleFieldProps) {
  const id = useId();
  const { perCell, unit, custom } = value;
  return (
    <>
      <div>
        <label htmlFor={`${id}-unit`} className="block text-xs font-medium text-stone-gray mb-2">Distance Unit</label>
        <select
          id={`${id}-unit`}
          value={unit}
          onChange={(e) => {
            const chosen = DISTANCE_UNITS.find((u) => u === e.target.value);
            if (chosen) onChange(choiceInUnit(chosen, saved));
          }}
          className="input-cozy touch-target"
        >
          {DISTANCE_UNITS.map((u) => <option key={u} value={u}>{UNIT_NAMES[u]}</option>)}
        </select>
      </div>

      <div>
        <span id={`${id}-scale`} className="block text-xs font-medium text-stone-gray mb-2">Grid Scale</span>
        <div role="group" aria-labelledby={`${id}-scale`} className="flex gap-2 flex-wrap">
          {USUAL_SCALES[unit].map((usual) => {
            const chosen = !custom && perCell === usual;
            return (
              <button
                key={usual}
                type="button"
                aria-pressed={chosen}
                onClick={() => onChange({ perCell: usual, unit, custom: false })}
                className={scaleButton(chosen)}
              >
                {distanceText(usual, unit)}
              </button>
            );
          })}
          <button type="button" aria-pressed={custom} onClick={() => onChange({ perCell, unit, custom: true })} className={scaleButton(custom)}>
            Custom
          </button>
          {custom && (
            <DistanceBox
              value={perCell}
              min={MAP_LIMITS.minDistancePerCell}
              max={MAP_LIMITS.maxDistancePerCell}
              onChange={(typed) => onChange({ perCell: typed, unit, custom: true })}
              className="input-cozy touch-target w-28"
              placeholder={unit}
              aria-label={`Grid Scale in ${UNIT_NAMES[unit].toLowerCase()}`}
              aria-describedby={`${id}-limits`}
            />
          )}
        </div>
        {custom && (
          <p id={`${id}-limits`} className="text-xs text-stone-gray/50 mt-1">
            From {MAP_LIMITS.minDistancePerCell} to {MAP_LIMITS.maxDistancePerCell}, with up to two decimal places.
          </p>
        )}
        <p className="text-xs text-stone-gray/50 mt-1">{hint}</p>
      </div>
    </>
  );
}
