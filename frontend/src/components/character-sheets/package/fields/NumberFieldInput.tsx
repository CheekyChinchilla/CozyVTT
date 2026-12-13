/**
 * A number field of an installed game system's sheet editor, held to the
 * field's bounds and to whole numbers where it asks for them. The empty box
 * of a number that goes back after a roll shows its starting value as a
 * hint, which a roll reads it as; leaving it empty stores nothing.
 */

import React from 'react';
import type { PackageNumberField } from '@/utils/rules/packageDefinition';
import { packageNumberBounds, packageNumberWhenEmpty } from '@/utils/rules/packageSheet';
import { PackageNumberInput } from '../PackageNumberInput';
import type { SheetEditing } from '../sheetEdits';
import { numberText } from '../sheetValues';
import { BOX } from '../editorBoxes';

export const NumberFieldInput: React.FC<{ field: PackageNumberField; editing: SheetEditing; boxId: string }> = ({ field, editing, boxId }) => {
  const whenEmpty = packageNumberWhenEmpty(field);
  return (
    <PackageNumberInput
      id={boxId}
      value={editing.reading.stored.get(field.id)}
      bounds={packageNumberBounds(field)}
      onChange={(next) => editing.change(field.id, () => next)}
      placeholder={whenEmpty === null ? undefined : numberText(whenEmpty)}
      className={BOX}
    />
  );
};
