/**
 * The shape of a game system package: one JSON file that describes a game
 * system's character sheet, its rolls and what the table needs to know of
 * it, as data. docs/GAME_SYSTEM_PACKAGES.md describes it for an author.
 *
 * The schema is strict: a key it does not name is refused, so a package
 * holds nothing CozyVTT does not read. It changes nothing it reads and fills
 * nothing in, so a package that passes is, value for value, the file; the
 * reader then writes in the defaults that decide what it means (defaults.ts).
 *
 * A formula (a computed field's or column's, a resource's maximum, a roll's
 * target) is kept as the text the file gave. This schema does not read it; formulas.ts
 * does, once everything else has passed.
 *
 * What one part of a package says of another (an id used twice, a name
 * field that is no text field) is checked afterwards, in check.ts.
 */

import { z } from 'zod';
import {
  PACKAGE_CONDITION_ABBREVIATION_MAX,
  PACKAGE_DESCRIPTION_MAX,
  PACKAGE_DICE_MAX,
  PACKAGE_FIELD_ID_PATTERN,
  PACKAGE_GROUP_COLUMNS_MAX,
  PACKAGE_ID_PATTERN,
  PACKAGE_LABEL_MAX,
  PACKAGE_MAX_AUTHORS,
  PACKAGE_MAX_COLUMNS,
  PACKAGE_MAX_CONDITIONS,
  PACKAGE_MAX_CREATURE_COLUMNS,
  PACKAGE_MAX_CREATURE_FIELDS,
  PACKAGE_MAX_CREATURE_FIXED_ROWS,
  PACKAGE_MAX_CREATURE_SECTIONS,
  PACKAGE_MAX_CREATURE_TEXTS,
  PACKAGE_MAX_FIXED_ROWS,
  PACKAGE_MAX_FIELDS,
  PACKAGE_MAX_LOOKUPS,
  PACKAGE_MAX_LOOKUP_ROWS,
  PACKAGE_MAX_OPTIONS,
  PACKAGE_MAX_PRESETS,
  PACKAGE_MAX_ROW_ROLLS,
  PACKAGE_MAX_SECTIONS,
  PACKAGE_NOTICE_MAX,
  PACKAGE_NUMBER_MAX,
  PACKAGE_VERSION_PATTERN,
} from '../game-systems/sheetLimits';
import { TOKEN_LIMITS } from '../tokenLimits';
import { STAT_BLOCK_LIMITS } from '../statBlockLimits';
import { BuiltInGameSystemSchema } from '../gameSystem';
import { RETIRED_GAME_SYSTEM } from '../../legacy/retiredGameSystem';
import { LEGACY_GAME_SYSTEMS } from '../../legacy/gameSystemAliases';
import { BUILT_IN_SYSTEM_IDS } from '../../utils/rules/systemRules';
import type { SystemPackage } from '../../utils/rules/packageDefinition';
import { PACKAGE_RETIRED_KEY } from '../../utils/rules/packageRetired';

export { PACKAGE_RESOURCE_PARTS } from '../../utils/rules/packageSheet';

/** The package format this version of CozyVTT reads. */
export const PACKAGE_FORMAT = 1;

/** How a resource starts: its current value reading as its maximum until one is written, or as 0. */
export const PACKAGE_RESOURCE_STARTS = ['full', 'empty'] as const;

/** The colours a package's badge may be drawn in, by name. */
export const PACKAGE_TINTS = ['red', 'blue', 'green', 'amber', 'purple'] as const;

/**
 * How a roll against a target is read. Nothing reads it yet: it is kept for
 * marking a roll a success or a failure.
 */
export const PACKAGE_DICE_CHECKS = ['d20-high', 'd100-under'] as const;

/**
 * What a number field may do after a roll that reads it: go back to its
 * starting value, its default or 0 (rules/packageSheet.ts finds which rolls
 * read it). It stores nothing.
 */
export const PACKAGE_AFTER_ROLL = ['reset'] as const;

/**
 * Ids no part of a package may take. A character's sheet is one object keyed
 * by these ids, beside keys CozyVTT keeps there itself (`retired`,
 * `converted`, a Flexible sheet's `sections`, a row's `id`), and beside
 * the names every object answers to.
 */
export const PACKAGE_RESERVED_IDS: readonly string[] = [PACKAGE_RETIRED_KEY, 'converted', 'sections', 'id', 'constructor', 'prototype'];


