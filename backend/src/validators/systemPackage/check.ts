/**
 * What one part of a game system package says of another, checked once the
 * file has the format's shape (schema.ts): ids used once, the name field a
 * text field, hit points a resource, a number that goes back after a roll
 * with a value of its own to go back to, a table's rolls for each row written
 * once and each labelled once, every placeholder in a roll naming a
 * number the sheet has and standing where a number may, every roll one the
 * dice roller takes, a roll's zeroPool only where its dice can come to none,
 * and nothing every player sees reading what is for the GM only. A
 * package's creatures are held to the same, as a sheet of their own: their
 * ids, bounds, tables and rolls name only their own parts and the
 * package's lookups.
 *
 * Formulas are not read here. What a formula names, and whether formulas
 * read each other in a circle, is the next stage's to check (formulas.ts).
 */

import {
  PACKAGE_FIELD_ID_PATTERN,
  PACKAGE_MAX_CREATURE_FIELDS,
  PACKAGE_MAX_FIELDS,
  PACKAGE_MAX_FORMULAS,
  PACKAGE_MAX_OPTIONS_TOTAL,
} from '../game-systems/sheetLimits';
import { parseDiceExpression, rollDice } from '../../utils/dice-parser';
import { conditionKey } from '../../utils/rules/conditionNames';
import { packageIdProblem, type PackageColumn, type PackageOption, type PackageTableSection, type SystemPackage } from './schema';
import { dicePlaceholderUses, dicePlaceholders, diceWithUses, packageResourceReads } from '../../utils/rules/packageSheet';
import { Issues, pathText, type PackageIssue, type PackagePath } from './issues';
import {
  creatureDice, creatureFormulas, creatureParts, packageDice, packageFormulas, packageParts, type PackageDice, type PackagePart,
} from './parts';

const count = (value: number): string => value.toLocaleString('en-US');

/** Holds each id of one namespace to being used once. */
class Namespace {
  private readonly first = new Map<string, string>();

  constructor(private readonly issues: Issues) {}

  take(id: string, path: PackagePath): void {
    if (!this.refuse(id, path)) this.first.set(id, pathText(path));
  }

  /** Takes `id` at `path` when the namespace has it not, refusing nothing. */
  hold(id: string, path: PackagePath): void {
    if (!this.first.has(id)) this.first.set(id, pathText(path));
  }

  /** Refuses `id` at `path` when the namespace has it, without taking it; whether it did. */
  refuse(id: string, path: PackagePath): boolean {
    const earlier = this.first.get(id);
    if (earlier === undefined) return false;
    this.issues.add(path, `The id "${id}" is already used at ${earlier}.`);
    return true;
  }
}

/** How many fields a list of sections has, over all its groups. */
const fieldsIn = (sections: readonly { type: string; fields?: readonly unknown[] }[]): number =>
  sections.reduce((sum, section) => sum + (section.type === 'group' ? section.fields?.length ?? 0 : 0), 0);

function checkCounts(definition: SystemPackage, issues: Issues): void {
  const fields = fieldsIn(definition.sheet.sections);
  if (fields > PACKAGE_MAX_FIELDS) {
    issues.add(['sheet', 'sections'], `A package can have ${count(PACKAGE_MAX_FIELDS)} fields; this one has ${count(fields)}.`);
  }
  const creatureFields = fieldsIn(definition.creatures?.sections ?? []);
  if (creatureFields > PACKAGE_MAX_CREATURE_FIELDS) {
    issues.add(['creatures', 'sections'], `A package's creatures can have ${count(PACKAGE_MAX_CREATURE_FIELDS)} fields; this one's have ${count(creatureFields)}.`);
  }
  // A creature's formulas and options count towards the package's. The
  // total is refused where it passes the limit: at the sheet when the sheet's
  // own do, and otherwise at the creatures, whose formulas tipped it.
  const sheetFormulas = packageFormulas(definition).length;
  const formulas = sheetFormulas + creatureFormulas(definition).length;
  if (formulas > PACKAGE_MAX_FORMULAS) {
    issues.add([sheetFormulas > PACKAGE_MAX_FORMULAS ? 'sheet' : 'creatures'], `A package can have ${count(PACKAGE_MAX_FORMULAS)} formulas; this one has ${count(formulas)}.`);
  }
  const options = [...packageParts(definition), ...creatureParts(definition)].reduce((sum, { part }) => {
    if (part.type === 'select') return sum + part.options.length;
    if (part.type !== 'table') return sum;
    return part.columns.reduce((inTable, column) => inTable + (column.type === 'select' ? column.options.length : 0), sum);
  }, 0);
  if (options > PACKAGE_MAX_OPTIONS_TOTAL) {
    issues.add(['sheet'], `A package can have ${count(PACKAGE_MAX_OPTIONS_TOTAL)} select options; this one has ${count(options)}.`);
  }
}

