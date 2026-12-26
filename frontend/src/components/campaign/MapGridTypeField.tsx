// ============================================
// MapGridTypeField
// The Grid choice of Create Map and Edit Map, first in their Grid
// Settings: a map of squares, one with no grid, or one of hexes in
// either layout. The line under it says what the one chosen means for
// the map's tokens.
// ============================================

import { useId } from 'react';
import { GRID_TYPES, type GridType } from '@/utils/rules/mapGrid';

const CHOICES: Record<GridType, { name: string; meaning: string }> = {
  square: { name: 'Square', meaning: 'Tokens stand on whole squares.' },
  none: { name: 'None', meaning: 'No grid is drawn, and tokens go exactly where they are put.' },
  'hex-rows': { name: 'Hexes in rows (points up)', meaning: 'Each hex has a point at the top. Tokens stand on hexes.' },
  'hex-columns': { name: 'Hexes in columns (flat sides up)', meaning: 'Each hex has a flat side at the top. Tokens stand on hexes.' },
};

export default function MapGridTypeField({ value, onChange }: { value: GridType; onChange: (gridType: GridType) => void }) {
  const id = useId();
  return (
    <div>
      <span id={`${id}-label`} className="block text-xs font-medium text-stone-gray mb-2">Grid</span>
      <div role="radiogroup" aria-labelledby={`${id}-label`} aria-describedby={`${id}-meaning`} className="flex flex-wrap gap-x-6 gap-y-2">
        {GRID_TYPES.map((gridType) => (
          <label key={gridType} className="touch-target flex items-center gap-3 cursor-pointer group">
            <input
              type="radio"
              name={`${id}-gridType`}
              value={gridType}
              checked={value === gridType}
              onChange={() => onChange(gridType)}
              className="accent-moss-green"
            />
            <span className="text-sm text-stone-gray group-hover:text-brand-ink transition-colors">{CHOICES[gridType].name}</span>
          </label>
        ))}
      </div>
      <p id={`${id}-meaning`} className="text-xs text-stone-gray/50 mt-1">{CHOICES[value].meaning}</p>
    </div>
  );
}
