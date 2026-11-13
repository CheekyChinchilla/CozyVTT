/**
 * What one part of a game system package says of another, checked once the
 * file has the format's shape (schema.ts): ids used once, the name field a
 * text field, hit points a resource, every placeholder in a roll naming a
 * number the sheet has, every roll one the dice roller takes.
 *
 * Formulas are not read here. What a formula names, and whether formulas
 * read each other in a circle, is for the code that reads formulas.
 */

import {
  PACKAGE_FIELD_ID_PATTERN,
  PACKAGE_MAX_FIELDS,
  PACKAGE_MAX_FORMULAS,
  PACKAGE_MAX_OPTIONS_TOTAL,
} from '../game-systems/sheetLimits';
import { DiceParserError, parseDiceExpression } from '../../utils/dice-parser';
import {
  PACKAGE_RESOURCE_PARTS, packageIdProblem,
  type PackageColumn, type PackageTableSection, type SystemPackage,
} from './schema';
import {
  dicePlaceholders, diceWithPlaceholders, packageDice, packageFormulas, packageParts, pathText,
  type PackagePart, type PackagePath,
} from './parts';

export interface PackageIssue {
  /** Where in the file: keys and list positions with dots between them; empty for the file as a whole. */
  path: string;
  /** Why, as a sentence. It repeats nothing of the file but an id, which holds only lowercase letters, digits and underscores. */
  reason: string;
}

const count = (value: number): string => value.toLocaleString('en-US');

/** Text from outside this file as a reason may carry it: printable ASCII, and not much of it. */
function plain(text: string): string {
  return text.replace(/[^\x20-\x7e]/g, '?').slice(0, 200);
}

/** `one` or `many` after a number. */
const plural = (value: number, one: string, many: string): string => `${value} ${value === 1 ? one : many}`;

class Issues {
  readonly found: PackageIssue[] = [];

  add(path: PackagePath, reason: string): void {
    this.found.push({ path: pathText(path), reason });
  }
}

/** Holds each id of one namespace to being used once. */
class Namespace {
  private readonly first = new Map<string, string>();

  constructor(private readonly issues: Issues) {}

  take(id: string, path: PackagePath): void {
    const earlier = this.first.get(id);
    if (earlier === undefined) this.first.set(id, pathText(path));
    else this.issues.add(path, `The id "${id}" is already used at ${earlier}.`);
  }
}

function checkCounts(definition: SystemPackage, issues: Issues): void {
  const fields = definition.sheet.sections.reduce((sum, section) => sum + (section.type === 'group' ? section.fields.length : 0), 0);
  if (fields > PACKAGE_MAX_FIELDS) {
    issues.add(['sheet', 'sections'], `A package can have ${count(PACKAGE_MAX_FIELDS)} fields; this one has ${count(fields)}.`);
  }
  const formulas = packageFormulas(definition).length;
  if (formulas > PACKAGE_MAX_FORMULAS) {
    issues.add(['sheet'], `A package can have ${count(PACKAGE_MAX_FORMULAS)} formulas; this one has ${count(formulas)}.`);
  }
  const options = packageParts(definition).reduce((sum, { part }) => {
    if (part.type === 'select') return sum + part.options.length;
    if (part.type !== 'table') return sum;
    return part.columns.reduce((inTable, column) => inTable + (column.type === 'select' ? column.options.length : 0), sum);
  }, 0);
  if (options > PACKAGE_MAX_OPTIONS_TOTAL) {
    issues.add(['sheet'], `A package can have ${count(PACKAGE_MAX_OPTIONS_TOTAL)} select options; this one has ${count(options)}.`);
  }
}

