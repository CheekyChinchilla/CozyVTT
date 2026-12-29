/**
 * Table Editor Component
 */

import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { TableSection } from '../../../../../types/flexible-character-sheet';
import { generateId } from '../../utils/section-helpers';
import { FLEXIBLE_MAX_COLUMNS, FLEXIBLE_MAX_ROWS, SHEET_NAME_MAX, SHEET_SHORT_TEXT_MAX } from '@/constants/sheetLimits';
import ListLimitNote, { ADD_BUTTON_OFF, listIsFull } from '../../../ListLimitNote';
import { namesApart } from '@/utils/namesApart';

interface TableEditorProps {
  section: TableSection;
  /** The section's name for its controls, told apart from another of the same name. */
  called: string;
  onUpdate: (updates: Partial<TableSection>) => void;
}

export const TableEditor: React.FC<TableEditorProps> = ({ section, called, onUpdate }) => {
  // The server keeps at most FLEXIBLE_MAX_COLUMNS columns and
  // FLEXIBLE_MAX_ROWS rows in a table, so each add button turns off there.
  const columnsFull = listIsFull(section.columns, FLEXIBLE_MAX_COLUMNS);
  const rowsFull = listIsFull(section.rows, FLEXIBLE_MAX_ROWS);
  const addColumn = () => {
    if (columnsFull) return;
    const newColumn = {
      id: generateId(),
      name: 'New Column',
      width: `${100 / (section.columns.length + 1)}%`,
    };
    // Update existing column widths
    const updatedColumns = section.columns.map((col) => ({
      ...col,
      width: `${100 / (section.columns.length + 1)}%`,
    }));
    onUpdate({ columns: [...updatedColumns, newColumn] });
  };

  const removeColumn = (columnId: string) => {
    // Remove column and update cell data in all rows
    const updatedRows = section.rows.map((row) => {
      const { [columnId]: _, ...remainingCells } = row.cells;
      return { ...row, cells: remainingCells };
    });
    onUpdate({
      columns: section.columns.filter((c) => c.id !== columnId),
      rows: updatedRows,
    });
  };

  const updateColumnName = (columnId: string, name: string) => {
    onUpdate({
      columns: section.columns.map((c) => (c.id === columnId ? { ...c, name } : c)),
    });
  };

  const addRow = () => {
    if (rowsFull) return;
    const newRow = {
      id: generateId(),
      cells: section.columns.reduce((acc, col) => ({ ...acc, [col.id]: '' }), {}),
    };
    onUpdate({ rows: [...section.rows, newRow] });
  };

  const removeRow = (rowId: string) => {
    onUpdate({ rows: section.rows.filter((r) => r.id !== rowId) });
  };

  const updateCell = (rowId: string, columnId: string, value: string) => {
    onUpdate({
      rows: section.rows.map((r) =>
        r.id === rowId ? { ...r, cells: { ...r.cells, [columnId]: value } } : r
      ),
    });
  };

  const columnNames = namesApart(section.columns.map((column, index) => column.name.trim() || `Column ${index + 1}`));

  return (
    <div className="p-4 space-y-4 overflow-x-auto">
      <table className="w-full border-collapse">
        <thead>
          <tr className="bg-moss-green/10 border-b-2 border-moss-green/30">
            {section.columns.map((column, columnIndex) => (
              <th key={column.id} className="px-2 py-2 relative group" style={{ width: column.width }}>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    aria-label={`Name of column ${columnIndex + 1} of ${called}`}
                    value={column.name}
                    onChange={(e) => updateColumnName(column.id, e.target.value)}
                    maxLength={SHEET_NAME_MAX}
                    className="flex-1 bg-transparent field-line text-sm font-semibold text-brand-ink"
                    placeholder="Column name"
                  />
                  {section.columns.length > 1 && (
                    <button
                      onClick={() => removeColumn(column.id)}
                      className="touch-target inline-flex items-center justify-center p-1 rounded-sm bg-danger/10 text-danger-ink opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity hover:bg-danger/15"
                      title="Remove column"
                      aria-label={`Remove column ${columnNames[columnIndex]} of ${called}`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </th>
            ))}
            <th className="px-2 py-2 w-12">
              <button
                onClick={addColumn}
                disabled={columnsFull}
                className={`p-1 rounded-sm bg-moss-green/10 text-brand-ink hover:bg-moss-green/15 ${ADD_BUTTON_OFF}`}
                title="Add column"
                aria-label={`Add column: ${called}`}
              >
                <Plus className="w-4 h-4" />
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          {section.rows.map((row, rowIndex) => (
            <tr
              key={row.id}
              className={`border-b border-stone-gray/20 group ${
                rowIndex % 2 === 0 ? 'bg-ink/5' : ''
              }`}
            >
              {section.columns.map((column, columnIndex) => (
                <td key={column.id} className="px-2 py-2">
                  <input
                    type="text"
                    aria-label={`${columnNames[columnIndex]}, row ${rowIndex + 1} of ${called}`}
                    value={row.cells[column.id] || ''}
                    onChange={(e) => updateCell(row.id, column.id, e.target.value)}
                    maxLength={SHEET_SHORT_TEXT_MAX}
                    className="w-full bg-transparent field-line text-ink"
                    placeholder="-"
                  />
                </td>
              ))}
              <td className="px-2 py-2">
                <button
                  onClick={() => removeRow(row.id)}
                  className="touch-target inline-flex items-center justify-center p-1 rounded-sm bg-danger/10 text-danger-ink opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity hover:bg-danger/15"
                  title="Remove row"
                  aria-label={`Remove row ${rowIndex + 1} of ${called}`}
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ListLimitNote full={columnsFull} max={FLEXIBLE_MAX_COLUMNS} />

      <button
        onClick={addRow}
        disabled={rowsFull}
        aria-label={`Add Row: ${called}`}
        className={`flex items-center gap-2 px-4 py-2 bg-moss-green/10 text-brand-ink rounded-lg hover:bg-moss-green/15 transition-colors w-full justify-center ${ADD_BUTTON_OFF}`}
      >
        <Plus className="w-4 h-4" />
        Add Row
      </button>
      <ListLimitNote full={rowsFull} max={FLEXIBLE_MAX_ROWS} />
    </div>
  );
};
