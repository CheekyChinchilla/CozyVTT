/** A resource field of an installed game system's sheet. */

import React from 'react';
import type { PackageResourceField } from '@/utils/rules/packageDefinition';
import type { SheetReading } from '../sheetValues';
import { ResourceReadout } from '../ResourceReadout';

export const ResourceFieldDisplay: React.FC<{ field: PackageResourceField; reading: SheetReading }> = ({ field, reading }) => (
  <ResourceReadout resource={field} reading={reading} />
);