/** The ids of a select's options are used once within it. */
function checkOptions(options: readonly PackageOption[], path: PackagePath, issues: Issues): void {
  const ids = new Namespace(issues);
  options.forEach((option, index) => ids.take(option.id, [...path, 'options', index, 'id']));
}

/**
 * Ids are used once: a section's, a field's and a lookup's across the
 * package; a column's within its table, and by nothing in that package-wide
 * set, so `{id}` in a row's roll and an id in a row's target have one
 * meaning; a row's within its table; a preset's and a condition's name among
 * their own.
 */
function checkIds(definition: SystemPackage, issues: Issues): void {
  const ids = new Namespace(issues);
  definition.sheet.sections.forEach((section, at) => {
    const path = ['sheet', 'sections', at];
    ids.take(section.id, [...path, 'id']);
    if (section.type === 'group') {
      section.fields.forEach((field, index) => ids.take(field.id, [...path, 'fields', index, 'id']));
    }
  });
  for (const id of Object.keys(definition.lookups ?? {})) {
    const problem = packageIdProblem(id);
    if (problem) issues.add(['lookups', id], problem);
    else ids.take(id, ['lookups', id]);
  }
  definition.sheet.sections.forEach((section, at) => {
    if (section.type !== 'table') return;
    const path = ['sheet', 'sections', at];
    const columns = new Namespace(issues);
    section.columns.forEach((column, index) => {
      const where = [...path, 'columns', index, 'id'];
      if (!ids.refuse(column.id, where)) columns.take(column.id, where);
    });
    const rows = new Namespace(issues);
    (section.fixedRows ?? []).forEach((row, index) => rows.take(row.id, [...path, 'fixedRows', index, 'id']));
  });
  checkCreatureIds(definition, issues);
  const presets = new Set<string>();
  (definition.presets ?? []).forEach((preset, index) => {
    if (presets.has(preset.name)) issues.add(['presets', index, 'name'], 'An earlier preset has this name.');
    presets.add(preset.name);
  });
  // Two conditions that differ only in letter case or in the kind of
  // apostrophe would read as one on a token: names are compared by the key
  // the page matches a condition by.
  const conditions = new Set<string>();
  (definition.table?.conditions ?? []).forEach((condition, index) => {
    const name = conditionKey(condition.name);
    if (conditions.has(name)) issues.add(['table', 'conditions', index, 'name'], 'An earlier condition has this name.');
    conditions.add(name);
  });
}

/**
 * A creature's ids, held as a sheet's are: a section's and a field's used
 * once across the creature, and none the id of a lookup, which a creature's
 * formulas share with the sheet's; a column's within its table, and by
 * nothing in that creature-wide set; a row's within its table. A creature's
 * part may have the id of a part of the sheet: the two are stored apart.
 */