/**
 * The reasons this schema gives in its own words. The reader passes these on
 * as they are; anything else Zod says is put into the reader's words, so no
 * text from the file reaches a reason.
 */
export const SCHEMA_REASONS = {
  packageId: 'A package id holds 3 to 40 lowercase letters, digits and hyphens, and starts with a letter or digit.',
  builtInId: 'That id belongs to a game system CozyVTT has built in.',
  id: 'An id holds up to 40 lowercase letters, digits and underscores, and starts with a letter.',
  reservedId: 'CozyVTT keeps that id for its own use.',
  version: 'A version is three numbers of up to five digits with dots between them, such as 1.0.0.',
  sectionType: 'This must be one of: group, table, list, longtext, resource.',
  fieldType: 'This must be one of: text, longtext, number, boolean, select, computed, resource.',
  creatureSectionType: 'A creature\'s section must be one of: group, table.',
  creatureFieldType: 'A creature\'s field must be one of: text, number, boolean, select, computed.',
  creatureHitPoints: `A creature's maximum hit points are a whole number from 1 to ${STAT_BLOCK_LIMITS.maxHitPoints.toLocaleString('en-US')}, or an object holding a formula.`,
  columnType: 'This must be one of: label, text, number, boolean, select, computed.',
  initiativeKind: 'This must be one of: roll, field, none.',
  resourceMax: 'A maximum is a whole number from 0 up, or an object holding a formula.',
  lookupResult: `A lookup result is a number or a text of up to ${PACKAGE_LABEL_MAX} characters.`,
  lookupRow: 'A lookup row is a list of three: the lowest number, the highest number and the result.',
  empty: 'This cannot be empty.',
  blank: 'This cannot be blank.',
} as const;

/** An id with its letter case, hyphens and underscores taken away: what two ids share when a person would read them as one. */
const squashed = (id: string): string => id.toLowerCase().replace(/[-_]/g, '');

/** Each built-in system's value, and each value an older version gave one, squashed. */
const BUILT_IN_NAMES: ReadonlySet<string> = new Set(
  [...BUILT_IN_SYSTEM_IDS, ...Object.keys(LEGACY_GAME_SYSTEMS), RETIRED_GAME_SYSTEM].map(squashed),
);

/**
 * Whether a package's id would be taken for a built-in system: its value or
 * an older version's value for it, once letter case, hyphens and
 * underscores are all set aside.
 */
function namesBuiltInSystem(id: string): boolean {
  return BUILT_IN_NAMES.has(squashed(id)) || BuiltInGameSystemSchema.safeParse(id.toUpperCase().replace(/-/g, '_')).success;
}

/**
 * Package ids the app would take for something else: the ways no system is
 * written (`null`, `undefined`, `none`), the sheet a character with no
 * system has (`flexible`), the administrator's own route beside the ids
 * (`preview`), what a form writes for yes and no, and the two names every
 * object answers to that an id can spell, so that nothing keyed by a
 * system's id finds what no system put there.
 */
export const PACKAGE_RESERVED_PACKAGE_IDS: readonly string[] = [
  'null', 'undefined', 'none', 'flexible', 'preview', 'true', 'false', 'constructor', 'prototype',
];

/** A custom issue raised by a check on a text. */
function refuse(ctx: z.RefinementCtx, message: string): void {
  ctx.addIssue({ code: 'custom', message });
}

/** A union that fits none of its members says so in one of this file's reasons. */
const unionReason = (reason: string) => ({
  error: (issue: { code?: string }) => (issue.code === 'invalid_union' ? reason : undefined),
});

const packageId = z.string().superRefine((value, ctx) => {
  if (namesBuiltInSystem(value)) refuse(ctx, SCHEMA_REASONS.builtInId);
  else if (!PACKAGE_ID_PATTERN.test(value)) refuse(ctx, SCHEMA_REASONS.packageId);
  else if (PACKAGE_RESERVED_PACKAGE_IDS.includes(value)) refuse(ctx, SCHEMA_REASONS.reservedId);
});

/** Whether `value` can be a package's id: the id rules, no system CozyVTT ships, no reserved word. */
export function isPackageId(value: string): boolean {
  return packageId.safeParse(value).success;
}

/** The id of a section, field, column, fixed row or preset. */
const id = z.string().superRefine((value, ctx) => {
  const reason = packageIdProblem(value);
  if (reason) refuse(ctx, reason);
});

