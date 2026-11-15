/** A text field of an installed game system's sheet: its text as stored, as text. */

import React from 'react';
import type { PackageTextField } from '@/utils/rules/packageDefinition';
import { storedText, type SheetReading } from '../sheetValues';

export const TextFieldDisplay: React.FC<{ field: PackageTextField; reading: SheetReading }> = ({ field, reading }) => (
  <span className="text-base text-ink">{storedText(reading.stored.get(field.id))}</span>
);
