/**
 * rules/packageCreatures.ts
 * The creatures of a game system package, as its `creatures` block describes
 * them. A creature is a small sheet of its own: the block's sections are its
 * sheet, its formulas are read by rules/packageSheet.ts as a sheet's are, its
 * initiative is settled by rules/packageInitiative.ts as a character's is,
 * and its values are kept in its stat block under `values`, keyed by the
 * ids of its parts.
 *
 * ---------------------------------------------------------------------------
 * DUPLICATED FILE — these two copies must stay byte-for-byte identical:
 *   frontend/src/utils/rules/packageCreatures.ts
 *   backend/src/utils/rules/packageCreatures.ts
 * ---------------------------------------------------------------------------
 * The server's package reader and registry entry, and the page's creature
 * screens, read a package's creatures by this file, so the two cannot
 * disagree. It imports the package's sheet, its initiative, its type and the
 * shape of an initiative answer, by paths that are the same in both
 * projects, and nothing else. keepInStep.test.ts compares the two copies.
 *
 * A stat block and its values are written by a stranger: each object is
 * read through its own keys, never through a member every object has.
 */

import type { InitiativeResolution } from './initiative';
import {
  buildPackageSheet, packageColumnStored, type PackageSheet, type PackageSheetOptions, type PackageSheetPath, type PackageSheetResult,
} from './packageSheet';
import { packageInitiative } from './packageInitiative';
import type { PackageColumn, PackageField, PackageSection, SystemPackage } from './packageDefinition';

/**
 * The most hit points a stat block may give a creature. The same number as
 * STAT_BLOCK_LIMITS.maxHitPoints, which this file cannot import; a test
 * holds the two together.
 */
export const CREATURE_HIT_POINTS_MAX = 99_999;

/**
 * The id a creature's hit points are worked out under when the package
 * gives a formula for their maximum. No id a package can write has a
 * space, so no formula or placeholder of the package can name it.
 */
const HIT_POINTS = 'hit points';

/** Whether `value` is an object that is no list. */
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The value under one of an object's own keys; undefined for any other. */
function own(value: unknown, key: string): unknown {
  return isRecord(value) && Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined;
}

/**
 * A package's creature as a package of its own, for what reads a sheet: its
 * sections as the sheet, its initiative as the table's, and the package's
 * lookups. It names no field and has no starting sheets. Null for a package
 * without creatures.
 */
export function creatureSheetDefinition(definition: SystemPackage): SystemPackage | null {
  const creatures = definition.creatures;
  if (creatures === undefined) return null;
  return {
    cozyVttPackage: definition.cozyVttPackage,
    id: definition.id,
    name: definition.name,
    version: definition.version,
    licence: definition.licence,
    ...(definition.dice !== undefined ? { dice: definition.dice } : {}),
    sheet: { nameField: '', sections: creatures.sections },
    ...(creatures.initiative !== undefined ? { table: { initiative: creatures.initiative } } : {}),
    ...(definition.lookups !== undefined ? { lookups: definition.lookups } : {}),
  };
}

/**
 * Where an issue with a creature's formulas is in the package: a section of
 * the creature sheet is the block's own, and the section after them is the
 * one its hit points are worked out in.
 */
function creaturePath(path: PackageSheetPath, sections: number): PackageSheetPath {
  const [first, second, at, ...rest] = path;
  if (first !== 'sheet' || second !== 'sections' || typeof at !== 'number') return path;
  return at < sections ? ['creatures', 'sections', at, ...rest] : ['creatures', 'hitPoints', ...rest];
}

/**
 * The formulas of a package's creatures, read, as rules/packageSheet.ts
 * reads a sheet's, with the maximum of their hit points among them; null for
 * a package without creatures. A refusal gives each issue's place in the
 * package: `creatures.sections.<n>`, or `creatures.hitPoints.max.formula`.
 */
export function buildCreatureSheet(definition: SystemPackage, options: PackageSheetOptions = {}): PackageSheetResult | null {
  const sheet = creatureSheetDefinition(definition);
  const creatures = definition.creatures;
  if (sheet === null || creatures === undefined) return null;
  const max = creatures.hitPoints?.max;
  const sections: PackageSection[] = typeof max === 'object'
    ? [...creatures.sections, { id: HIT_POINTS, type: 'resource', title: HIT_POINTS, max }]
    : creatures.sections;
  const built = buildPackageSheet({ ...sheet, sheet: { nameField: '', sections } }, options);
  if (built.ok) return built;
  return { ok: false, issues: built.issues.map(({ path, reason }) => ({ path: creaturePath(path, creatures.sections.length), reason })) };
}

/**
 * A creature's initiative, from its stat block, as the package's
 * `creatures.initiative` says and `sheet` (buildCreatureSheet's) works the
 * numbers out: from the stat block's values, and only for a stat block that
 * names this package. Null where the package gives no rule, for any other
 * stat block, and where the values give no answer.
 */
export function creatureInitiative(definition: SystemPackage, sheet: PackageSheet | null): (statBlock: unknown) => InitiativeResolution | null {
  const creature = creatureSheetDefinition(definition);
  if (creature === null || sheet === null) return () => null;
  const settle = packageInitiative(creature, sheet);
  return (statBlock) => (own(statBlock, 'gameSystem') === definition.id ? settle(own(statBlock, 'values')) : null);
}

/**
 * A creature's most hit points, from its values: the number the package
 * fixes, or the whole number its formula comes to, from 1 to
 * CREATURE_HIT_POINTS_MAX. Null where the package gives none, and where the
 * values give no answer within those.
 */
