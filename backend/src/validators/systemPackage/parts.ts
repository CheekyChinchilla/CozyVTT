/**
 * The parts of a game system package, found once for everything that asks:
 * its fields with where each is written, its formulas and its dice texts;
 * and the same of its creatures, a small sheet of their own.
 *
 * A path here is the place in the file, as the reader's issues give it:
 * keys and list positions with dots between them.
 */

import { pathText, type PackagePath } from './issues';
import { dicePlaceholders } from '../../utils/rules/packageSheet';
import type {
  PackageCreatureSection, PackageField, PackageInitiative, PackageRoll, PackageSection, PackageTableSection, SystemPackage,
} from './schema';

/**
 * A part of the sheet that has an id of its own on a character's sheet: a
 * field of a group, or a section that is a table, a list, a text or a
 * resource.
 */
export interface PackagePart {
  readonly path: PackagePath;
  readonly part: PackageField | Exclude<PackageSection, { type: 'group' }>;
}

/** The parts of a list of sections written at `base`, in the order the file writes them. */
function partsOf(sections: readonly (PackageSection | PackageCreatureSection)[], base: PackagePath): PackagePart[] {
  return sections.flatMap((section, at): PackagePart[] => {
    const path = [...base, at];
    if (section.type !== 'group') return [{ path, part: section }];
    return section.fields.map((field, index) => ({ path: [...path, 'fields', index], part: field }));
  });
}

/** Every part of the sheet, in the order the file writes them. */
export function packageParts(definition: SystemPackage): PackagePart[] {
  return partsOf(definition.sheet.sections, ['sheet', 'sections']);
}

/** Every part of a creature, in the order the file writes them; none for a package without creatures. */
export function creatureParts(definition: SystemPackage): PackagePart[] {
  return definition.creatures === undefined ? [] : partsOf(definition.creatures.sections, ['creatures', 'sections']);
}

/**
 * What a formula is for: the value of a computed field, the maximum of a
 * resource, the number a field's roll is held against, the number one of a
 * table's row rolls is held against, or the value of a computed column in
 * each row.
 * The last two read the columns of their own row.
 */
export type PackageFormulaKind = 'computed' | 'maximum' | 'target' | 'rowTarget' | 'column';

export interface PackageFormula {
  readonly kind: PackageFormulaKind;
  /** The id of the field, resource or table the formula belongs to; of the column, for a computed column's. */
  readonly id: string;
  readonly path: string;
  readonly source: string;
}

/**
 * A part's roll buttons, each with the keys that lead to it from the part:
 * a field's `roll`; a table's `rowRoll` and each roll of its `rowRolls`, in
 * that order. A table that writes both is refused (check.ts), and until
 * then each of its rolls is checked and counted at its own place.
 */
function rollsOf(part: PackagePart['part']): { at: PackagePath; row: boolean; roll: PackageRoll }[] {
  if (part.type === 'number' || part.type === 'computed') return part.roll ? [{ at: ['roll'], row: false, roll: part.roll }] : [];
  if (part.type !== 'table') return [];
  const found: { at: PackagePath; row: boolean; roll: PackageRoll }[] = part.rowRoll ? [{ at: ['rowRoll'], row: true, roll: part.rowRoll }] : [];
  (part.rowRolls ?? []).forEach((roll, index) => found.push({ at: ['rowRolls', index], row: true, roll }));
  return found;
}

/**
 * Every formula of a package as the file wrote it, unread, in the order the
 * file writes them. A formula is a text here; its grammar, its limits and
 * what it may name are checked where formulas are read (formulas.ts).
 */
export function packageFormulas(definition: SystemPackage): PackageFormula[] {
  return formulasOf(packageParts(definition));
}

/**
 * Every formula of a package's creatures, in the order the file writes
 * them: those of their parts, and the maximum of their hit points.
 */
