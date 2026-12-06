/**
 * A text field of an installed game system's sheet editor: one line, held
 * to what a sheet's short text takes, or a character's name where it is the
 * field the name is kept in. Emptied, it stores empty text.
 */

import React from 'react';
import type { PackageTextField } from '@/utils/rules/packageDefinition';
import { SHEET_NAME_MAX, SHEET_SHORT_TEXT_MAX } from '@/constants/sheetLimits';
import { storedText } from '../sheetValues';
import type { SheetEditing } from '../sheetEdits';
import { BOX } from '../editorBoxes';

export const TextFieldInput: React.FC<{ field: PackageTextField; editing: SheetEditing; boxId: string }> = ({ field, editing, boxId }) => {
  const isName = field.id === editing.nameField;
  return (
    <input
      type="text"
      id={boxId}
      value={storedText(editing.reading.stored.get(field.id))}
      maxLength={isName ? SHEET_NAME_MAX : SHEET_SHORT_TEXT_MAX}
      aria-invalid={(isName && editing.nameMissing) || undefined}
      onChange={(event) => {
        const text = event.target.value;
        editing.change(field.id, () => text);
      }}
      className={BOX}
    />
  );
};
