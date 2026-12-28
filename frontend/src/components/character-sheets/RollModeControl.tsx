/**
 * A sheet's Roll mode: Normal, Advantage or Disadvantage (Fortune and
 * Misfortune in Fantasy d20) for every d20 test a click, a tap or a key on
 * the sheet rolls, until it is changed. The mode in force is pressed, and marked
 * in the warning colour while it is anything but Normal, so a mode left on
 * is seen. The sheet viewer holds it and shows this where the sheet rolls
 * and its system has the rule.
 */

import { useId } from 'react';
import { CHOICE, CHOICE_ON, CHOICE_WARNING } from '@/components/common/choice';
import { getModeLabels, ROLL_MODES, type RollMode } from '@/utils/rollModes';

interface RollModeControlProps {
  mode: RollMode;
  onChange: (mode: RollMode) => void;
  gameSystem: string | null;
  className?: string;
}

export function RollModeControl({ mode, onChange, gameSystem, className = '' }: RollModeControlProps) {
  const labelId = useId();
  const labels = getModeLabels(gameSystem);

  return (
    <div role="group" aria-labelledby={labelId} className={`flex flex-wrap items-center gap-x-2 gap-y-1 ${className}`}>
      <span id={labelId} className="text-xs text-warm-gray">Roll mode</span>
      <div className="flex flex-wrap gap-2">
        {ROLL_MODES.map((option) => {
          const pressed = option === mode;
          const look = !pressed
            ? `${CHOICE} bg-paper/60 hover:bg-moss-green/10`
            : `${option === 'normal' ? CHOICE_ON : CHOICE_WARNING} font-semibold`;
          return (
            <button
              key={option}
              type="button"
              aria-pressed={pressed}
              onClick={() => onChange(option)}
              className={`touch-target px-2.5 py-1.5 text-sm rounded-lg border transition-colors ${look}`}
            >
              {labels[option]}
            </button>
          );
        })}
      </div>
    </div>
  );
}