function checkCreatureIds(definition: SystemPackage, issues: Issues): void {
  const sections = definition.creatures?.sections;
  if (sections === undefined) return;
  const ids = new Namespace(issues);
  sections.forEach((section, at) => {
    const path = ['creatures', 'sections', at];
    ids.take(section.id, [...path, 'id']);
    if (section.type === 'group') section.fields.forEach((field, index) => ids.take(field.id, [...path, 'fields', index, 'id']));
  });
  // Each lookup is in the creature's namespace too, as in the sheet's: a
  // creature's part or column has none of their ids. A lookup that is
  // no id, or that has the id of a part of the sheet, is refused among the
  // sheet's already, so it is held here without a second refusal.
  const sheetIds = new Set(packageParts(definition).map(({ part }) => part.id));
  for (const section of definition.sheet.sections) sheetIds.add(section.id);
  for (const id of Object.keys(definition.lookups ?? {})) {
    if (packageIdProblem(id) !== null) continue;
    if (sheetIds.has(id)) ids.hold(id, ['lookups', id]);
    else ids.take(id, ['lookups', id]);
  }
  sections.forEach((section, at) => {
    if (section.type !== 'table') return;
    const path = ['creatures', 'sections', at];
    const columns = new Namespace(issues);
    section.columns.forEach((column, index) => {
      const where = [...path, 'columns', index, 'id'];
      if (!ids.refuse(column.id, where)) columns.take(column.id, where);
    });
    const rows = new Namespace(issues);
    (section.fixedRows ?? []).forEach((row, index) => rows.take(row.id, [...path, 'fixedRows', index, 'id']));
  });
}

function checkBounds(bounds: { min?: number; max?: number; default?: number; integer?: boolean }, path: PackagePath, issues: Issues): void {
  const { min, max } = bounds;
  if (bounds.integer !== false) {
    for (const key of ['min', 'max', 'default'] as const) {
      const value = bounds[key];
      if (value !== undefined && !Number.isInteger(value)) issues.add([...path, key], 'This must be a whole number, since integer is not false.');
    }
  }
  if (min !== undefined && max !== undefined && max < min) issues.add([...path, 'max'], 'This is less than min.');
  if (bounds.default !== undefined && ((min !== undefined && bounds.default < min) || (max !== undefined && bounds.default > max))) {
    issues.add([...path, 'default'], 'This is outside min and max.');
  }
}

/** What a table's rolls for each row are refused for. */
const ROW_ROLL_REASONS = {
  both: 'A table has rowRoll or rowRolls, one of the two.',
  sameLabel: 'An earlier roll of this table has this label.',
} as const;

/**
 * A table's rolls for each row: `rowRoll` or `rowRolls`, never both, and
 * each roll of the list with a label no earlier roll of it has, since each
 * names a button of its own and a roll in the dice log. Labels are compared
 * by the key condition names are, so "Strike" and " strike" read as one.
 */
function checkRowRolls(table: PackageTableSection, path: PackagePath, issues: Issues): void {
  if (table.rowRolls === undefined) return;
  if (table.rowRoll !== undefined) issues.add([...path, 'rowRolls'], ROW_ROLL_REASONS.both);
  const labels = new Set<string>();
  table.rowRolls.forEach((roll, index) => {
    const label = conditionKey(roll.label);
    if (labels.has(label)) issues.add([...path, 'rowRolls', index, 'label'], ROW_ROLL_REASONS.sameLabel);
    labels.add(label);
  });
}

function checkTable(table: PackageTableSection, path: PackagePath, issues: Issues): void {
  checkRowRolls(table, path, issues);
  const labelColumns = new Set(table.columns.filter((column) => column.type === 'label').map((column) => column.id));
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
  if (labelColumns.size === 0) issues.add([...path, 'columns'], 'A table with fixed rows needs a label column to name them.');
  if (table.fixedRows === undefined || table.fixedRows.length === 0) {
    issues.add([...path, 'fixedRows'], 'A table with fixed rows lists at least one row in fixedRows.');
    return;
  }
  if (labelColumns.size === 0) return;
  // Each row gives a text for every label column, by the column's id, and for nothing else.
  table.fixedRows.forEach((row, index) => {
    const at = [...path, 'fixedRows', index, 'labels'];
    const given = new Set(Object.keys(row.labels));
    for (const column of labelColumns) {
      if (!given.has(column)) issues.add(at, `This row has no label for the column "${column}".`);
    }
    for (const key of given) {
      if (!labelColumns.has(key)) issues.add([...at, key], 'This names no label column of the table.');
    }
  });
}

