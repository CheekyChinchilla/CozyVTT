/**
 * A group of fields on an installed game system's sheet, laid out in the
 * columns the package asks for from 640 px up, and in one column below
 * that. Four columns are two until 1,024 px: under that a quarter of the
 * sheet leaves a field too narrow for its label. A group none of whose
 * fields is drawn for this reader is not drawn. A creature's stat block
 * lays the columns out by its own width instead (`columnClasses`).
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

/**
 * The classes of a creature group's columns: one in a narrow place, and up
 * to as many as the package asks for as the place widens, by its own width
 * (an ancestor marked `@container`). A creature's stat block and its editor
 * are drawn in panels narrower than a sheet. Written out whole so the
 * stylesheet has each.
 */
const CREATURE_COLUMNS = [
  'grid-cols-1',
  'grid-cols-1 @xs:grid-cols-2',
  'grid-cols-1 @xs:grid-cols-2 @lg:grid-cols-3',
  'grid-cols-1 @xs:grid-cols-2 @2xl:grid-cols-4',
] as const;

/** How many of `classes` a group asking for `columns` takes: one where it asks for none, or for a number it cannot have. */
function columnsOf(classes: readonly string[], columns: number | undefined): string {
  const count = typeof columns === 'number' && Number.isInteger(columns) ? Math.min(Math.max(columns, 1), classes.length) : 1;
  return classes[count - 1];
}

/** The classes for the columns a group of a character's sheet asks for, by the screen's width. */
export function groupColumns(columns: number | undefined): string {
  return columnsOf(COLUMNS, columns);
}

/** The classes for the columns a group of a creature asks for, by its container's width. */
export function creatureColumns(columns: number | undefined): string {
  return columnsOf(CREATURE_COLUMNS, columns);
}

interface GroupSectionProps {
  section: PackageGroupSection;
  reading: SheetReading;
  /** The classes of the group's columns; the sheet's (groupColumns) where left out. */
  columnClasses?: string;
}

export const GroupSection: React.FC<GroupSectionProps> = ({ section, reading, columnClasses }) => {
  const fields = section.fields.filter(reading.shown);
  if (fields.length === 0) return null;
  return (
    <SectionFrame title={section.title} gmOnly={false}>
      <dl className={`p-4 grid gap-3 ${columnClasses ?? groupColumns(section.columns)}`}>
        {fields.map((field) => <FieldDisplay key={field.id} field={field} reading={reading} />)}
      </dl>
    </SectionFrame>
  );
};
