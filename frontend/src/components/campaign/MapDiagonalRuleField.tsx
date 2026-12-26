// ============================================
// MapDiagonalRuleField
// The Diagonal Movement choice of Create Map and Edit Map. A map with no
// grid measures in a straight line and has no use for it, so the forms leave
// it out there and keep the rule for when the map has squares again.
// ============================================

import { useId } from 'react';
import type { CampaignMap } from '@/types';
import { diagonalRuleNote } from '@/constants/game-systems';
import { diagonalStepCosts } from '@/utils/geometry';
import type { MapScale } from '@/utils/rules/mapGrid';

type DiagonalRule = CampaignMap['diagonalRule'];

interface MapDiagonalRuleFieldProps {
  value: DiagonalRule;
  onChange: (rule: DiagonalRule) => void;
  /** The scale chosen, which the alternating rule is described at. */
  scale: MapScale;
}

export default function MapDiagonalRuleField({ value, onChange, scale }: MapDiagonalRuleFieldProps) {
  const id = useId();
  const choices: { rule: DiagonalRule; meaning: string }[] = [
    { rule: 'flat', meaning: 'Flat - every square costs the same' },
    // At the Grid Scale chosen: 10/20/10/20 ft on 10 ft squares.
    { rule: 'alternating', meaning: `Alternating - ${diagonalStepCosts(scale.perCell, 'alternating').join('/')} ${scale.unit} diagonals` },
  ];
  return (
    <div>
      <span id={`${id}-label`} className="block text-xs font-medium text-stone-gray mb-2">Diagonal Movement</span>
      <div role="radiogroup" aria-labelledby={`${id}-label`} className="space-y-2">
        {choices.map(({ rule, meaning }) => {
          // The game systems whose default it is.
          const note = diagonalRuleNote(rule);
          return (
            <label key={rule} className="touch-target flex items-start gap-3 cursor-pointer group">
              <input
                type="radio"
                name={`${id}-diagonalRule`}
                value={rule}
                checked={value === rule}
                onChange={() => onChange(rule)}
                className="mt-0.5 accent-moss-green"
              />
              <div>
                <span className="text-sm text-stone-gray group-hover:text-brand-ink transition-colors">{meaning}</span>
                {note && <p className="text-xs text-stone-gray/50">{note}</p>}
              </div>
            </label>
          );
        })}
      </div>
    </div>
  );
}
