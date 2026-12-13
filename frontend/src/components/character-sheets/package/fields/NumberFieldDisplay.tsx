/**
 * A number field of an installed game system's sheet: its number as stored,
 * "—" for none, and its roll. An empty box of a number that goes back after
 * a roll shows its starting value, which is what a roll reads it as.
 */

import React from 'react';
import type { PackageNumberField } from '@/utils/rules/packageDefinition';
import { packageNumberStoredOr, packageNumberWhenEmpty } from '@/utils/rules/packageSheet';
import { numberText, storedNumber, type SheetReading } from '../sheetValues';
import { ValueWithRoll } from './ValueWithRoll';

export const NumberFieldDisplay: React.FC<{ field: PackageNumberField; reading: SheetReading }> = ({ field, reading }) => (
  <ValueWithRoll text={numberText(storedNumber(packageNumberStoredOr(reading.stored.get(field.id), packageNumberWhenEmpty(field))))} field={field} reading={reading} />
);
