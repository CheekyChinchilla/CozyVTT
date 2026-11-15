/**
 * A group of fields on an installed game system's sheet, laid out in the
 * columns the package asks for from 640 px up, and in one column below
 * that. Four columns are two until 1,024 px: under that a quarter of the
 * sheet leaves a field too narrow for its label. A group none of whose
 * fields is drawn for this reader is not drawn.
 */

import React from 'react';
import type { PackageGroupSection } from '@/utils/rules/packageDefinition';
import type { SheetReading } from '../sheetValues';
import { FieldDisplay } from '../fields/FieldDisplay';
import { SectionFrame } from './SectionFrame';

/** The classes of a group of one to four columns, written out whole so the stylesheet has each. */
const COLUMNS = [
  'grid-cols-1',
  'grid-cols-1 sm:grid-cols-2',
  'grid-cols-1 sm:grid-cols-3',
  'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4',
] as const;

/** The classes for the columns a group asks for: one where it asks for none, or for a number it cannot have. */
export function groupColumns(columns: number | undefined): string {
  const count = typeof columns === 'number' && Number.isInteger(columns) ? Math.min(Math.max(columns, 1), COLUMNS.length) : 1;
  return COLUMNS[count - 1];
}

export const GroupSection: React.FC<{ section: PackageGroupSection; reading: SheetReading }> = ({ section, reading }) => {
  const fields = section.fields.filter(reading.shown);
  if (fields.length === 0) return null;
  return (
    <SectionFrame title={section.title} gmOnly={false}>
      <dl className={`p-4 grid gap-3 ${groupColumns(section.columns)}`}>
        {fields.map((field) => <FieldDisplay key={field.id} field={field} reading={reading} />)}
      </dl>
    </SectionFrame>
  );
};
