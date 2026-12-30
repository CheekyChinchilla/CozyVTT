/**
 * The button that rolls a roll of an installed game system's sheet at the
 * table: a field's roll, or a table row's.
 *
 * It carries the mark the roll's pulse looks for (`sheetRoll`), and no
 * right-click menu of roll modes: that menu reads its roll from the
 * element's attributes, and a package roll's name is the package's text,
 * which no attribute holds. Where the package allows advantage the
 * window's Roll mode applies instead, passed to the sheet's rolls
 * (useSheetRolls' `rollTest`), to a roll that takes one (`rollMode`). A
 * roll of a part for the GM alone goes as a secret roll. The roll's name is read out as text (its `aria-label`),
 * and nothing else of the package is an attribute. Where a table's row has
 * several rolls, each button shows its roll's label beside the dice mark,
 * cut to fit, so an attack and a damage button can be told apart; the
 * name read out holds the label, then the row.
 */

import React from 'react';
import { Dices } from 'lucide-react';
import { oneRollForAHeldKey, sheetRoll } from '../useSheetRolls';
import type { PackageSheetRoll } from './rolls';

interface RollButtonProps {
  /** The roll: its dice with every placeholder filled, its name, and what the dice log calls it. */
  roll: PackageSheetRoll;
  /** The roll's name for the button, where another row has one of the same name. */
  called?: string;
  /** Rolls it at the table. */
  onRoll: (roll: PackageSheetRoll) => void;
  /** Text shown beside the dice mark: the roll's label, where a row has several rolls. */
  text?: string | null;
}

export const RollButton: React.FC<RollButtonProps> = ({ roll, called = roll.name, onRoll, text = null }) => (
  <button
    type="button"
    aria-label={`Roll ${called}`}
    onClick={() => onRoll(roll)}
    onKeyDown={oneRollForAHeldKey}
    {...sheetRoll}
    className={`touch-target inline-flex items-center justify-center gap-1 shrink-0 p-1.5 rounded-md text-accent-ink hover:bg-accent/10 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-ink transition-colors select-none [-webkit-touch-callout:none]${text === null ? '' : ' px-2'}`}
  >
    <Dices className="w-4 h-4" aria-hidden="true" />
    {text !== null && <span className="max-w-32 truncate text-xs font-medium">{text}</span>}
  </button>
);
