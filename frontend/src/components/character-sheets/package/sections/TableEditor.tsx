/**
 * A table of an installed game system's sheet editor. The rows a package
 * fixes are its own, with their labels, and the player fills in their
 * cells; a sheet stores them by row id. The rows of any other table are the
 * player's: added with Add Row, moved up and down, and removed, up to as
 * many as the server keeps; a sheet stores them in order, each with an id.
 * Each cell's box is its column's (CellInput); a computed column's cell is
 * read-only text, what the shared rules work out from the sheet as it is
 * being edited (`reading.values.cell`), so it follows each keystroke before
 * anything is saved. A table wider than the sheet
 * scrolls inside its own box. The rows a player added are cards below 640
 * px, each column's name over its box and the row's buttons under them,
 * because their buttons sat at the table's far end, off the screen; from
 * there up they are the table's rows. The same cells are drawn either way,
 * so every box and button has one name.
 *
 * A row the player added is found by its place, so two rows stored with
 * one id are still edited apart. A computed column finds its row by id, as
 * the row's roll does, so one with no id of its own, or the second of an
 * id, shows a dash.
 *
 * A creature's table (PackageStatBlockEditor) keeps fewer rows than a
 * sheet's, so its host gives the most it keeps.
 */

import React, { type ReactNode } from 'react';
import { ChevronDown, ChevronUp, Plus, Trash2 } from 'lucide-react';
import type { PackageColumn, PackageTableSection } from '@/utils/rules/packageDefinition';
import { FLEXIBLE_MAX_ROWS } from '@/constants/sheetLimits';
import { randomId } from '@/utils/uuid';
import ListLimitNote, { ADD_BUTTON_OFF, listIsFull } from '../../ListLimitNote';
import { CellInput } from '../CellInput';
import { fixedRowName, freeRowName, ownKeys, storedText } from '../sheetValues';
import { movedRow, rowsOf, withKey, type SheetEditing } from '../sheetEdits';
import { SectionFrame } from './SectionFrame';
import { PACKAGE_TABLE, PACKAGE_TABLE_LABEL } from './tableClasses';
import { namesApart } from '@/utils/namesApart';

const ROW_BUTTON = 'touch-target inline-flex items-center justify-center p-1 rounded-sm transition-colors disabled:opacity-30 disabled:cursor-not-allowed focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-ink';

/** A free row's cell: a block on a card below `sm`, a table cell from there up. */
const CARD_CELL = 'block sm:table-cell pb-2 sm:px-2 sm:py-1 sm:pb-1';
/** The column's name over its box on a card, hidden where the heading row shows it. */
const CARD_LABEL = 'before:content-[attr(data-label)] before:block before:text-xs before:font-semibold before:text-ink-secondary before:mb-0.5 sm:before:hidden';

function Head({ columns, actions }: { columns: readonly PackageColumn[]; actions: boolean }) {
  return (
    // Where the rows are cards, each one names its columns, so the heading row is drawn from `sm` up only.
    <thead className={actions ? 'hidden sm:table-header-group' : undefined}>
      <tr className="bg-moss-green/10 border-b-2 border-moss-green/30">
        {columns.map((column) => (
          <th key={column.id} scope="col" className="px-2 py-2 text-left font-semibold text-brand-ink"><span className={PACKAGE_TABLE_LABEL}>{column.label}</span></th>
        ))}
        {actions && <th scope="col" className="w-0 px-1"><span className="sr-only">Move or remove</span></th>}
      </tr>
    </thead>
  );
}

function FixedRows({ section, editing }: { section: PackageTableSection; editing: SheetEditing }) {
  const table = ownKeys(editing.reading.stored.get(section.id));
  return (
    <tbody>
      {(section.fixedRows ?? []).map((row, index) => {
        const cells = ownKeys(table.get(row.id));
        const labels = ownKeys(row.labels);
        const { values } = editing.reading;
        const name = fixedRowName(section, row);
        const change = (column: string, next: unknown) => editing.change(section.id, (stored) => {
          const rowNow = ownKeys(stored).get(row.id);
          return withKey(stored, row.id, withKey(rowNow, column, next));
        });
        return (
          <tr key={row.id} className={`border-b border-stone-gray/20 ${index % 2 === 0 ? 'bg-ink/5' : ''}`}>
            {section.columns.map((column) => (column.type === 'label' ? (
              <th key={column.id} scope="row" className="px-2 py-2 text-left font-medium text-ink"><span className={PACKAGE_TABLE_LABEL}>{storedText(labels.get(column.id))}</span></th>
            ) : (
              <td key={column.id} className="px-2 py-1">
                <CellInput
                  column={column}
                  value={cells.get(column.id)}
                  name={`${name}, ${column.label}`}
                  onChange={(next) => change(column.id, next)}
                  worked={column.type === 'computed' ? values.cell(section.id, row.id, column.id) : null}
                />
              </td>
            )))}
          </tr>
        );
      })}
    </tbody>
  );
}

