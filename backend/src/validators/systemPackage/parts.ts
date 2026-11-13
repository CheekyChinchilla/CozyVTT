/**
 * The parts of a game system package, found once for everything that asks:
 * its fields with where each is written, its formulas and its dice texts.
 *
 * A path here is the place in the file, as the reader's issues give it:
 * keys and list positions with dots between them.
 */

import { pathText, type PackagePath } from './issues';
import type { PackageField, PackageRoll, PackageSection, PackageTableSection, SystemPackage } from './schema';

/**
 * A part of the sheet that has an id of its own on a character's sheet: a
 * field of a group, or a section that is a table, a list, a text or a
 * resource.
 */
export interface PackagePart {
  readonly path: PackagePath;
  readonly part: PackageField | Exclude<PackageSection, { type: 'group' }>;
}

/** Every part of the sheet, in the order the file writes them. */
export function packageParts(definition: SystemPackage): PackagePart[] {
  return definition.sheet.sections.flatMap((section, at): PackagePart[] => {
    const path = ['sheet', 'sections', at];
    if (section.type !== 'group') return [{ path, part: section }];
    return section.fields.map((field, index) => ({ path: [...path, 'fields', index], part: field }));
  });
}

/**
 * What a formula is for: the value of a computed field, the maximum of a
 * resource, the number a field's roll is held against, or the number a
 * table's row roll is held against, which reads the columns of its own row.
 */
export type PackageFormulaKind = 'computed' | 'maximum' | 'target' | 'rowTarget';

export interface PackageFormula {
  readonly kind: PackageFormulaKind;
  /** The id of the field, resource or table the formula belongs to. */
  readonly id: string;
  readonly path: string;
  readonly source: string;
}

/** A part's roll button, when it has one, and the key it is written under. */
function rollOf(part: PackagePart['part']): { key: 'roll' | 'rowRoll'; roll: PackageRoll } | null {
  if ((part.type === 'number' || part.type === 'computed') && part.roll) return { key: 'roll', roll: part.roll };
  if (part.type === 'table' && part.rowRoll) return { key: 'rowRoll', roll: part.rowRoll };
  return null;
}

/**
 * Every formula of a package as the file wrote it, unread, in the order the
 * file writes them. A formula is a text here; its grammar, its limits and
 * what it may name are checked where formulas are read (formulas.ts).
 */
export function packageFormulas(definition: SystemPackage): PackageFormula[] {
  return packageParts(definition).flatMap(({ path, part }): PackageFormula[] => {
    const found: PackageFormula[] = [];
    if (part.type === 'computed') {
      found.push({ kind: 'computed', id: part.id, path: pathText([...path, 'formula']), source: part.formula });
    }
    if (part.type === 'resource' && typeof part.max === 'object') {
      found.push({ kind: 'maximum', id: part.id, path: pathText([...path, 'max', 'formula']), source: part.max.formula });
    }
    const button = rollOf(part);
    if (button?.roll.target !== undefined) {
      found.push({
        kind: button.key === 'rowRoll' ? 'rowTarget' : 'target',
        id: part.id,
        path: pathText([...path, button.key, 'target']),
        source: button.roll.target,
      });
    }
    return found;
  });
}

/** A placeholder in a dice text: braces around what it names, with nothing inside them that is a brace. */
const PLACEHOLDER = /\{([^{}]*)\}/g;

/** What the placeholders of a dice text name, each once, in the order they are written. */
export function dicePlaceholders(source: string): string[] {
  return [...new Set([...source.matchAll(PLACEHOLDER)].map((match) => match[1]))];
}

/** A dice text with `value` in place of each placeholder. */
export function diceWithPlaceholders(source: string, value: string): string {
  return source.replace(PLACEHOLDER, value);
}

/** A dice text with the number `valueOf` gives for each placeholder in its place. */
export function diceWithValues(source: string, valueOf: (placeholder: string) => number): string {
  return source.replace(PLACEHOLDER, (_whole, placeholder: string) => String(valueOf(placeholder)));
}

export interface PackageDiceString {
  readonly path: string;
  readonly source: string;
  /** What each `{...}` in the text names, without the braces. */
  readonly placeholders: string[];
}

/** A dice text: where it is written, and what it may read. */
export interface PackageDice {
  readonly path: PackagePath;
  readonly source: string;
  /** The table whose row it rolls for, when it is a row roll: its placeholders may name that table's columns. */
  readonly table: PackageTableSection | null;
  /** Whether the roll is on a part that is for the GM only, and so may read what is. */
  readonly gmOnly: boolean;
}

/** Each dice text of a package, in the order the file writes them: the initiative roll last. */
export function packageDice(definition: SystemPackage): PackageDice[] {
  const found = packageParts(definition).flatMap(({ path, part }): PackageDice[] => {
    const button = rollOf(part);
    if (!button) return [];
    return [{
      path: [...path, button.key, 'dice'],
      source: button.roll.dice,
      table: part.type === 'table' ? part : null,
      gmOnly: part.gmOnly === true,
    }];
  });
  const initiative = definition.table?.initiative;
  if (initiative?.kind === 'roll') {
    found.push({ path: ['table', 'initiative', 'expression'], source: initiative.expression, table: null, gmOnly: false });
  }
  return found;
}

/** Every dice text of a package: the rolls of its fields, the row rolls of its tables and its initiative roll. */
export function packageDiceStrings(definition: SystemPackage): PackageDiceString[] {
  return packageDice(definition).map(({ path, source }) => ({ path: pathText(path), source, placeholders: dicePlaceholders(source) }));
}