/** Why `value` cannot be the id of a part of a package; null when it can. */
export function packageIdProblem(value: string): string | null {
  if (!PACKAGE_FIELD_ID_PATTERN.test(value)) return SCHEMA_REASONS.id;
  if (PACKAGE_RESERVED_IDS.includes(value)) return SCHEMA_REASONS.reservedId;
  return null;
}

const count = (value: number): string => value.toLocaleString('en-US');

/**
 * How many characters a text has, as its limits count them: a symbol
 * outside the first plane of Unicode, such as an emoji, is one, where
 * JavaScript's own length counts two. Counting stops once past `enough`.
 */
function characters(value: string, enough: number): number {
  // A text of more than twice `enough` units has more than `enough` characters, and is not walked.
  return value.length > enough * 2 ? value.length : [...value].length;
}

/**
 * What a person sees nothing of: white space, the two joiners, and the
 * letters that are drawn as a blank (the braille blank and the four fillers).
 */
const UNSEEN = /\s|\u200c|\u200d|[\u2800\u3164\u115f\u1160\uffa0]/gu;

/** Whether a text shows nothing. */
const isBlank = (value: string): boolean => value.replace(UNSEEN, '') === '';

/**
 * A text of at most `most` characters. `named` is what a person reads as a
 * name (a title, a label, an option), which cannot be blank; `filled` is a
 * text the file must give something for; `any` may be empty.
 */
const text = (most: number, kind: 'named' | 'filled' | 'any') =>
  z.string().superRefine((value, ctx) => {
    if (characters(value, most) > most) refuse(ctx, `This can be at most ${count(most)} characters long.`);
    else if (kind !== 'any' && value === '') refuse(ctx, SCHEMA_REASONS.empty);
    else if (kind === 'named' && isBlank(value)) refuse(ctx, SCHEMA_REASONS.blank);
  });

/** The id of another part, which check.ts looks up. */
const reference = text(PACKAGE_LABEL_MAX, 'any');

const label = text(PACKAGE_LABEL_MAX, 'named');
const number = z.number().min(-PACKAGE_NUMBER_MAX).max(PACKAGE_NUMBER_MAX);

/** One choice of a select: the id a sheet stores, and the label a person reads. */
const option = z.strictObject({ id, label });
const options = z.array(option).min(1).max(PACKAGE_MAX_OPTIONS);

/** A formula, as the file wrote it. */
const formula = z.string().superRefine((value, ctx) => {
  if (value === '') refuse(ctx, SCHEMA_REASONS.empty);
  else if (isBlank(value)) refuse(ctx, SCHEMA_REASONS.blank);
});

/** A roll's dice: text for the dice roller, where `{id}` stands for a number from the sheet. */
const dice = text(PACKAGE_DICE_MAX, 'filled');

/**
 * A roll button: the dice; what is rolled in their place when every number
 * of dice they take from the sheet comes to 0 or less, held to the dice's
 * own schema; a formula for the number the roll is held against; and what
 * the roll is called.
 */
const rollKeys = {
  dice,
  zeroPool: dice.optional(),
  target: formula.optional(),
};
const roll = z.strictObject({ ...rollKeys, label: label.optional() });

/** A roll of a table's list of rolls for each row: a roll whose label is required, as it names its button beside the others. */
const namedRoll = z.strictObject({ ...rollKeys, label });

/** A resource's parts are whole numbers, so a maximum the package fixes is one. */
const resourceMax = z.union([number.int().min(0), z.strictObject({ formula })], unionReason(SCHEMA_REASONS.resourceMax));

/** What every field of a group has. */
const fieldBase = { id, label };
const stored = { gmOnly: z.boolean().optional() };
const numberBounds = { min: number.optional(), max: number.optional(), integer: z.boolean().optional() };

const textField = z.strictObject({ ...fieldBase, ...stored, type: z.literal('text') });
const longTextField = z.strictObject({ ...fieldBase, ...stored, type: z.literal('longtext') });
const numberField = z.strictObject({
  ...fieldBase,
  ...stored,
  type: z.literal('number'),
  ...numberBounds,
  default: number.optional(),
  roll: roll.optional(),
  afterRoll: z.enum(PACKAGE_AFTER_ROLL).optional(),
});
const booleanField = z.strictObject({ ...fieldBase, ...stored, type: z.literal('boolean') });
const selectField = z.strictObject({ ...fieldBase, ...stored, type: z.literal('select'), options });
const computedField = z.strictObject({ ...fieldBase, ...stored, type: z.literal('computed'), formula, roll: roll.optional() });
const resourceField = z.strictObject({
  ...fieldBase,
  ...stored,
  type: z.literal('resource'),
  max: resourceMax.optional(),
  temporary: z.boolean().optional(),
  belowZero: z.boolean().optional(),
  starts: z.enum(PACKAGE_RESOURCE_STARTS).optional(),
});