/** Ids are used once: a section's, a field's and a lookup's across the package, a column's and a row's within their table. */
function checkIds(definition: SystemPackage, issues: Issues): void {
  const ids = new Namespace(issues);
  definition.sheet.sections.forEach((section, at) => {
    const path = ['sheet', 'sections', at];
    ids.take(section.id, [...path, 'id']);
    if (section.type === 'group') {
      section.fields.forEach((field, index) => ids.take(field.id, [...path, 'fields', index, 'id']));
    }
    if (section.type === 'table') {
      const columns = new Namespace(issues);
      section.columns.forEach((column, index) => columns.take(column.id, [...path, 'columns', index, 'id']));
      const rows = new Namespace(issues);
      (section.fixedRows ?? []).forEach((row, index) => rows.take(row.id, [...path, 'fixedRows', index, 'id']));
    }
  });
  for (const id of Object.keys(definition.lookups ?? {})) {
    const problem = packageIdProblem(id);
    if (problem) issues.add(['lookups', id], problem);
    else ids.take(id, ['lookups', id]);
  }
  const presets = new Set<string>();
  (definition.presets ?? []).forEach((preset, index) => {
    if (presets.has(preset.name)) issues.add(['presets', index, 'name'], 'An earlier preset has this name.');
    presets.add(preset.name);
  });
}

function checkBounds(bounds: { min?: number; max?: number; default?: number }, path: PackagePath, issues: Issues): void {
  const { min, max } = bounds;
  if (min !== undefined && max !== undefined && max < min) issues.add([...path, 'max'], 'This is less than min.');
  if (bounds.default !== undefined && ((min !== undefined && bounds.default < min) || (max !== undefined && bounds.default > max))) {
    issues.add([...path, 'default'], 'This is outside min and max.');
  }
}

function checkOptions(options: readonly string[], path: PackagePath, issues: Issues): void {
  const seen = new Set<string>();
  options.forEach((option, index) => {
    if (seen.has(option)) issues.add([...path, 'options', index], 'This repeats an earlier option.');
    seen.add(option);
  });
}

function checkTable(table: PackageTableSection, path: PackagePath, issues: Issues): void {
  const labelColumns = table.columns.filter((column) => column.type === 'label').length;
  table.columns.forEach((column, index) => {
    const at = [...path, 'columns', index];
    if (column.type === 'number') checkBounds(column, at, issues);
    if (column.type === 'select') checkOptions(column.options, at, issues);
    if (column.type === 'label' && table.rows === 'free') issues.add([...at, 'type'], 'A label column belongs to a table with fixed rows.');
  });
  if (table.rows === 'free') {
    if (table.fixedRows !== undefined) issues.add([...path, 'fixedRows'], 'A table with free rows has no fixedRows.');
    return;
  }
  if (labelColumns === 0) issues.add([...path, 'columns'], 'A table with fixed rows needs a label column to name them.');
  if (table.fixedRows === undefined || table.fixedRows.length === 0) {
    issues.add([...path, 'fixedRows'], 'A table with fixed rows lists at least one row in fixedRows.');
    return;
  }
  if (labelColumns === 0) return;
  table.fixedRows.forEach((row, index) => {
    if (row.labels.length !== labelColumns) {
      issues.add(
        [...path, 'fixedRows', index, 'labels'],
        `This row has ${plural(row.labels.length, 'label', 'labels')}; the table has ${plural(labelColumns, 'label column', 'label columns')}.`,
      );
    }
  });
}

function checkParts(parts: readonly PackagePart[], issues: Issues): void {
  for (const { path, part } of parts) {
    if (part.type === 'number') checkBounds(part, path, issues);
    if (part.type === 'select') checkOptions(part.options, path, issues);
    if (part.type === 'table') checkTable(part, path, issues);
  }
}

function checkLookups(definition: SystemPackage, issues: Issues): void {
  for (const [id, rows] of Object.entries(definition.lookups ?? {})) {
    rows.forEach(([lowest, highest], index) => {
      if (lowest > highest) issues.add(['lookups', id, index], 'This row\'s lowest number is above its highest.');
    });
  }
}

/** The parts by id. A Map, so an id is never looked up as a property of an object. */
function partsById(parts: readonly PackagePart[]): Map<string, PackagePart['part']> {
  // The first of an id wins; a second is refused as a duplicate elsewhere.
  const byId = new Map<string, PackagePart['part']>();
  for (const { part } of parts) if (!byId.has(part.id)) byId.set(part.id, part);
  return byId;
}

