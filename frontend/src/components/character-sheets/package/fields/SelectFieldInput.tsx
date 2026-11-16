/** A select of an installed game system's sheet editor: the package's choices, of which the sheet stores the chosen one's id. */

import React from 'react';
import type { PackageSelectField } from '@/utils/rules/packageDefinition';
import { OptionSelect } from '../OptionSelect';
import type { SheetEditing } from '../sheetEdits';
import { BOX } from '../editorBoxes';

export const SelectFieldInput: React.FC<{ field: PackageSelectField; editing: SheetEditing; boxId: string }> = ({ field, editing, boxId }) => (
  <OptionSelect
    id={boxId}
    options={field.options}
    value={editing.reading.stored.get(field.id)}
    onChange={(next) => editing.change(field.id, () => next)}
    className={BOX}
  />
);
