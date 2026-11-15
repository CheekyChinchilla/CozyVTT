/** A checkbox of an installed game system's sheet editor, which stores true or false. */

import React from 'react';
import type { PackageBooleanField } from '@/utils/rules/packageDefinition';
import type { SheetEditing } from '../sheetEdits';
import { CHECKBOX } from '../editorBoxes';

export const BooleanFieldInput: React.FC<{ field: PackageBooleanField; editing: SheetEditing; boxId: string }> = ({ field, editing, boxId }) => (
  <input
    type="checkbox"
    id={boxId}
    checked={editing.reading.stored.get(field.id) === true}
    onChange={(event) => {
      const ticked = event.target.checked;
      editing.change(field.id, () => ticked);
    }}
    className={CHECKBOX}
  />
);
