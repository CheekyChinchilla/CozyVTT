/**
 * What replacing one version of a game system package with another changes
 * for the sheets already stored: the parts added, the parts taken away, and
 * the parts whose stored shape is no longer the same.
 *
 * "Stored shape" is the sheet schema's (packageSchema.ts): what a part's key
 * holds on a stored sheet. Wherever a value the old package stores would be
 * dropped or refused under the new one, the part is named here, and
 * packageChanges.test.ts holds each kind of change to the two schemas. The
 * report errs towards naming a change: a part of another type is always
 * named, though a short text fits a long one, and so is a resource that
 * starts storing a maximum or temporary points.
 *
 * What changes nothing stored is left out: labels, titles, the order of
 * anything, formulas, rolls, lookups, conditions, starting sheets, defaults,
 * a bound made wider, and an option, column, row, field or section added.
 *
 * The parts of a creature (the package's `creatures` block, whose values a
 * stat block keeps) are compared the same way, apart from the sheet's,
 * since a creature's ids may repeat the sheet's: a block added gives parts
 * added, and a block taken away takes every part of it away.
 *
 * Ids are compared in Maps and Sets, never as the keys of an object.
 */

import { packageNumberBounds, packageResourceStores } from '../utils/rules/packageSheet';
import { creatureSheetDefinition } from '../utils/rules/packageCreatures';
import type {
  PackageColumn, PackageField, PackageOption, PackageSection, PackageTableSection, SystemPackage,
} from '../utils/rules/packageDefinition';

type SheetPart = PackageField | Exclude<PackageSection, { type: 'group' }>;

/** The type a part is written with in the package. */
export type PackagePartType = SheetPart['type'];

export interface PackagePartRef {
  id: string;
  type: PackagePartType;
}

/** A part taken away. `stored` is false for a computed field, which a sheet never held a value for. */
export interface PackagePartRemoved extends PackagePartRef {
  stored: boolean;
}

/** One way a part's stored shape differs. `column` is there when it is a column of a table that differs. */
export type StoredShapeChange =
  /** The part is of another type; a value of the old type may not be one of the new. */
  | { kind: 'type'; from: PackagePartType; to: PackagePartType }
  /** A text that is now the character's name, which cannot be empty and is shorter than other text. */
  | { kind: 'nameField' }
  /** A number whose lowest value is higher, whose highest is lower, or which must now be whole. */
  | { kind: 'bounds'; column?: string }
  /** Choices a select no longer has. */
  | { kind: 'optionsRemoved'; options: string[]; column?: string }
  /** A resource that now stores, or no longer stores, its maximum or its temporary points. */
  | { kind: 'resourceParts'; gained: string[]; lost: string[] }
  /** A list whose entries can no longer be ticked. */
  | { kind: 'checkableRemoved' }
  /** A table whose rows were the package's and are now the player's, or the other way about. */
  | { kind: 'tableRows'; from: 'fixed' | 'free'; to: 'fixed' | 'free' }
  /** Columns a table no longer stores: taken away, or made labels. */
  | { kind: 'columnsRemoved'; columns: string[] }
  /** A column of another type. */
  | { kind: 'columnType'; column: string; from: PackageColumn['type']; to: PackageColumn['type'] }
  /** Rows the package no longer fixes in a table. */
  | { kind: 'rowsRemoved'; rows: string[] };

export interface PackagePartChanged extends PackagePartRef {
  changes: StoredShapeChange[];
}

/** The parts of a creature added, taken away and changed, each list as the sheet's is. A creature has no part only the GM reads. */
export interface CreaturePartsReport {
  added: PackagePartRef[];
  removed: PackagePartRemoved[];
  changed: PackagePartChanged[];
}