export function creatureHitPointMaximum(definition: SystemPackage, sheet: PackageSheet | null, values: unknown): number | null {
  const max = definition.creatures?.hitPoints?.max;
  if (typeof max === 'number') return max;
  if (max === undefined || sheet === null) return null;
  const found = sheet.maximum(HIT_POINTS, isRecord(values) ? values : {});
  return found !== null && found >= 1 && found <= CREATURE_HIT_POINTS_MAX ? found : null;
}

/**
 * A value as a line shows it, when it is of the kind its part stores: text
 * as it is, a number, Yes or No, a choice by its option's label; null for
 * anything else, a computed field's, a computed column's and a label
 * column's among them.
 */
function shown(part: PackageField | PackageColumn, value: unknown): string | null {
  switch (part.type) {
    case 'text': return typeof value === 'string' && value !== '' ? value : null;
    case 'number': return typeof value === 'number' && Number.isFinite(value) ? String(value) : null;
    case 'boolean': return typeof value === 'boolean' ? (value ? 'Yes' : 'No') : null;
    case 'select': return part.options.find((option) => option.id === value)?.label ?? null;
    default: return null;
  }
}

/**
 * A creature's values as lines of text, each part under its label: a field
 * as "Grit: 60", a row of a table as "Knacks: Knack Climb, Value 70". A
 * choice is shown by its option's label. What a part does not hold, what is
 * of no kind a part stores and a computed field are left out. For a stat
 * block whose values are to be kept as text, where the package that reads
 * them is not there. Empty for a package without creatures, and for a
 * stat block with no values.
 */
export function creatureValuesAsText(definition: SystemPackage, statBlock: unknown): string {
  const sections = definition.creatures?.sections ?? [];
  const values = own(statBlock, 'values');
  const lines: string[] = [];
  for (const section of sections) {
    const stored = own(values, section.id);
    if (section.type === 'group') {
      for (const field of section.fields) {
        const text = shown(field, own(values, field.id));
        if (text !== null) lines.push(`${field.label}: ${text}`);
      }
      continue;
    }
    const cells = (row: unknown): string[] => section.columns.flatMap((column) => {
      const text = shown(column, own(row, column.id));
      return text === null ? [] : [`${column.label} ${text}`];
    });
    if (section.rows === 'fixed') {
      for (const fixed of section.fixedRows ?? []) {
        const filled = cells(own(stored, fixed.id));
        const named = section.columns.flatMap((column) => (column.type === 'label' ? [own(fixed.labels, column.id)] : []))
          .filter((label): label is string => typeof label === 'string');
        if (filled.length > 0) lines.push(`${section.title}, ${named.join(' ')}: ${filled.join(', ')}`);
      }
    } else if (Array.isArray(stored)) {
      for (const row of stored) {
        const filled = cells(row);
        if (filled.length > 0) lines.push(`${section.title}: ${filled.join(', ')}`);
      }
    }
  }
  return lines.join('\n');
}

/**
 * `values` held to what `definition`'s creature stores, and whether
 * anything was taken out: a value under a key the creature has no part
 * for, a cell under a column its table does not store (a label column
 * stores none), or a row its fixed table does not have. A computed field's
 * value, and a computed column's cell, is kept: it is worked out again from
 * the rest. The values schema drops such a piece with no word, so a save
 * holding one was drawn on another version of the package
 * (refuseDrawnEarlier on the server), and an editor redrawn on a new
 * version keeps only what this keeps.
 */
export function creatureValuesWithPlace(definition: SystemPackage, values: Readonly<Record<string, unknown>>): { kept: Record<string, unknown>; dropped: boolean } {
  const parts = new Map<string, PackageField | Exclude<PackageSection, { type: 'group' }>>();
  for (const section of definition.creatures?.sections ?? []) {
    for (const part of section.type === 'group' ? section.fields : [section]) if (!parts.has(part.id)) parts.set(part.id, part);
  }
  let dropped = false;
  const kept: [string, unknown][] = [];
  for (const key of Object.keys(values)) {
    const value = values[key];
    const part = parts.get(key);
    if (part === undefined) {
      dropped = true;
      continue;
    }
    if (part.type !== 'table') {
      kept.push([key, value]);
      continue;
    }
    // A computed column stores nothing (packageColumnStored), but a cell sent for one is no sign of another version.
    const keeps = new Set(part.columns.filter((column) => packageColumnStored(column) || column.type === 'computed').map((column) => column.id));
    const cellsKept = (row: unknown): unknown => {
      if (!isRecord(row)) return row;
      const cells = Object.keys(row).filter((cell) => cell === 'id' || keeps.has(cell));
      if (cells.length < Object.keys(row).length) dropped = true;
      return Object.fromEntries(cells.map((cell) => [cell, row[cell]]));
    };
    if (part.rows === 'fixed' && isRecord(value)) {
      const fixed = new Set((part.fixedRows ?? []).map((row) => row.id));
      const rows = Object.keys(value).filter((rowId) => {
        if (fixed.has(rowId)) return true;
        dropped = true;
        return false;
      });
      kept.push([key, Object.fromEntries(rows.map((rowId) => [rowId, cellsKept(value[rowId])]))]);
    } else if (part.rows !== 'fixed' && Array.isArray(value)) {
      kept.push([key, value.map(cellsKept)]);
    } else {
      kept.push([key, value]);
    }
  }
  return { kept: Object.fromEntries(kept), dropped };
}