function FreeRows({ section, editing }: { section: PackageTableSection; editing: SheetEditing }) {
  const rows = rowsOf(editing.reading.stored.get(section.id));
  const seen = new Set<string>();
  const called = namesApart(rows.map((entry, index) => freeRowName(section, ownKeys(entry), index)));
  const changeRows = (next: (rows: readonly unknown[]) => unknown[]) => editing.change(section.id, (stored) => next(rowsOf(stored)));
  return (
    <tbody className="block sm:table-row-group">
      {rows.map((entry, index) => {
        const cells = ownKeys(entry);
        const id = cells.get('id');
        // A row's boxes keep their place by its id while rows move; one with no id of its own goes by its place.
        const own = typeof id === 'string' && !seen.has(id) ? id : null;
        const key = own !== null ? `id:${own}` : `at:${index}`;
        if (typeof id === 'string') seen.add(id);
        const name = called[index];
        const place = `${section.title} ${index + 1}`;
        const cell = (column: PackageColumn): ReactNode => (column.type === 'label' ? null : (
          <CellInput
            column={column}
            value={cells.get(column.id)}
            name={`${place}, ${column.label}`}
            onChange={(next) => changeRows((now) => now.map((row, at) => (at === index ? withKey(row, column.id, next) : row)))}
            worked={column.type === 'computed' && own !== null ? editing.reading.values.cell(section.id, own, column.id) : null}
          />
        ));
        return (
          <tr
            key={key}
            className={`block sm:table-row mb-3 sm:mb-0 px-3 pt-3 pb-1 sm:p-0 rounded-md border border-ink/20 sm:rounded-none sm:border-0 sm:border-b sm:border-stone-gray/20 ${index % 2 === 0 ? 'sm:bg-ink/5' : ''}`}
          >
            {section.columns.map((column) => <td key={column.id} data-label={column.label} className={`${CARD_CELL} ${CARD_LABEL}`}>{cell(column)}</td>)}
            <td className="block sm:table-cell py-2 sm:px-1 sm:py-1 border-t border-ink/10 sm:border-0">
              <div className="flex items-center justify-start sm:justify-end gap-2 sm:gap-1">
                <button
                  type="button"
                  onClick={() => changeRows((now) => movedRow(now, index, index - 1))}
                  disabled={index === 0}
                  aria-label={`Move ${name} up`}
                  className={`${ROW_BUTTON} text-ink-secondary hover:bg-ink/5`}
                >
                  <ChevronUp className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => changeRows((now) => movedRow(now, index, index + 1))}
                  disabled={index === rows.length - 1}
                  aria-label={`Move ${name} down`}
                  className={`${ROW_BUTTON} text-ink-secondary hover:bg-ink/5`}
                >
                  <ChevronDown className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => changeRows((now) => now.filter((_row, at) => at !== index))}
                  aria-label={`Remove ${name}`}
                  className={`${ROW_BUTTON} bg-danger/10 text-danger-ink hover:bg-danger/15`}
                >
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </td>
          </tr>
        );
      })}
    </tbody>
  );
}

interface TableEditorProps {
  section: PackageTableSection;
  editing: SheetEditing;
  /** The most rows the server keeps in a table whose rows are added; a sheet's, FLEXIBLE_MAX_ROWS, where left out. */
  maxRows?: number;
}

export const TableEditor: React.FC<TableEditorProps> = ({ section, editing, maxRows = FLEXIBLE_MAX_ROWS }) => {
  const fixed = section.rows === 'fixed';
  const rows = rowsOf(editing.reading.stored.get(section.id));
  // The server keeps at most `maxRows` rows the player adds, so Add Row turns off there.
  const full = listIsFull(rows, maxRows);
  const showsTable = fixed ? (section.fixedRows ?? []).length > 0 : rows.length > 0;
  return (
    <SectionFrame title={section.title} gmOnly={section.gmOnly === true}>
      <div className="p-4 space-y-3">
        {showsTable ? (
          <div className="relative -m-1 overflow-x-auto p-1">
            <table className={fixed ? PACKAGE_TABLE : `${PACKAGE_TABLE} block sm:table`}>
              <Head columns={section.columns} actions={!fixed} />
              {fixed ? <FixedRows section={section} editing={editing} /> : <FreeRows section={section} editing={editing} />}
            </table>
          </div>
        ) : (
          <p className="text-center text-stone-gray">No rows yet.</p>
        )}
        {!fixed && (
          <>
            <button
              type="button"
              onClick={() => editing.change(section.id, (stored) => (listIsFull(rowsOf(stored), maxRows) ? stored : [...rowsOf(stored), { id: randomId() }]))}
              disabled={full}
              aria-label={`Add Row: ${section.title}`}
              className={`flex items-center gap-2 px-4 py-2 pointer-coarse:min-h-11 bg-moss-green/10 text-brand-ink rounded-lg hover:bg-moss-green/15 transition-colors w-full justify-center ${ADD_BUTTON_OFF}`}
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              Add Row
            </button>
            <ListLimitNote full={full} max={maxRows} />
          </>
        )}
      </div>
    </SectionFrame>
  );
};
