/**
 * A long text field of an installed game system's sheet editor: a box of
 * several lines, whose text is stored as it is typed and shown as plain
 * text, never as formatting.
 */

import React from 'react';
import type { PackageLongTextField } from '@/utils/rules/packageDefinition';
import { SHEET_LONG_TEXT_MAX } from '@/constants/sheetLimits';
import { storedText } from '../sheetValues';
import type { SheetEditing } from '../sheetEdits';
import { BOX } from '../editorBoxes';

export const LongTextFieldInput: React.FC<{ field: PackageLongTextField; editing: SheetEditing; boxId: string }> = ({ field, editing, boxId }) => (
  <textarea
    id={boxId}
    rows={4}
    value={storedText(editing.reading.stored.get(field.id))}
    maxLength={SHEET_LONG_TEXT_MAX}
    onChange={(event) => {
      const text = event.target.value;
      editing.change(field.id, () => text);
    }}
    className={`${BOX} resize-y`}
  />
);
