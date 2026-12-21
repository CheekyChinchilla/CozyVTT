/**
 * A number field of an installed game system's sheet: its number as stored,
 * "—" for none, and its roll. An empty box of a number that goes back after
 * a roll shows its starting value, which is what a roll reads it as. Such a
 * number is drawn as its control (RollNumberControl) where the sheet offers
 * the reader to change it in place (`reading.numbers`).
 */

import React from 'react';
import type { PackageNumberField } from '@/utils/rules/packageDefinition';
import { packageNumberStoredOr, packageNumberWhenEmpty } from '@/utils/rules/packageSheet';
import { numberText, storedNumber, type SheetReading } from '../sheetValues';
import { RollNumberControl } from '../RollNumberControl';
import { ValueWithRoll } from './ValueWithRoll';

export const NumberFieldDisplay: React.FC<{ field: PackageNumberField; reading: SheetReading }> = ({ field, reading }) => {
  const value = reading.stored.get(field.id);
  const numbers = reading.numbers;
  if (numbers && numbers.offers(field)) {
    return (
      <ValueWithRoll field={field} reading={reading}>
        <RollNumberControl field={field} value={value} onChange={(next, by) => numbers.change(field, next, by)} failures={numbers.failures(field)} />
      </ValueWithRoll>
    );
  }
  return <ValueWithRoll text={numberText(storedNumber(packageNumberStoredOr(value, packageNumberWhenEmpty(field))))} field={field} reading={reading} />;
};