export interface PackageChangeReport {
  /** Parts the new package has and the old did not, in the new package's order. */
  added: PackagePartRef[];
  /** Parts the old package had and the new does not, in the old package's order. */
  removed: PackagePartRemoved[];
  /** Parts of both whose stored shape differs, in the old package's order, with the old type. */
  changed: PackagePartChanged[];
  /** Parts of both that only the GM reads now (`true`), or that everyone now reads (`false`). Nothing stored changes; the second shows players what a GM wrote. */
  gmOnlyChanged: { id: string; gmOnly: boolean }[];
  /** The same for the parts of a creature, whose values a stat block keeps. */
  creatures: CreaturePartsReport;
}

/** Every part of the sheet with an id of its own, by that id, in the package's order. The first of an id is the one a sheet holds. */
function partsOf(definition: SystemPackage): Map<string, SheetPart> {
  const parts = new Map<string, SheetPart>();
  for (const section of definition.sheet.sections) {
    for (const part of section.type === 'group' ? section.fields : [section]) if (!parts.has(part.id)) parts.set(part.id, part);
  }
  return parts;
}

type Bounded = { min?: number; max?: number; integer?: boolean };

/** Whether a number the old bounds take may be one the new refuse. */
function narrowed(before: Bounded, after: Bounded): boolean {
  const from = packageNumberBounds(before);
  const to = packageNumberBounds(after);
  return to.min > from.min || to.max < from.max || (to.integer && !from.integer);
}

/** The ids of the choices `after` no longer has. */
function optionsGone(before: readonly PackageOption[], after: readonly PackageOption[]): string[] {
  const kept = new Set(after.map((option) => option.id));
  return before.map((option) => option.id).filter((id) => !kept.has(id));
}

/** The columns of a table whose cells a sheet stores, by id: every column but a label. */
function storedColumns(table: PackageTableSection): Map<string, PackageColumn> {
  const columns = new Map<string, PackageColumn>();
  for (const column of table.columns) if (column.type !== 'label' && !columns.has(column.id)) columns.set(column.id, column);
  return columns;
}

const rowsOf = (table: PackageTableSection): 'fixed' | 'free' => (table.rows === 'free' ? 'free' : 'fixed');

function tableChanges(before: PackageTableSection, after: PackageTableSection): StoredShapeChange[] {
  // Rows by id and rows in a list share nothing a sheet stores.
  if (rowsOf(before) !== rowsOf(after)) return [{ kind: 'tableRows', from: rowsOf(before), to: rowsOf(after) }];

  const changes: StoredShapeChange[] = [];
  const now = storedColumns(after);
  const gone: string[] = [];
  const cells: StoredShapeChange[] = [];
  for (const [id, was] of storedColumns(before)) {
    const is = now.get(id);
    if (is === undefined) gone.push(id);
    else if (is.type !== was.type) cells.push({ kind: 'columnType', column: id, from: was.type, to: is.type });
    else if (was.type === 'number' && is.type === 'number') {
      if (narrowed(was, is)) cells.push({ kind: 'bounds', column: id });
    } else if (was.type === 'select' && is.type === 'select') {
      const options = optionsGone(was.options, is.options);
      if (options.length > 0) cells.push({ kind: 'optionsRemoved', options, column: id });
    }
  }
  if (gone.length > 0) changes.push({ kind: 'columnsRemoved', columns: gone });
  changes.push(...cells);

  if (rowsOf(before) === 'fixed') {
    const kept = new Set((after.fixedRows ?? []).map((row) => row.id));
    const rows = (before.fixedRows ?? []).map((row) => row.id).filter((id) => !kept.has(id));
    if (rows.length > 0) changes.push({ kind: 'rowsRemoved', rows: [...new Set(rows)] });
  }
  return changes;
}

