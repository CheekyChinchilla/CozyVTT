/**
 * A number on an installed game system's sheet, with its roll button where
 * the field has a roll the sheet can make: one whose every placeholder
 * stands for a whole number on the sheet and that the dice roller takes.
 * The roll is named by its label, or by the field's where it has none,
 * with its target after it, within the length the server takes (fieldRoll).
 * A control drawn in place of the number (`children`) keeps the button
 * beside it.
 */

import React, { type ReactNode } from 'react';
import type { PackageComputedField, PackageNumberField } from '@/utils/rules/packageDefinition';
import { RollButton } from '../RollButton';
import { fieldRoll } from '../rolls';
import type { SheetReading } from '../sheetValues';

interface ValueWithRollProps {
  /** The number as the sheet writes it. */
  text?: string;
  /** Drawn in place of the text: the control of a number the reader may change in place. */
  children?: ReactNode;
  field: PackageNumberField | PackageComputedField;
  reading: SheetReading;
}

export const ValueWithRoll: React.FC<ValueWithRollProps> = ({ text = '', children, field, reading }) => {
  const onRoll = reading.roll;
  const roll = onRoll ? fieldRoll(field, reading.values) : null;
  return (
    <div className="flex items-center justify-between gap-2">
      {children ?? <span className="min-w-0 text-2xl font-bold text-brand-ink">{text}</span>}
      {roll !== null && onRoll && <RollButton roll={roll} onRoll={onRoll} />}
    </div>
  );
};
