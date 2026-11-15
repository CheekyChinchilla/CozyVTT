/**
 * A long text field of an installed game system's sheet: its text as it was
 * written, its line breaks kept, and never read as formatting.
 */

import React from 'react';
import type { PackageLongTextField } from '@/utils/rules/packageDefinition';
import { storedText, type SheetReading } from '../sheetValues';

export const LongTextFieldDisplay: React.FC<{ field: PackageLongTextField; reading: SheetReading }> = ({ field, reading }) => (
  <p className="text-sm text-ink whitespace-pre-wrap">{storedText(reading.stored.get(field.id))}</p>
);
