/** A checkbox of an installed game system's sheet: ticked where the sheet stores true, and not otherwise. */

import React from 'react';
import type { PackageBooleanField } from '@/utils/rules/packageDefinition';
import type { SheetReading } from '../sheetValues';
import { Ticked } from '../Ticked';

export const BooleanFieldDisplay: React.FC<{ field: PackageBooleanField; reading: SheetReading }> = ({ field, reading }) => (
  <Ticked ticked={reading.stored.get(field.id) === true} />
);
