/**
 * A table of an installed game system's sheet: the package's fixed rows
 * with their labels, or the rows a player added, each cell drawn by its
 * column's type, and a roll button on each row the table's roll can roll.
 *
 * A row's roll reads the number columns of that row, and is named by the
 * roll's label and the row, within the length the server takes. A row a player added
 * is found by its id, so one whose id is missing, or is an earlier row's,
 * has no roll: it would roll the other row's numbers. A table wider than
 * the sheet scrolls inside its own box.
 */

import React, { type ReactNode } from 'react';
import type { PackageColumn, PackageTableSection } from '@/utils/rules/packageDefinition';
import type { PackageRowRef } from '@/utils/rules/packageSheet';
import { numberText, optionLabel, ownKeys, storedNumber, storedText, type SheetReading } from '../sheetValues';
import { rollExpression, rollPurpose } from '../rolls';
import { RollButton } from '../RollButton';
import { Ticked } from '../Ticked';
import { SectionFrame } from './SectionFrame';

interface Row {
  key: string;
  /** The row's stored cells, by column id. */
  cells: ReadonlyMap<string, unknown>;
  /** A fixed row's labels, by column id. */
  labels: ReadonlyMap<string, unknown>;
  /** What the row is called in the dice log. */
  name: string;
  /** The row as the shared rules find it for a roll; null where it cannot be found. */
  ref: PackageRowRef | null;
}

function fixedRows(section: PackageTableSection, reading: SheetReading): Row[] {
  const stored = ownKeys(reading.stored.get(section.id));
  const labelColumns = section.columns.filter((column) => column.type === 'label');
  return (section.fixedRows ?? []).map((row) => {
    const labels = ownKeys(row.labels);
    const name = labelColumns.map((column) => storedText(labels.get(column.id))).filter((text) => text.trim() !== '').join(' ');
    return { key: row.id, cells: ownKeys(stored.get(row.id)), labels, name: name || section.title, ref: { table: section.id, row: row.id } };
  });
}

function freeRows(section: PackageTableSection, reading: SheetReading): Row[] {
  const stored = reading.stored.get(section.id);
  if (!Array.isArray(stored)) return [];
  const firstText = section.columns.find((column) => column.type === 'text');
  const seen = new Set<string>();
  return stored.map((entry: unknown, index) => {
    const cells = ownKeys(entry);
    const id = cells.get('id');
    const ref = typeof id === 'string' && !seen.has(id) ? { table: section.id, row: id } : null;
    if (typeof id === 'string') seen.add(id);
    const text = firstText ? storedText(cells.get(firstText.id)).trim() : '';
    return { key: String(index), cells, labels: new Map(), name: text || `${section.title} ${index + 1}`, ref };
  });
}

function cell(column: PackageColumn, row: Row): ReactNode {
  const value = row.cells.get(column.id);
  switch (column.type) {
    case 'number': return numberText(storedNumber(value));
    case 'boolean': return <Ticked ticked={value === true} />;
    case 'select': return optionLabel(column.options, value);
    case 'text': return storedText(value);
    default: return null;
  }
}

export const TableSection: React.FC<{ section: PackageTableSection; reading: SheetReading }> = ({ section, reading }) => {
  const rows = section.rows === 'fixed' ? fixedRows(section, reading) : freeRows(section, reading);
  const onRoll = reading.roll;
  const rowRoll = onRoll ? section.rowRoll : undefined;

  const rollFor = (row: Row): ReactNode => {
    const ref = row.ref;
    if (!rowRoll || !onRoll || ref === null) return null;
    const expression = rollExpression(rowRoll.dice, (reference) => reading.values.placeholder(reference, ref));
    if (expression === null) return null;
    const purpose = rollPurpose(rowRoll.label === undefined ? row.name : `${rowRoll.label}: ${row.name}`);
    return <RollButton expression={expression} purpose={purpose} onRoll={onRoll} />;
  };

  return (
    <SectionFrame title={section.title} gmOnly={section.gmOnly === true}>
      {rows.length === 0 ? (
        <p className="p-4 text-center text-stone-gray">No rows yet.</p>
      ) : (
        <div className="p-4 overflow-x-auto">
          {/* Words are not broken inside a cell: a narrow table scrolls in its box. */}
          <table className="w-full border-collapse text-sm wrap-break-word">
            <thead>
              <tr className="bg-moss-green/10 border-b-2 border-moss-green/30">
                {section.columns.map((column) => (
                  <th key={column.id} scope="col" className="px-3 py-2 text-left font-semibold text-brand-ink">{column.label}</th>
                ))}
                {rowRoll && <th scope="col" className="w-0 px-1"><span className="sr-only">Roll</span></th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={row.key} className={`border-b border-stone-gray/20 ${index % 2 === 0 ? 'bg-ink/5' : ''}`}>
                  {section.columns.map((column) => (column.type === 'label' ? (
                    <th key={column.id} scope="row" className="px-3 py-2 text-left font-medium text-ink">{storedText(row.labels.get(column.id))}</th>
                  ) : (
                    <td key={column.id} className="px-3 py-2 text-ink">{cell(column, row)}</td>
                  )))}
                  {rowRoll && <td className="px-1 py-1 text-right">{rollFor(row)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SectionFrame>
  );
};