const field = z.discriminatedUnion(
  'type',
  [textField, longTextField, numberField, booleanField, selectField, computedField, resourceField],
  unionReason(SCHEMA_REASONS.fieldType),
);

/**
 * A creature's field: never a long text or a resource, and never for the GM
 * only (a stat block is the GM's already). A number may go back after a
 * roll, as on the sheet: where the creature's roll is made it is changed for
 * that roll alone, and its stat block is never written.
 */
const creatureField = z.discriminatedUnion(
  'type',
  [
    textField.omit({ gmOnly: true }),
    numberField.omit({ gmOnly: true }),
    booleanField.omit({ gmOnly: true }),
    selectField.omit({ gmOnly: true }),
    computedField.omit({ gmOnly: true }),
  ],
  unionReason(SCHEMA_REASONS.creatureFieldType),
);

const column = z.discriminatedUnion(
  'type',
  [
    z.strictObject({ ...fieldBase, type: z.literal('label') }),
    z.strictObject({ ...fieldBase, type: z.literal('text') }),
    z.strictObject({ ...fieldBase, type: z.literal('number'), ...numberBounds }),
    z.strictObject({ ...fieldBase, type: z.literal('boolean') }),
    z.strictObject({ ...fieldBase, type: z.literal('select'), options }),
    // Worked out for each row, as a computed field is for the sheet, and never stored.
    z.strictObject({ ...fieldBase, type: z.literal('computed'), formula }),
  ],
  unionReason(SCHEMA_REASONS.columnType),
);

/** A row the package fixes in a table: its id, and a text for each label column, keyed by the column's id. */
const fixedRow = z.strictObject({
  id,
  labels: z.record(z.string(), label).superRefine((labels, ctx) => {
    if (Object.keys(labels).length > PACKAGE_MAX_COLUMNS) refuse(ctx, `A row can have at most ${count(PACKAGE_MAX_COLUMNS)} labels.`);
  }),
});

/** What every section has. */
const sectionBase = { id, title: label };

/** A list of at least `least` and at most `most` of `item`. */
const list = <T extends z.ZodType>(item: T, least: number, most: number) => z.array(item).min(least).max(most);

/*
 * Each schema that holds a list of parts is written once, as a function of
 * what the list holds. Given the part's own schema it is the format; given
 * `z.unknown()` it is the same schema looking no further than its own keys,
 * which is how the reader checks a file a part at a time (shape.ts).
 */

const groupOf = <F extends z.ZodType>(fieldItem: F, most = PACKAGE_MAX_FIELDS) =>
  z.strictObject({
    ...sectionBase,
    type: z.literal('group'),
    columns: z.int().min(1).max(PACKAGE_GROUP_COLUMNS_MAX).optional(),
    fields: list(fieldItem, 1, most),
  });

/** What a table has, a sheet's and a creature's alike, within the most columns and fixed rows it may have. */
const tableShape = <C extends z.ZodType, R extends z.ZodType>(columnItem: C, rowItem: R, columns: number, rows: number) => ({
  ...sectionBase,
  type: z.literal('table'),
  rows: z.enum(['fixed', 'free']),
  columns: list(columnItem, 1, columns),
  fixedRows: list(rowItem, 0, rows).optional(),
  rowRoll: roll.optional(),
  // A table has this or rowRoll, never both, and each label once (check.ts).
  rowRolls: list(namedRoll, 1, PACKAGE_MAX_ROW_ROLLS).optional(),
});

const tableOf = <C extends z.ZodType, R extends z.ZodType>(columnItem: C, rowItem: R) =>
  z.strictObject({ ...tableShape(columnItem, rowItem, PACKAGE_MAX_COLUMNS, PACKAGE_MAX_FIXED_ROWS), ...stored });

/** A creature's table: smaller than a sheet's, and never for the GM only. */
const creatureTableOf = <C extends z.ZodType, R extends z.ZodType>(columnItem: C, rowItem: R) =>
  z.strictObject(tableShape(columnItem, rowItem, PACKAGE_MAX_CREATURE_COLUMNS, PACKAGE_MAX_CREATURE_FIXED_ROWS));

