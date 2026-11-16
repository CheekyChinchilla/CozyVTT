/** A number field of an installed game system's sheet editor, held to the field's bounds and to whole numbers where it asks for them. */

import React from 'react';
import type { PackageNumberField } from '@/utils/rules/packageDefinition';
import { packageNumberBounds } from '@/utils/rules/packageSheet';
import { PackageNumberInput } from '../PackageNumberInput';
import type { SheetEditing } from '../sheetEdits';
import { BOX } from '../editorBoxes';

export const NumberFieldInput: React.FC<{ field: PackageNumberField; editing: SheetEditing; boxId: string }> = ({ field, editing, boxId }) => (
  <PackageNumberInput
    id={boxId}
    value={editing.reading.stored.get(field.id)}
    bounds={packageNumberBounds(field)}
    onChange={(next) => editing.change(field.id, () => next)}
    className={BOX}
  />
);
