/**
 * The box of a table's cell on an installed game system's sheet, by its
 * column's type: a text, a number held to the column's bounds, a checkbox
 * or the column's choices. A label column's text is the package's, so its
 * cell has no box. A cell is named for a screen reader by its row and its
 * column.
 */

import React from 'react';
import type { PackageColumn } from '@/utils/rules/packageDefinition';
import { packageNumberBounds } from '@/utils/rules/packageSheet';
import { SHEET_SHORT_TEXT_MAX } from '@/constants/sheetLimits';
import { PackageNumberInput } from './PackageNumberInput';
import { OptionSelect } from './OptionSelect';
import { storedText } from './sheetValues';
import { CELL_BOX, CHECKBOX } from './editorBoxes';

interface CellInputProps {
  column: PackageColumn;
  /** The cell's stored value. */
  value: unknown;
  /** What a screen reader names the box. */
  name: string;
  /** Told the cell's new value, and undefined where the cell is left holding none. */
  onChange: (next: unknown) => void;
}

export const CellInput: React.FC<CellInputProps> = ({ column, value, name, onChange }) => {
  switch (column.type) {
    case 'text':
      return (
        <input
          type="text"
          aria-label={name}
          value={storedText(value)}
          maxLength={SHEET_SHORT_TEXT_MAX}
          onChange={(event) => onChange(event.target.value)}
          className={`${CELL_BOX} min-w-40`}
        />
      );
    case 'number':
      return <PackageNumberInput aria-label={name} value={value} bounds={packageNumberBounds(column)} onChange={onChange} className={`${CELL_BOX} min-w-24`} />;
    case 'boolean':
      return <input type="checkbox" aria-label={name} checked={value === true} onChange={(event) => onChange(event.target.checked)} className={CHECKBOX} />;
    case 'select':
      return <OptionSelect aria-label={name} options={column.options} value={value} onChange={onChange} className={`${CELL_BOX} min-w-32`} />;
    default:
      return null;
  }
};