export function creatureFormulas(definition: SystemPackage): PackageFormula[] {
  const found = formulasOf(creatureParts(definition));
  const max = definition.creatures?.hitPoints?.max;
  if (typeof max === 'object') {
    found.push({ kind: 'maximum', id: 'hitPoints', path: pathText(['creatures', 'hitPoints', 'max', 'formula']), source: max.formula });
  }
  return found;
}

function formulasOf(parts: readonly PackagePart[]): PackageFormula[] {
  return parts.flatMap(({ path, part }): PackageFormula[] => {
    const found: PackageFormula[] = [];
    if (part.type === 'computed') {
      found.push({ kind: 'computed', id: part.id, path: pathText([...path, 'formula']), source: part.formula });
    }
    if (part.type === 'resource' && typeof part.max === 'object') {
      found.push({ kind: 'maximum', id: part.id, path: pathText([...path, 'max', 'formula']), source: part.max.formula });
    }
    if (part.type === 'table') {
      part.columns.forEach((column, index) => {
        if (column.type === 'computed') found.push({ kind: 'column', id: column.id, path: pathText([...path, 'columns', index, 'formula']), source: column.formula });
      });
    }
    for (const { at, row, roll } of rollsOf(part)) {
      if (roll.target !== undefined) found.push({ kind: row ? 'rowTarget' : 'target', id: part.id, path: pathText([...path, ...at, 'target']), source: roll.target });
    }
    return found;
  });
}

export interface PackageDiceString {
  readonly path: string;
  readonly source: string;
  /** What each `{...}` in the text names, without the braces. */
  readonly placeholders: string[];
}

/**
 * A dice text: where it is written, and what it may read. A roll's
 * `zeroPool` is a dice text of its own, listed straight after the roll's
 * `dice`, so whatever walks the dice texts meets it too.
 */
export interface PackageDice {
  readonly path: PackagePath;
  readonly source: string;
  /** The table whose row it rolls for, when it is a row roll: its placeholders may name that table's columns. */
  readonly table: PackageTableSection | null;
  /** Whether the roll is on a part that is for the GM only, and so may read what is. */
  readonly gmOnly: boolean;
  /** For a roll's `zeroPool`, the roll's own `dice`, which say whether it may have one; null for any other dice text. */
  readonly zeroPoolOf: string | null;
}

/** Each dice text of a package, in the order the file writes them, a roll's zeroPool after its dice: the initiative roll last. */
export function packageDice(definition: SystemPackage): PackageDice[] {
  return diceOf(packageParts(definition), definition.table?.initiative, ['table', 'initiative', 'expression']);
}

/** Each dice text of a package's creatures, in the order the file writes them, a roll's zeroPool after its dice: their initiative roll last. */
export function creatureDice(definition: SystemPackage): PackageDice[] {
  return diceOf(creatureParts(definition), definition.creatures?.initiative, ['creatures', 'initiative', 'expression']);
}

function diceOf(parts: readonly PackagePart[], initiative: PackageInitiative | undefined, initiativePath: PackagePath): PackageDice[] {
  const found = parts.flatMap(({ path, part }): PackageDice[] => {
    const table = part.type === 'table' ? part : null;
    const gmOnly = part.gmOnly === true;
    return rollsOf(part).flatMap(({ at, roll: { dice, zeroPool } }): PackageDice[] => {
      const texts: PackageDice[] = [{ path: [...path, ...at, 'dice'], source: dice, table, gmOnly, zeroPoolOf: null }];
      if (zeroPool !== undefined) texts.push({ path: [...path, ...at, 'zeroPool'], source: zeroPool, table, gmOnly, zeroPoolOf: dice });
      return texts;
    });
  });
  if (initiative?.kind === 'roll') found.push({ path: initiativePath, source: initiative.expression, table: null, gmOnly: false, zeroPoolOf: null });
  return found;
}

/** Every dice text of a package: the rolls of its fields, each roll's zeroPool, the row rolls of its tables (each of a list) and its initiative roll. */
export function packageDiceStrings(definition: SystemPackage): PackageDiceString[] {
  return packageDice(definition).map(({ path, source }) => ({ path: pathText(path), source, placeholders: dicePlaceholders(source) }));
}