const listSection = z.strictObject({ ...sectionBase, ...stored, type: z.literal('list'), checkable: z.boolean().optional() });
const longTextSection = z.strictObject({ ...sectionBase, ...stored, type: z.literal('longtext') });
const resourceSection = z.strictObject({
  ...sectionBase,
  ...stored,
  type: z.literal('resource'),
  max: resourceMax.optional(),
  temporary: z.boolean().optional(),
  belowZero: z.boolean().optional(),
  starts: z.enum(PACKAGE_RESOURCE_STARTS).optional(),
});

const sectionOf = <G extends z.core.$ZodTypeDiscriminable, T extends z.core.$ZodTypeDiscriminable>(group: G, table: T) =>
  z.discriminatedUnion('type', [group, table, listSection, longTextSection, resourceSection], unionReason(SCHEMA_REASONS.sectionType));

const groupSection = groupOf(field);
const tableSection = tableOf(column, fixedRow);
const section = sectionOf(groupSection, tableSection);

const creatureSectionOf = <G extends z.core.$ZodTypeDiscriminable, T extends z.core.$ZodTypeDiscriminable>(group: G, table: T) =>
  z.discriminatedUnion('type', [group, table], unionReason(SCHEMA_REASONS.creatureSectionType));

const creatureSection = creatureSectionOf(groupOf(creatureField, PACKAGE_MAX_CREATURE_FIELDS), creatureTableOf(column, fixedRow));

const initiative = z.discriminatedUnion(
  'kind',
  [
    z.strictObject({ kind: z.literal('roll'), expression: dice }),
    z.strictObject({ kind: z.literal('field'), field: reference }),
    z.strictObject({ kind: z.literal('none') }),
  ],
  unionReason(SCHEMA_REASONS.initiativeKind),
);

const condition = z.strictObject({
  // A token's condition is held to this limit by its length as JavaScript
  // counts it, so the name is too: it has to fit a token.
  name: z.string().superRefine((value, ctx) => {
    if (value.length > TOKEN_LIMITS.maxConditionLength) {
      refuse(ctx, `This can be at most ${TOKEN_LIMITS.maxConditionLength} characters long, counting a symbol outside the common ranges, such as an emoji, as two.`);
    } else if (value === '') refuse(ctx, SCHEMA_REASONS.empty);
    else if (isBlank(value)) refuse(ctx, SCHEMA_REASONS.blank);
  }),
  abbreviation: text(PACKAGE_CONDITION_ABBREVIATION_MAX, 'named'),
});

/** A lookup row: the lowest number, the highest number, and what a number between them gives. */
const lookupRow = z.tuple(
  [number, number, z.union([number, label], unionReason(SCHEMA_REASONS.lookupResult))],
  { error: () => SCHEMA_REASONS.lookupRow },
);

const lookupOf = <R extends z.ZodType>(rowItem: R) => list(rowItem, 1, PACKAGE_MAX_LOOKUP_ROWS);

/** The lists of names and descriptions a stat block keeps, which a package's creatures may use. */
export const PACKAGE_CREATURE_LISTS = ['traits', 'actions', 'bonusActions', 'reactions', 'legendaryActions'] as const;

/** One of those lists, and the title a package's creatures show it under. */
const creatureText = z.strictObject({
  list: z.enum(PACKAGE_CREATURE_LISTS),
  title: label,
});

/** A creature's hit points. A maximum the package fixes is one a stat block may hold. */
const creatureHitPoints = z.strictObject({
  label: label.optional(),
  max: z
    .union([number.int().min(1).max(STAT_BLOCK_LIMITS.maxHitPoints), z.strictObject({ formula })], unionReason(SCHEMA_REASONS.creatureHitPoints))
    .optional(),
});

const creaturesOf = <S extends z.ZodType, X extends z.ZodType>(sectionItem: S, textItem: X) =>
  z.strictObject({
    sections: list(sectionItem, 1, PACKAGE_MAX_CREATURE_SECTIONS),
    hitPoints: creatureHitPoints.optional(),
    initiative: initiative.optional(),
    texts: list(textItem, 0, PACKAGE_MAX_CREATURE_TEXTS).optional(),
  });

const preset = z.strictObject({
  name: id,
  label,
  description: text(PACKAGE_DESCRIPTION_MAX, 'any').optional(),
  /** The starting sheet. What it may hold is the built sheet schema's to say (presets.ts). */
  data: z.record(z.string(), z.unknown()),
});

