/**
 * TokenDisplayModeField
 * How a token is drawn, as the Token Manager and the creature form offer it:
 * three display modes, and a line on what the one chosen looks like. The form
 * draws the label and names it here.
 */

import { useId } from 'react';
import type { TokenDisplayMode } from '@/types';

const MODES: readonly { mode: TokenDisplayMode; name: string; tooltip: string; meaning: string }[] = [
  { mode: 'pog', name: 'Pog', tooltip: 'Circular with border', meaning: 'Classic round token with a colored disposition ring.' },
  { mode: 'top-down', name: 'Top-Down', tooltip: 'Circular, no border', meaning: 'Circular crop, ideal for overhead/bird’s-eye art.' },
  { mode: 'full-art', name: 'Full Art', tooltip: 'Rectangular with alpha', meaning: 'Shows full image including transparency - great for standees and monsters.' },
];

interface TokenDisplayModeFieldProps {
  value: TokenDisplayMode;
  onChange: (mode: TokenDisplayMode) => void;
  /** The id of the form's label for it. */
  labelledBy: string;
}

export default function TokenDisplayModeField({ value, onChange, labelledBy }: TokenDisplayModeFieldProps) {
  const meaningId = useId();
  return (
    <>
      <div role="group" aria-labelledby={labelledBy} aria-describedby={meaningId} className="flex gap-2">
        {MODES.map(({ mode, name, tooltip }) => (
          <button
            key={mode}
            type="button"
            aria-pressed={value === mode}
            onClick={() => onChange(mode)}
            title={tooltip}
            className={`flex-1 py-1.5 text-xs rounded-cozy border transition-all ${
              value === mode
                ? 'border-moss-green bg-moss-green/10 text-brand-ink font-semibold'
                : 'border-moss-green/20 hover:border-moss-green/40 text-stone-gray'
            }`}
          >
            {name}
          </button>
        ))}
      </div>
      <p id={meaningId} className="text-[10px] text-stone-gray/50 mt-1">{MODES.find(({ mode }) => mode === value)?.meaning}</p>
    </>
  );
}
