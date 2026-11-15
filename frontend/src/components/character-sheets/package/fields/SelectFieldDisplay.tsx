/** A select of an installed game system's sheet: the label of the option it stores, and nothing for an id it does not offer. */

import React from 'react';
import type { PackageSelectField } from '@/utils/rules/packageDefinition';
import { optionLabel, type SheetReading } from '../sheetValues';

export const SelectFieldDisplay: React.FC<{ field: PackageSelectField; reading: SheetReading }> = ({ field, reading }) => (
  <span className="text-base text-ink">{optionLabel(field.options, reading.stored.get(field.id))}</span>
);
