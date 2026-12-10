/**
 * The button that rolls a roll of an installed game system's sheet at the
 * table: a field's roll, or a table row's.
 *
 * It carries the mark the roll's pulse looks for (`sheetRoll`), and no
 * right-click menu of roll modes: that menu reads its roll from the
 * element's attributes, and a package roll's name is the package's text,
 * which no attribute holds. Where the package allows advantage the
 * window's Roll mode applies instead, passed to the sheet's rolls
 * (useSheetRolls' `rollTest`). A roll of a part for the GM alone goes as
 * a secret roll. The roll's name is read out as text (its `aria-label`),
 * and nothing else of the package is an attribute.
 */

import React from 'react';
import { Dices } from 'lucide-react';
import { oneRollForAHeldKey, sheetRoll } from '../useSheetRolls';
import type { PackageSheetRoll } from './rolls';

interface RollButtonProps {
  /** The roll: its dice with every placeholder filled, its name, and what the dice log calls it. */
  roll: PackageSheetRoll;
  /** Rolls at the table; `secret` is given, as true, for a roll of a part for the GM alone. */
  onRoll: (expression: string, purpose: string, secret?: boolean) => void;
}

export const RollButton: React.FC<RollButtonProps> = ({ roll, onRoll }) => (
  <button
    type="button"
    aria-label={`Roll ${roll.name}`}
    onClick={() => (roll.secret ? onRoll(roll.expression, roll.purpose, true) : onRoll(roll.expression, roll.purpose))}
    onKeyDown={oneRollForAHeldKey}
    {...sheetRoll}
    className="touch-target inline-flex items-center justify-center shrink-0 p-1.5 rounded-md text-accent-ink hover:bg-accent/10 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand transition-colors select-none [-webkit-touch-callout:none]"
  >
    <Dices className="w-4 h-4" aria-hidden="true" />
  </button>
);