/** What a resource that is not the character's hit points may not say. */
const HIT_POINTS_ONLY = {
  belowZero: 'Only the resource table.hitPoints names can go below zero.',
  startsEmpty: 'Hit points start full, so the resource table.hitPoints names cannot start empty.',
} as const;

/** Why a number that goes back after a roll is refused: it has no default, and 0, which it would go back to, is outside its bounds. */
const RESET_OUTSIDE = 'This number goes back to 0 after a roll, which is outside its min and max, so it needs a default.';

/**
 * A number that goes back after a roll goes back to its default, or to 0
 * where it has none, so 0 must then be a value it takes. A default is held
 * within the bounds by checkBounds.
 */
function checkAfterRoll(field: { min?: number; max?: number; default?: number; afterRoll?: string }, path: PackagePath, issues: Issues): void {
  if (field.afterRoll === undefined || field.default !== undefined) return;
  if ((field.min !== undefined && field.min > 0) || (field.max !== undefined && field.max < 0)) issues.add([...path, 'afterRoll'], RESET_OUTSIDE);
}

function checkParts(parts: readonly PackagePart[], issues: Issues, hitPoints: string | undefined): void {
  for (const { path, part } of parts) {
    if (part.type === 'resource' && part.belowZero === true && part.id !== hitPoints) issues.add([...path, 'belowZero'], HIT_POINTS_ONLY.belowZero);
    if (part.type === 'resource' && part.starts === 'empty' && part.id === hitPoints) issues.add([...path, 'starts'], HIT_POINTS_ONLY.startsEmpty);
    if (part.type === 'number') {
      checkBounds(part, path, issues);
      checkAfterRoll(part, path, issues);
    }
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

/** What the table reads of a character is shown to everyone at it, so none of it may be for the GM only. */
const GM_ONLY_REFERENCE = 'This names a part that is for the GM only.';

function checkReferences(definition: SystemPackage, byId: Map<string, PackagePart['part']>, issues: Issues): void {
  const nameField = byId.get(definition.sheet.nameField);
  if (nameField?.type !== 'text') issues.add(['sheet', 'nameField'], 'This names no text field of the sheet.');
  else if (nameField.gmOnly) issues.add(['sheet', 'nameField'], 'The name field cannot be for the GM only.');

  const hitPoints = definition.table?.hitPoints;
  if (hitPoints !== undefined) {
    const resource = byId.get(hitPoints);
    if (resource?.type !== 'resource') issues.add(['table', 'hitPoints'], 'This names no resource of the sheet.');
    else if (resource.gmOnly) issues.add(['table', 'hitPoints'], GM_ONLY_REFERENCE);
  }

  const initiative = definition.table?.initiative;
  if (initiative?.kind === 'field') {
    const field = byId.get(initiative.field);
    if (field?.type !== 'number' && field?.type !== 'computed') {
      issues.add(['table', 'initiative', 'field'], 'This names no number or computed field of the sheet.');
    } else if (field.gmOnly) {
      issues.add(['table', 'initiative', 'field'], GM_ONLY_REFERENCE);
    }
  }
}

/**
 * What a creature's parts say of one another: its initiative from a field
 * names a number or computed field of the creature, and no list of names
 * and descriptions is named twice.
 */
function checkCreatureReferences(definition: SystemPackage, byId: Map<string, PackagePart['part']>, issues: Issues): void {
  const creatures = definition.creatures;
  if (creatures === undefined) return;
  const initiative = creatures.initiative;
  if (initiative?.kind === 'field') {
    const type = byId.get(initiative.field)?.type;
    if (type !== 'number' && type !== 'computed') issues.add(['creatures', 'initiative', 'field'], 'This names no number or computed field of the creature.');
  }
  const lists = new Set<string>();
  (creatures.texts ?? []).forEach((text, index) => {
    if (lists.has(text.list)) issues.add(['creatures', 'texts', index, 'list'], 'An earlier entry names this list.');
    lists.add(text.list);
  });
}

/** An id as the format writes one, without the pattern's anchors. */
const ID = PACKAGE_FIELD_ID_PATTERN.source.replace(/^\^|\$$/g, '');

/** An id, or an id and a part of it: `grit`, `stamina.current`. */
const PLACEHOLDER_SHAPE = new RegExp(`^(${ID})(?:\\.(${ID}))?$`);

/** The dice roller's shorthand for rolling a d20 twice, as the roller finds it: a word of its own, in any letter case. */
const ROLL_MODE = /\b(adv|dis)\b/i;

/**
 * What a placeholder reads: whether it is a number the sheet has, and
 * whether that number is for the GM only. A number or computed column of
 * the row being rolled is as open as its table, which the roll belongs to;
 * whether a computed column can come to text is the next stage's to check
 * (formulas.ts).
 */
function placeholderRead(
  placeholder: string, byId: Map<string, PackagePart['part']>, columns: readonly PackageColumn[],
): { number: boolean; gmOnly: boolean } {
  const nothing = { number: false, gmOnly: false };
  const match = PLACEHOLDER_SHAPE.exec(placeholder);
  if (!match) return nothing;
  const [, id, partName] = match;
  if (partName === undefined) {
    if (columns.some((column) => column.id === id && (column.type === 'number' || column.type === 'computed'))) return { number: true, gmOnly: false };
    const field = byId.get(id);
    return field?.type === 'number' || field?.type === 'computed' ? { number: true, gmOnly: field.gmOnly === true } : nothing;
  }
  const resource = byId.get(id);
  if (resource?.type !== 'resource') return nothing;
  // A part the resource has: its current value and its maximum always,
  // its temporary points when it has them.
  return packageResourceReads(resource).has(partName) ? { number: true, gmOnly: resource.gmOnly === true } : nothing;
}

/** What each dice text is refused for, where it is refused for how it is written. */
const DICE_REASONS = {
  placed: 'A placeholder stands for a whole number: it has an operator or nothing on each side, or stands beside the d of a dice term.',
  rollMode: 'A roll in a package cannot use adv or dis: dice.advantage says whether the game rolls twice.',
  // The roller's own message quotes the text it was given, so it is never passed on.
  notRolled: 'The dice roller does not take this roll with each number of dice at 0 or at 1, each die size at 1 and every other placeholder at 0.',
} as const;

/** What a roll's zeroPool is refused for: where it is written, and what it holds. */
const ZERO_POOL_REASONS = {
  belongs: 'zeroPool belongs to a roll whose every dice term takes its number of dice from the sheet, as {rating}d6 does.',
  besideD: 'A zeroPool cannot have a placeholder beside a d.',
} as const;

/**
 * Whether a roll of `dice` may have a zeroPool: the dice take a number of
 * dice from the sheet, and with every one at 0 the dice roller rolls no
 * die, so no dice term has a number of dice of its own. True where `dice`
 * is refused for how it is written, which is said at the dice.
 */
function zeroPoolBelongs(dice: string): boolean {
  const uses = dicePlaceholderUses(dice);
  if (uses === null) return true;
  if (!uses.some(({ use }) => use === 'count')) return false;
  try {
    return rollDice(diceWithUses(dice, (use) => (use === 'size' ? '1' : '0'))).rolls.every((term) => (term.results ?? []).length === 0);
  } catch {
    return true;
  }
}

/** Whether the dice roller takes `expression`. */
function rolls(expression: string): boolean {
  try {
    return parseDiceExpression(expression);
  } catch {
    return false;
  }
}

/**
 * Each dice text: its placeholders name numbers the sheet has, none of them
 * for the GM only unless the roll is, each stands as a number added, a
 * number of dice or the size of a die (dicePlaceholderUses, as the sheet
 * reads it), and the dice roller takes the text with each number of dice
 * at 1 and again at 0, each die size at 1 and every other placeholder at 0.
 * The second asking refuses a roll such as `1d20 / {n}d6`, which divides by
 * zero when the pool is empty. A roll's zeroPool is held to all of that,
 * and is written only beside dice whose every term takes its number of
 * dice from the sheet, with no placeholder of its own beside a d. Whether a
 * formula reads what is for the GM only, and whether a placeholder names a
 * computed field that can come to text, is the next stage's to check
 * (formulas.ts).
 */
function checkDice(dice: readonly PackageDice[], byId: Map<string, PackagePart['part']>, issues: Issues): void {
  for (const { path, source, table, gmOnly, zeroPoolOf } of dice) {
    if (zeroPoolOf !== null && !zeroPoolBelongs(zeroPoolOf)) {
      issues.add(path, ZERO_POOL_REASONS.belongs);
      continue;
    }
    const placeholders = dicePlaceholders(source);
    if (placeholders.some((placeholder) => !PLACEHOLDER_SHAPE.test(placeholder))) {
      issues.add(path, 'A placeholder is an id in braces, such as {grit}, or a part of a resource, such as {stamina.current}.');
      continue;
    }
    const reads = placeholders.map((placeholder) => ({ placeholder, ...placeholderRead(placeholder, byId, table?.columns ?? []) }));
    const unknown = reads.filter((read) => !read.number).map((read) => read.placeholder);
    if (unknown.length > 0) {
      const what = table ? 'no number column of this table, no number or computed field' : 'no number or computed field';
      for (const placeholder of unknown) issues.add(path, `{${placeholder}} names ${what} and no part of a resource.`);
      continue;
    }
    // A roll every player can make would show them what it reads.
    const hidden = gmOnly ? [] : reads.filter((read) => read.gmOnly);
    if (hidden.length > 0) {
      for (const { placeholder } of hidden) issues.add(path, `{${placeholder}} reads a part that is for the GM only, in a roll that is not.`);
      continue;
    }
    const uses = dicePlaceholderUses(source);
    if (uses === null) {
      issues.add(path, DICE_REASONS.placed);
      continue;
    }
    // Its dice are written out: a zeroPool is what is rolled when the sheet gives none.
    if (zeroPoolOf !== null && uses.some(({ use }) => use !== 'number')) {
      issues.add(path, ZERO_POOL_REASONS.besideD);
      continue;
    }
    // Looked for with the placeholders out, so a field named adv or dis can be read.
    const withDice = diceWithUses(source, (use) => (use === 'number' ? '0' : '1'));
    if (ROLL_MODE.test(withDice)) {
      issues.add(path, DICE_REASONS.rollMode);
      continue;
    }
    const empty = uses.some(({ use }) => use === 'count') ? diceWithUses(source, (use) => (use === 'size' ? '1' : '0')) : withDice;
    if (!rolls(withDice) || !rolls(empty)) issues.add(path, DICE_REASONS.notRolled);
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
  checkParts(parts, issues, definition.table?.hitPoints);
  checkLookups(definition, issues);
  checkReferences(definition, byId, issues);
  checkDice(packageDice(definition), byId, issues);
  // A creature is a sheet of its own: its rolls and its initiative read its parts alone.
  const creature = creatureParts(definition);
  const creatureById = partsById(creature);
  checkParts(creature, issues, undefined);
  checkCreatureReferences(definition, creatureById, issues);
  checkDice(creatureDice(definition), creatureById, issues);
  return issues.found;
}
