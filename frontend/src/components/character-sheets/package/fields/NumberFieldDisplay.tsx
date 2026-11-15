/** A number field of an installed game system's sheet: its number as stored, "—" for none, and its roll. */

import React from 'react';
import type { PackageNumberField } from '@/utils/rules/packageDefinition';
import { numberText, storedNumber, type SheetReading } from '../sheetValues';
import { ValueWithRoll } from './ValueWithRoll';

export const NumberFieldDisplay: React.FC<{ field: PackageNumberField; reading: SheetReading }> = ({ field, reading }) => (
  <ValueWithRoll text={numberText(storedNumber(reading.stored.get(field.id)))} label={field.label} roll={field.roll} reading={reading} />
);