function checkReferences(definition: SystemPackage, byId: Map<string, PackagePart['part']>, issues: Issues): void {
  const nameField = byId.get(definition.sheet.nameField);
  if (nameField?.type !== 'text') issues.add(['sheet', 'nameField'], 'This names no text field of the sheet.');
  else if (nameField.gmOnly) issues.add(['sheet', 'nameField'], 'The name field cannot be for the GM only.');

  const hitPoints = definition.table?.hitPoints;
  if (hitPoints !== undefined && byId.get(hitPoints)?.type !== 'resource') {
    issues.add(['table', 'hitPoints'], 'This names no resource of the sheet.');
  }

  const initiative = definition.table?.initiative;
  if (initiative?.kind === 'field') {
    const type = byId.get(initiative.field)?.type;
    if (type !== 'number' && type !== 'computed') {
      issues.add(['table', 'initiative', 'field'], 'This names no number or computed field of the sheet.');
    }
  }
}

/** An id as the format writes one, without the pattern's anchors. */
const ID = PACKAGE_FIELD_ID_PATTERN.source.replace(/^\^|\$$/g, '');

/** An id, or an id and a part of it: `grit`, `stamina.current`. */
const PLACEHOLDER_SHAPE = new RegExp(`^(${ID})(?:\\.(${ID}))?$`);

/** A placeholder with a digit, a letter or another placeholder against it. */
const PLACEHOLDER_TOUCHING = /[0-9A-Za-z}]\{[^{}]*\}|\{[^{}]*\}[0-9A-Za-z{]/;

/** Whether a placeholder names a number the sheet has. */
function namesANumber(placeholder: string, byId: Map<string, PackagePart['part']>, columns: readonly PackageColumn[]): boolean {
  const match = PLACEHOLDER_SHAPE.exec(placeholder);
  if (!match) return false;
  const [, id, partName] = match;
  if (partName === undefined) {
    if (columns.some((column) => column.id === id && column.type === 'number')) return true;
    const type = byId.get(id)?.type;
    return type === 'number' || type === 'computed';
  }
  const resource = byId.get(id);
  if (resource?.type !== 'resource') return false;
  if (!(PACKAGE_RESOURCE_PARTS as readonly string[]).includes(partName)) return false;
  return partName !== 'temporary' || resource.temporary === true;
}

/**
 * Each dice text: its placeholders name numbers the sheet has, each stands
 * as a number of its own, and the text with 0 for each is a roll the dice
 * roller takes.
 */
function checkDice(definition: SystemPackage, byId: Map<string, PackagePart['part']>, issues: Issues): void {
  for (const { path, source, table } of packageDice(definition)) {
    const placeholders = dicePlaceholders(source);
    if (placeholders.some((placeholder) => !PLACEHOLDER_SHAPE.test(placeholder))) {
      issues.add(path, 'A placeholder is an id in braces, such as {grit}, or a part of a resource, such as {stamina.current}.');
      continue;
    }
    const unknown = placeholders.filter((placeholder) => !namesANumber(placeholder, byId, table?.columns ?? []));
    if (unknown.length > 0) {
      const what = table ? 'no number column of this table, no number or computed field' : 'no number or computed field';
      for (const placeholder of unknown) issues.add(path, `{${placeholder}} names ${what} and no part of a resource.`);
      continue;
    }
    if (PLACEHOLDER_TOUCHING.test(source)) {
      issues.add(path, 'A placeholder stands for a whole number, with an operator or nothing on each side.');
      continue;
    }
    try {
      parseDiceExpression(diceWithPlaceholders(source, '0'));
    } catch (error) {
      const why = error instanceof DiceParserError ? error.message : 'It is not a dice expression.';
      issues.add(path, `The dice roller does not take this roll, with 0 in place of each placeholder: ${plain(why)}`);
    }
  }
}

/** Everything a package that has the format's shape still gets wrong, in the order the checks are listed above. */
export function checkPackage(definition: SystemPackage): PackageIssue[] {
  const issues = new Issues();
  checkCounts(definition, issues);
  // Past its counts a package is not looked at further: the checks below
  // walk every part.
  if (issues.found.length > 0) return issues.found;
  const parts = packageParts(definition);
  const byId = partsById(parts);
  checkIds(definition, issues);
  checkParts(parts, issues);
  checkLookups(definition, issues);
  checkReferences(definition, byId, issues);
  checkDice(definition, byId, issues);
  return issues.found;
}
