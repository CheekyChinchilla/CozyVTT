/**
 * A number on an installed game system's sheet, with its roll button where
 * the field has a roll the sheet can make: one whose every placeholder
 * stands for a whole number on the sheet and that the dice roller takes.
 * The roll is named by its label, or by the field's where it has none,
 * within the length the server takes (rollPurpose).
 */

import React from 'react';
import type { PackageRoll } from '@/utils/rules/packageDefinition';
import { RollButton } from '../RollButton';
import { rollExpression, rollPurpose } from '../rolls';
import type { SheetReading } from '../sheetValues';

interface ValueWithRollProps {
  text: string;
  label: string;
  roll: PackageRoll | undefined;
  reading: SheetReading;
}

export const ValueWithRoll: React.FC<ValueWithRollProps> = ({ text, label, roll, reading }) => {
  const onRoll = reading.roll;
  const expression = roll && onRoll ? rollExpression(roll.dice, (reference) => reading.values.placeholder(reference)) : null;
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="min-w-0 text-2xl font-bold text-brand-ink">{text}</span>
      {expression !== null && onRoll && <RollButton expression={expression} purpose={rollPurpose(roll?.label ?? label)} onRoll={onRoll} />}
    </div>
  );
};
