/**
 * A worked-out field of an installed game system's sheet: what its formula
 * comes to over the sheet, by the shared rules the server works it out by,
 * "—" where it comes to nothing, and its roll. Never stored.
 */

import React from 'react';
import type { PackageComputedField } from '@/utils/rules/packageDefinition';
import { formulaText, type SheetReading } from '../sheetValues';
import { ValueWithRoll } from './ValueWithRoll';

export const ComputedFieldDisplay: React.FC<{ field: PackageComputedField; reading: SheetReading }> = ({ field, reading }) => (
  <ValueWithRoll text={formulaText(reading.values.computed.get(field.id) ?? null)} label={field.label} roll={field.roll} reading={reading} />
);