const packageOf = <S extends z.ZodType, C extends z.ZodType, L extends z.ZodType, P extends z.ZodType, K extends z.ZodType>(
  sectionItem: S, conditionItem: C, lookupItem: L, presetItem: P, creaturesItem: K,
) =>
  z.strictObject({
    cozyVttPackage: z.literal(PACKAGE_FORMAT),
    id: packageId,
    name: label,
    version: z.string().regex(PACKAGE_VERSION_PATTERN, SCHEMA_REASONS.version),
    authors: list(label, 0, PACKAGE_MAX_AUTHORS).optional(),
    licence: z.strictObject({
      name: label,
      notice: text(PACKAGE_NOTICE_MAX, 'any').optional(),
    }),
    description: text(PACKAGE_DESCRIPTION_MAX, 'any').optional(),
    tint: z.enum(PACKAGE_TINTS).optional(),
    dice: z
      .strictObject({
        check: z.enum(PACKAGE_DICE_CHECKS).optional(),
        advantage: z.boolean().optional(),
      })
      .optional(),
    sheet: z.strictObject({
      nameField: reference,
      sections: list(sectionItem, 1, PACKAGE_MAX_SECTIONS),
    }),
    table: z
      .strictObject({
        hitPoints: reference.optional(),
        initiative: initiative.optional(),
        conditions: list(conditionItem, 0, PACKAGE_MAX_CONDITIONS).optional(),
      })
      .optional(),
    /** Keyed by the lookup's id, which check.ts holds to the rules for ids. */
    lookups: z
      .record(z.string(), lookupItem)
      .superRefine((lookups, ctx) => {
        const held = Object.keys(lookups).length;
        if (held > PACKAGE_MAX_LOOKUPS) refuse(ctx, `A package can have ${count(PACKAGE_MAX_LOOKUPS)} lookups; this one has ${count(held)}.`);
      })
      .optional(),
    presets: list(presetItem, 0, PACKAGE_MAX_PRESETS).optional(),
    creatures: creaturesItem.optional(),
  });

export const SystemPackageSchema = packageOf(section, condition, lookupOf(lookupRow), preset, creaturesOf(creatureSection, creatureText));

const anything = z.unknown();

/**
 * The format a part at a time: each schema checks its own keys and the
 * length of its lists, and leaves what the lists hold to the next.
 */
export const PACKAGE_PIECES = {
  package: packageOf(anything, anything, anything, anything, anything),
  section: sectionOf(groupOf(anything), tableOf(anything, anything)),
  field,
  column,
  fixedRow,
  condition,
  lookup: lookupOf(anything),
  lookupRow,
  preset,
  creatures: creaturesOf(anything, anything),
  creatureSection: creatureSectionOf(groupOf(anything, PACKAGE_MAX_CREATURE_FIELDS), creatureTableOf(anything, anything)),
  creatureField,
  creatureText,
} as const;

/** The schemas of the smaller parts, by name, for what must be kept in step with them. */
export const PACKAGE_SHAPES = { roll, namedRoll, option, initiative, creatureHitPoints } as const;

/*
 * The types of a package and its parts are declared once, as plain types
 * both projects hold (utils/rules/packageDefinition.ts), and are the names
 * the server uses too. The build fails here when what this schema parses
 * and that type cannot each stand for the other: a required key, a member
 * of a union or the type of a value that differs. An optional key only one
 * of them has still lets each stand for the other, so keepInStep.test.ts
 * compares them key by key and catches that.
 */
export type {
  PackageColumn, PackageCondition, PackageCreatureField, PackageCreatureSection, PackageCreatures, PackageCreatureText, PackageField,
  PackageFixedRow, PackageGroupSection, PackageInitiative, PackageListSection, PackageLongTextSection, PackageLookupRow, PackageNamedRoll, PackageOption,
  PackagePreset, PackageResourceMax, PackageResourceSection, PackageRoll, PackageSection, PackageTableSection, SystemPackage,
} from '../../utils/rules/packageDefinition';

/** `true` when each of two types can stand for the other. */
type Interchangeable<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

/** Takes only `true`, so a comparison that comes to `false` does not compile. */
type Holds<T extends true> = T;

/** The package this schema parses is the package both projects describe. */
export type PackageTypeAgrees = Holds<Interchangeable<z.infer<typeof SystemPackageSchema>, SystemPackage>>;

export type PackageTint = (typeof PACKAGE_TINTS)[number];
export type PackageDiceCheck = (typeof PACKAGE_DICE_CHECKS)[number];
