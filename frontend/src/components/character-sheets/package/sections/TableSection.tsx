/**
 * A table of an installed game system's sheet: the package's fixed rows
 * with their labels, or the rows a player added, each cell drawn by its
 * column's type, and a roll button on each row for each roll of the table
 * the row can roll.
 *
 * A computed column's cell is what the shared rules work out for the row
 * (`reading.values.cell`), as text, with a dash where it comes to nothing.
 * A row's roll reads the number and computed columns of that row, and is named by the
 * roll's label and the row, within the length the server takes (rowRolls).
 * A table with several rolls on a row draws them side by side in one cell,
 * in the package's order, each showing its label; one that cannot be made
 * on a row is left out there alone.
 * A row a player added is found by its id, so one whose id is missing, or
 * is an earlier row's, has no roll: it would roll the other row's numbers
 * (tableRows), and its computed columns show a dash for the same reason. A
 * table wider than the sheet scrolls inside its own box.
 */

import React, { type ReactNode } from 'react';
import type { PackageColumn, PackageTableSection } from '@/utils/rules/packageDefinition';
import { packageRowRolls, type PackageSheetValues } from '@/utils/rules/packageSheet';
import { formulaText, numberText, optionLabel, storedNumber, storedText, tableRows, type SheetReading, type TableRow } from '../sheetValues';
import { rowRolls } from '../rolls';
import { RollButton } from '../RollButton';
import { Ticked } from '../Ticked';
import { namesApartAcross } from '@/utils/namesApart';
import { SectionFrame } from './SectionFrame';
import { PACKAGE_TABLE, PACKAGE_TABLE_LABEL } from './tableClasses';

function cell(column: PackageColumn, row: TableRow, values: PackageSheetValues): ReactNode {
  const value = row.cells.get(column.id);
  switch (column.type) {
    case 'computed': return <span className={PACKAGE_TABLE_LABEL}>{formulaText(row.ref === null ? null : values.cell(row.ref.table, row.ref.row, column.id))}</span>;
    case 'number': return numberText(storedNumber(value));
    case 'boolean': return <Ticked ticked={value === true} />;
    case 'select': return optionLabel(column.options, value);
    case 'text': return storedText(value);
    default: return null;
  }
}

export const TableSection: React.FC<{ section: PackageTableSection; reading: SheetReading }> = ({ section, reading }) => {
  const rows = tableRows(section, reading.stored);
  const onRoll = reading.roll;
  const listed = packageRowRolls(section).length;
  const rolls = onRoll !== null && listed > 0;
  // With several rolls on a row, each button shows its label, so they can be told apart.
  const labelled = listed > 1;

  const made = rolls ? rows.map((row) => rowRolls(section, row, reading.values)) : [];
  const rollNames = namesApartAcross(made.map((ofRow) => ofRow.map((roll) => roll.name)));

  const rollFor = (index: number): ReactNode => {
    if (!onRoll) return null;
    if (!labelled) return made[index].map((roll, place) => <RollButton key={roll.name} roll={roll} called={rollNames[index][place]} onRoll={onRoll} />);
    return (
      <div className="flex items-center justify-end gap-1 whitespace-nowrap">
        {made[index].map((roll, place) => <RollButton key={roll.label ?? roll.name} roll={roll} called={rollNames[index][place]} onRoll={onRoll} text={roll.label} />)}
      </div>
    );
  };

  return (
    <SectionFrame title={section.title} gmOnly={section.gmOnly === true}>
      {rows.length === 0 ? (
        <p className="p-4 text-center text-stone-gray">No rows yet.</p>
      ) : (
        <div className="relative p-4 overflow-x-auto">
          <table className={PACKAGE_TABLE}>
            <thead>
              <tr className="bg-moss-green/10 border-b-2 border-moss-green/30">
                {section.columns.map((column) => (
                  <th key={column.id} scope="col" className="px-3 py-2 text-left font-semibold text-brand-ink"><span className={PACKAGE_TABLE_LABEL}>{column.label}</span></th>
                ))}
                {rolls && <th scope="col" className="w-0 px-1"><span className="sr-only">{labelled ? 'Rolls' : 'Roll'}</span></th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={row.key} className={`border-b border-stone-gray/20 ${index % 2 === 0 ? 'bg-ink/5' : ''}`}>
                  {section.columns.map((column) => (column.type === 'label' ? (
                    <th key={column.id} scope="row" className="px-3 py-2 text-left font-medium text-ink"><span className={PACKAGE_TABLE_LABEL}>{storedText(row.labels.get(column.id))}</span></th>
                  ) : (
                    <td key={column.id} className="px-3 py-2 text-ink">{cell(column, row, reading.values)}</td>
                  )))}
                  {rolls && <td className="px-1 py-1 text-right">{rollFor(index)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SectionFrame>
  );
};
