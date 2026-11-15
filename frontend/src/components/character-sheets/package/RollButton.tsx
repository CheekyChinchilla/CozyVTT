/**
 * The button that rolls a roll of an installed game system's sheet at the
 * table: a field's roll, or a table row's.
 *
 * It carries the mark the roll's pulse looks for (`sheetRoll`), and no
 * right-click menu of roll modes: the table rolls a package as no system
 * until it learns a package's rules. The roll's name is read out as text
 * (its `aria-label`), and nothing else of the package is an attribute.
 */

import React from 'react';
import { Dices } from 'lucide-react';
import { sheetRoll } from '../useSheetRolls';

interface RollButtonProps {
  /** The dice as the dice roller is asked them, every placeholder filled. */
  expression: string;
  /** What the roll is called in the dice log. */
  purpose: string;
  onRoll: (expression: string, purpose: string) => void;
}

export const RollButton: React.FC<RollButtonProps> = ({ expression, purpose, onRoll }) => (
  <button
    type="button"
    aria-label={`Roll ${purpose}`}
    onClick={() => onRoll(expression, purpose)}
    {...sheetRoll}
    className="touch-target inline-flex items-center justify-center shrink-0 p-1.5 rounded-md text-accent-ink hover:bg-accent/10 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand transition-colors select-none [-webkit-touch-callout:none]"
  >
    <Dices className="w-4 h-4" aria-hidden="true" />
  </button>
);
