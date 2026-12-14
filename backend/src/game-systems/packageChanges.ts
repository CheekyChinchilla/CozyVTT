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
 * anything, formulas, rolls, lookups, conditions, starting sheets and
 * defaults. A part that takes more than it did (a bound made wider, an
 * option, a stored column or a fixed row added, ticks, a current value
 * below zero, a text that is no longer the name) is named apart, under
 * `widened`: nothing stored changes, but a value the sheet's record of
 * values no longer on the sheet keeps may fit again, and an update or a
 * restore then brings it back (retiredValues.ts, valueBack).
 * packageChanges.test.ts holds the two to each other: a value that comes
 * back comes back to a part the report names. A creature's values never come
 * back from its notes, so a creature's parts have no `widened`.
 *
 * The parts of a creature (the package's `creatures` block, whose values a
 * stat block keeps) are compared the same way, apart from the sheet's,
 * since a creature's ids may repeat the sheet's: a block added gives parts
 * added, and a block taken away takes every part of it away.
 *
 * Ids are compared in Maps and Sets, never as the keys of an object.
 */

import { packageColumnStored, packageNumberBounds, packageResourceStores } from '../utils/rules/packageSheet';
import { creatureSheetDefinition } from '../utils/rules/packageCreatures';
import type {
  PackageColumn, PackageField, PackageFixedRow, PackageOption, PackageSection, PackageTableSection, SystemPackage,
} from '../utils/rules/packageDefinition';

type SheetPart = PackageField | Exclude<PackageSection, { type: 'group' }>;

/** The type a part is written with in the package. */
export type PackagePartType = SheetPart['type'];

/** A choice, a column or a row, by the id a sheet stores it under and the label the sheet shows for it. */
export interface PackageNamed {
  id: string;
  label: string;
}

/**
 * A part, by the id a sheet stores it under, its type, and what the sheet
 * shows for it: its label (a section's title) and the title of the group it
 * is in, null for a section of its own. Taken from the new package, but for
 * a part taken away, which has the old one's; a part changed has the old
 * type, as it always has.
 */
