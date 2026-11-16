/** A resource field of an installed game system's sheet editor: the parts of it the sheet stores. */

import React from 'react';
import type { PackageResourceField } from '@/utils/rules/packageDefinition';
import { ResourceInputs } from '../ResourceInputs';
import type { SheetEditing } from '../sheetEdits';

export const ResourceFieldInput: React.FC<{ field: PackageResourceField; editing: SheetEditing }> = ({ field, editing }) => (
  <ResourceInputs resource={field} label={field.label} editing={editing} />
);