/** How the stored shape of a part differs between two packages that both have it. */
function shapeChanges(before: SheetPart, after: SheetPart, becomesName: boolean): StoredShapeChange[] {
  if (before.type !== after.type) return [{ kind: 'type', from: before.type, to: after.type }];
  switch (before.type) {
    case 'text':
      return becomesName ? [{ kind: 'nameField' }] : [];
    case 'number':
      return after.type === 'number' && narrowed(before, after) ? [{ kind: 'bounds' }] : [];
    case 'select': {
      const options = after.type === 'select' ? optionsGone(before.options, after.options) : [];
      return options.length > 0 ? [{ kind: 'optionsRemoved', options }] : [];
    }
    case 'resource': {
      if (after.type !== 'resource') return [];
      const was = packageResourceStores(before);
      const is = packageResourceStores(after);
      const gained = [...is].filter((name) => !was.has(name));
      const lost = [...was].filter((name) => !is.has(name));
      const changes: StoredShapeChange[] = gained.length > 0 || lost.length > 0 ? [{ kind: 'resourceParts', gained, lost }] : [];
      // A current value below zero no longer fits.
      if (before.belowZero === true && after.belowZero !== true) changes.push({ kind: 'bounds' });
      return changes;
    }
    case 'list':
      return after.type === 'list' && before.checkable === true && after.checkable !== true ? [{ kind: 'checkableRemoved' }] : [];
    case 'table':
      return after.type === 'table' ? tableChanges(before, after) : [];
    // A long text and a true or false are stored one way only, and a computed field is not stored.
    case 'longtext':
    case 'boolean':
    case 'computed':
      return [];
  }
}

/** What replacing `before` with `after` changes for the sheets, and the creatures, `before` stored. Both are packages the reader accepted. */
export function packageChanges(before: SystemPackage, after: SystemPackage): PackageChangeReport {
  const { gmOnlyChanged: _none, ...creatures } = sheetChanges(creaturesOf(before), creaturesOf(after));
  return { ...sheetChanges(before, after), creatures };
}

/** A package's creature as a sheet of its own (rules/packageCreatures.ts); one with no parts for a package without creatures. */
function creaturesOf(definition: SystemPackage): SystemPackage {
  return creatureSheetDefinition(definition) ?? { ...definition, sheet: { nameField: '', sections: [] } };
}

/** What replacing `before` with `after` changes for the sheets `before` stored. */
function sheetChanges(before: SystemPackage, after: SystemPackage): Omit<PackageChangeReport, 'creatures'> {
  const was = partsOf(before);
  const is = partsOf(after);
  const report: Omit<PackageChangeReport, 'creatures'> = { added: [], removed: [], changed: [], gmOnlyChanged: [] };

  for (const [id, part] of is) if (!was.has(id)) report.added.push({ id, type: part.type });

  for (const [id, part] of was) {
    const next = is.get(id);
    if (next === undefined) {
      report.removed.push({ id, type: part.type, stored: part.type !== 'computed' });
      continue;
    }
    const becomesName = after.sheet.nameField === id && before.sheet.nameField !== id;
    const changes = shapeChanges(part, next, becomesName);
    if (changes.length > 0) report.changed.push({ id, type: part.type, changes });
    if ((part.gmOnly === true) !== (next.gmOnly === true)) report.gmOnlyChanged.push({ id, gmOnly: next.gmOnly === true });
  }
  return report;
}

/**
 * Whether the update would drop or refuse a value some stored sheet may
 * hold: a part that stored one is gone, or a part's stored shape differs.
 * Such a value moves to the sheet's record of values no longer on the
 * sheet when the update is made (retiredValues.ts).
 */
export function changesStoredSheets(report: PackageChangeReport): boolean {
  return report.changed.length > 0 || report.removed.some((part) => part.stored);
}

/**
 * Whether the update would drop or refuse a value some stored creature may
 * hold in its stat block: a creature part that stored one is gone, or a
 * creature part's stored shape differs.
 */
export function changesStoredCreatures(report: PackageChangeReport): boolean {
  return report.creatures.changed.length > 0 || report.creatures.removed.some((part) => part.stored);
}

/**
 * Whether the update would let everyone read what only the GM reads now: a
 * part of both packages stops being the GM's. A sheet may hold text the GM
 * wrote there for themselves, which its owner would then be sent. A part
 * that becomes the GM's shows nobody anything new.
 */
export function showsGmOnlyValues(report: PackageChangeReport): boolean {
  return report.gmOnlyChanged.some((part) => !part.gmOnly);
}