export interface PackagePartRef {
  id: string;
  type: PackagePartType;
  label: string;
  section: string | null;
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
  /** A number whose lowest value is higher, whose highest is lower, or which must now be whole: what it now takes. `min` and `max` are there where the package gives them. */
  | { kind: 'bounds'; column?: PackageNamed; min?: number; max?: number; integer: boolean }
  /** Choices a select no longer has, as the old package labelled them. */
  | { kind: 'optionsRemoved'; options: PackageNamed[]; column?: PackageNamed }
  /** A resource that now stores, or no longer stores, its maximum or its temporary points. */
  | { kind: 'resourceParts'; gained: string[]; lost: string[] }
  /** A list whose entries can no longer be ticked. */
  | { kind: 'checkableRemoved' }
  /** A table whose rows were the package's and are now the player's, or the other way about. */
  | { kind: 'tableRows'; from: 'fixed' | 'free'; to: 'fixed' | 'free' }
  /** Columns a table no longer stores: taken away, or made labels. */
  | { kind: 'columnsRemoved'; columns: PackageNamed[] }
  /** A column of another type. */
  | { kind: 'columnType'; column: PackageNamed; from: PackageColumn['type']; to: PackageColumn['type'] }
  /** Rows the package no longer fixes in a table, each by the label columns' texts. */
  | { kind: 'rowsRemoved'; rows: PackageNamed[] };

export interface PackagePartChanged extends PackagePartRef {
  changes: StoredShapeChange[];
}

/** One way a part takes more than it did. `column` is there when it is a column of a table that does. */
export type StoredShapeWidening =
  /** A number whose lowest value is lower, whose highest is higher, or which now takes fractions, and no narrower: what it now takes. */
  | { kind: 'bounds'; column?: PackageNamed; min?: number; max?: number; integer: boolean }
  /** Choices a select did not have, as the new package labels them. */
  | { kind: 'optionsAdded'; options: PackageNamed[]; column?: PackageNamed }
  /** Columns a table now stores: added, or a label made one that holds values. */
  | { kind: 'columnsAdded'; columns: PackageNamed[] }
  /** Rows the package now fixes in a table, each by the label columns' texts. */
  | { kind: 'rowsAdded'; rows: PackageNamed[] }
  /** A list whose entries can now be ticked. */
  | { kind: 'checkableAdded' }
  /** A resource whose current value may now go below zero. */
  | { kind: 'belowZero' }
  /** A text that no longer holds the character's name, so it may be empty or longer. */
  | { kind: 'nameFieldLeft' };

export interface PackagePartWidened extends PackagePartRef {
  widenings: StoredShapeWidening[];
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
  /** Parts of both of the same type that take more than they did, in the old package's order. */
  widened: PackagePartWidened[];
  /** Parts of both that only the GM reads now (`true`), or that everyone now reads (`false`). Nothing stored changes; the second shows players what a GM wrote. */
  gmOnlyChanged: { id: string; label: string; section: string | null; gmOnly: boolean }[];
  /** The same for the parts of a creature, whose values a stat block keeps. */
  creatures: CreaturePartsReport;
}

/** A part of the sheet and the title of the group it is in, null for a section of its own. */
interface Placed {
  part: SheetPart;
  section: string | null;
}

/** Every part of the sheet with an id of its own, by that id, in the package's order. The first of an id is the one a sheet holds. */
function partsOf(definition: SystemPackage): Map<string, Placed> {
  const parts = new Map<string, Placed>();
  for (const section of definition.sheet.sections) {
    if (section.type === 'group') {
      for (const part of section.fields) if (!parts.has(part.id)) parts.set(part.id, { part, section: section.title });
    } else if (!parts.has(section.id)) {
      parts.set(section.id, { part: section, section: null });
    }
  }
  return parts;
}

/** What the sheet shows for a part: a field's label, a section's title. */
const labelOf = (part: SheetPart): string => ('label' in part ? part.label : part.title);

const refOf = ({ part, section }: Placed): PackagePartRef => ({ id: part.id, type: part.type, label: labelOf(part), section });

type Bounded = { min?: number; max?: number; integer?: boolean };

/** Whether a number the old bounds take may be one the new refuse. */
function narrowed(before: Bounded, after: Bounded): boolean {
  const from = packageNumberBounds(before);
  const to = packageNumberBounds(after);
  return to.min > from.min || to.max < from.max || (to.integer && !from.integer);
}

/** Whether the new bounds take a number the old refused, and refuse none the old took. */
function widened(before: Bounded, after: Bounded): boolean {
  const from = packageNumberBounds(before);
  const to = packageNumberBounds(after);
  return !narrowed(before, after) && (to.min < from.min || to.max > from.max || (!to.integer && from.integer));
}

/** The choices `after` no longer has, as `before` labelled them. */
function optionsGone(before: readonly PackageOption[], after: readonly PackageOption[]): PackageNamed[] {
  const kept = new Set(after.map((option) => option.id));
  return before.filter((option) => !kept.has(option.id)).map(({ id, label }) => ({ id, label }));
}

/** The choices `after` has and `before` did not, as `after` labels them. */
const optionsNew = (before: readonly PackageOption[], after: readonly PackageOption[]): PackageNamed[] => optionsGone(after, before);

/** What a number part takes now: the bounds the package gives, and whether it is whole. */
function boundsOf(after: Bounded): { min?: number; max?: number; integer: boolean } {
  return {
    ...(after.min === undefined ? {} : { min: after.min }),
    ...(after.max === undefined ? {} : { max: after.max }),
    integer: packageNumberBounds(after).integer,
  };
}

/** A fixed row by the texts of the table's label columns, joined by a space; its id where it has none. */
function rowName(table: PackageTableSection, row: PackageFixedRow): PackageNamed {
  const texts = table.columns.flatMap((column) => {
    if (column.type !== 'label' || !Object.prototype.hasOwnProperty.call(row.labels, column.id)) return [];
    const text = row.labels[column.id];
    return typeof text === 'string' && text !== '' ? [text] : [];
  });
  return { id: row.id, label: texts.length > 0 ? texts.join(' ') : row.id };
}

/** The columns of a table whose cells a sheet stores, by id: every column but a label and a computed one (packageColumnStored). */
function storedColumns(table: PackageTableSection): Map<string, PackageColumn> {
  const columns = new Map<string, PackageColumn>();
  for (const column of table.columns) if (packageColumnStored(column) && !columns.has(column.id)) columns.set(column.id, column);
  return columns;
}

const rowsOf = (table: PackageTableSection): 'fixed' | 'free' => (table.rows === 'free' ? 'free' : 'fixed');

function tableChanges(before: PackageTableSection, after: PackageTableSection): StoredShapeChange[] {
  // Rows by id and rows in a list share nothing a sheet stores.
  if (rowsOf(before) !== rowsOf(after)) return [{ kind: 'tableRows', from: rowsOf(before), to: rowsOf(after) }];

  const changes: StoredShapeChange[] = [];
  const now = storedColumns(after);
  const gone: PackageNamed[] = [];
  const cells: StoredShapeChange[] = [];
  for (const [id, was] of storedColumns(before)) {
    const is = now.get(id);
    if (is === undefined) gone.push({ id, label: was.label });
    else if (is.type !== was.type) cells.push({ kind: 'columnType', column: { id, label: is.label }, from: was.type, to: is.type });
    else if (was.type === 'number' && is.type === 'number') {
      if (narrowed(was, is)) cells.push({ kind: 'bounds', column: { id, label: is.label }, ...boundsOf(is) });
    } else if (was.type === 'select' && is.type === 'select') {
      const options = optionsGone(was.options, is.options);
      if (options.length > 0) cells.push({ kind: 'optionsRemoved', options, column: { id, label: is.label } });
    }
  }
  if (gone.length > 0) changes.push({ kind: 'columnsRemoved', columns: gone });
  changes.push(...cells);

  if (rowsOf(before) === 'fixed') {
    const kept = new Set((after.fixedRows ?? []).map((row) => row.id));
    const rows = new Map<string, PackageNamed>();
    for (const row of before.fixedRows ?? []) if (!kept.has(row.id) && !rows.has(row.id)) rows.set(row.id, rowName(before, row));
    if (rows.size > 0) changes.push({ kind: 'rowsRemoved', rows: [...rows.values()] });
  }
  return changes;
}

/** How a table of the same rows takes more than it did: columns it now stores, cells that take more, fixed rows added. */
function tableWidenings(before: PackageTableSection, after: PackageTableSection): StoredShapeWidening[] {
  if (rowsOf(before) !== rowsOf(after)) return [];
  const widenings: StoredShapeWidening[] = [];
  const was = storedColumns(before);
  const added: PackageNamed[] = [];
  const cells: StoredShapeWidening[] = [];
  for (const [id, is] of storedColumns(after)) {
    const old = was.get(id);
    if (old === undefined) added.push({ id, label: is.label });
    else if (old.type === 'number' && is.type === 'number') {
      if (widened(old, is)) cells.push({ kind: 'bounds', column: { id, label: is.label }, ...boundsOf(is) });
    } else if (old.type === 'select' && is.type === 'select') {
      const options = optionsNew(old.options, is.options);
      if (options.length > 0) cells.push({ kind: 'optionsAdded', options, column: { id, label: is.label } });
    }
  }
  if (added.length > 0) widenings.push({ kind: 'columnsAdded', columns: added });
  widenings.push(...cells);

  if (rowsOf(after) === 'fixed') {
    const had = new Set((before.fixedRows ?? []).map((row) => row.id));
    const rows = new Map<string, PackageNamed>();
    for (const row of after.fixedRows ?? []) if (!had.has(row.id) && !rows.has(row.id)) rows.set(row.id, rowName(after, row));
    if (rows.size > 0) widenings.push({ kind: 'rowsAdded', rows: [...rows.values()] });
  }
  return widenings;
}

/** How a part of the same type in both packages takes more than it did. `leavesName` for a text that held the name and no longer does. */
function shapeWidenings(before: SheetPart, after: SheetPart, leavesName: boolean): StoredShapeWidening[] {
  if (before.type !== after.type) return [];
  switch (before.type) {
    case 'text':
      return leavesName ? [{ kind: 'nameFieldLeft' }] : [];
    case 'number':
      return after.type === 'number' && widened(before, after) ? [{ kind: 'bounds', ...boundsOf(after) }] : [];
    case 'select': {
      const options = after.type === 'select' ? optionsNew(before.options, after.options) : [];
      return options.length > 0 ? [{ kind: 'optionsAdded', options }] : [];
    }
    case 'resource':
      // A maximum or temporary points it now stores are named among its changes (resourceParts).
      return after.type === 'resource' && before.belowZero !== true && after.belowZero === true ? [{ kind: 'belowZero' }] : [];
    case 'list':
      return after.type === 'list' && before.checkable !== true && after.checkable === true ? [{ kind: 'checkableAdded' }] : [];
    case 'table':
      return after.type === 'table' ? tableWidenings(before, after) : [];
    case 'longtext':
    case 'boolean':
    case 'computed':
      return [];
  }
}

/** How the stored shape of a part differs between two packages that both have it. */
function shapeChanges(before: SheetPart, after: SheetPart, becomesName: boolean): StoredShapeChange[] {
  if (before.type !== after.type) return [{ kind: 'type', from: before.type, to: after.type }];
  switch (before.type) {
    case 'text':
      return becomesName ? [{ kind: 'nameField' }] : [];
    case 'number':
      return after.type === 'number' && narrowed(before, after) ? [{ kind: 'bounds', ...boundsOf(after) }] : [];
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
      // A current value below zero no longer fits: it now takes whole numbers from 0.
      if (before.belowZero === true && after.belowZero !== true) changes.push({ kind: 'bounds', min: 0, integer: true });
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
  const { gmOnlyChanged: _none, widened: _neverBack, ...creatures } = sheetChanges(creaturesOf(before), creaturesOf(after));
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
  const report: Omit<PackageChangeReport, 'creatures'> = { added: [], removed: [], changed: [], widened: [], gmOnlyChanged: [] };

  for (const [id, placed] of is) if (!was.has(id)) report.added.push(refOf(placed));

  for (const [id, old] of was) {
    const next = is.get(id);
    if (next === undefined) {
      report.removed.push({ ...refOf(old), stored: old.part.type !== 'computed' });
      continue;
    }
    const becomesName = after.sheet.nameField === id && before.sheet.nameField !== id;
    const changes = shapeChanges(old.part, next.part, becomesName);
    if (changes.length > 0) report.changed.push({ ...refOf(next), type: old.part.type, changes });
    const leavesName = before.sheet.nameField === id && after.sheet.nameField !== id;
    const widenings = shapeWidenings(old.part, next.part, leavesName);
    if (widenings.length > 0) report.widened.push({ ...refOf(next), widenings });
    if ((old.part.gmOnly === true) !== (next.part.gmOnly === true)) {
      const { label, section } = refOf(next);
      report.gmOnlyChanged.push({ id, label, section, gmOnly: next.part.gmOnly === true });
    }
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
