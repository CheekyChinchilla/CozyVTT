/**
 * The registry entry of a game system described by a package: every answer
 * a built-in system's entry gives (registry.ts), read from the package.
 *
 *   the name field         sheet.nameField
 *   the GM-only fields     the ids of the stored parts marked gmOnly
 *   hit points             the resource table.hitPoints names
 *   initiative             table.initiative: a roll, a field's number, or none
 *   the sheet's schema     built from the package (packageSchema.ts)
 *   starting sheets        the presets, each begun from the fields' defaults
 *
 * A package has no hit dice, nothing an older version stored to convert,
 * and no rule for a creature's stat block.
 *
 * The package's formulas are read here and held in the entry (`sheet`). The
 * package keeps each as the text its file gave, so an entry is built again
 * from a stored package and nothing read is ever stored.
 */

import type { InitiativeResolution } from '../utils/rules/initiative';
import type { SystemRules } from '../utils/rules/systemRules';
import { buildPackageSheet, type PackageSheet } from '../utils/rules/packageSheet';
import type { PackageField, PackageSection, SystemPackage } from '../utils/rules/packageDefinition';
import { parseDiceExpression } from '../utils/dice-parser';
import { PACKAGE_ISSUES_LISTED, packageIssue, type PackageIssue } from '../validators/systemPackage/issues';
import { definitionChecksum } from '../validators/systemPackage/canonical';
import { diceWithValues } from '../validators/systemPackage/parts';
import { buildSheetSchema } from './packageSchema';
import type { PackageStarterTemplate, PackageStarterTemplates, PackageSystemEntry } from './registry';

export type PackageEntryResult =
  | { ok: true; entry: PackageSystemEntry }
  | { ok: false; issues: PackageIssue[] };

/**
 * The furthest from zero an initiative a field gives may be: the largest
 * total the dice roller gives, which is the most a roll can put on the
 * tracker.
 */
export const PACKAGE_INITIATIVE_MAX = 2_147_483_647;

/** The name `get` finds the blank starting sheet by. */
const BLANK = 'blank';

type SheetPart = PackageField | Exclude<PackageSection, { type: 'group' }>;

/** Every part of the sheet that has an id of its own, in the order the package writes them. */
function partsOf(definition: SystemPackage): SheetPart[] {
  return definition.sheet.sections.flatMap((section): SheetPart[] => (section.type === 'group' ? section.fields : [section]));
}

const isSheet = (data: unknown): data is Record<string, unknown> => typeof data === 'object' && data !== null && !Array.isArray(data);

/** `value` and everything inside it, frozen. A package nests no deeper than its reader's limit. */
function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const inner of Object.values(value)) frozen(inner);
    Object.freeze(value);
  }
  return value;
}

function initiativeOf(definition: SystemPackage, parts: readonly SheetPart[], sheet: PackageSheet): SystemRules['characterInitiative'] {
  const initiative = definition.table?.initiative;
  if (initiative === undefined || initiative.kind === 'none') return () => null;

  if (initiative.kind === 'field') {
    // What the value is called beside it, as a built-in system's "DEX 13".
    const field = parts.find((part) => part.id === initiative.field);
    const named = field !== undefined && (field.type === 'number' || field.type === 'computed') ? field.label : initiative.field;
    return (data): InitiativeResolution | null => {
      if (!isSheet(data)) return null;
      const read = sheet.value(initiative.field, data);
      // A whole number the tracker can hold, as a roll's total is; zero has no sign.
      if (typeof read !== 'number' || !Number.isInteger(read) || Math.abs(read) > PACKAGE_INITIATIVE_MAX) return null;
      const value = read === 0 ? 0 : read;
      return { kind: 'fixed', value, label: `${named} ${value}` };
    };
  }

  return (data): InitiativeResolution | null => {
    if (!isSheet(data)) return null;
    // A placeholder with no whole number counts as 0: the package was read
    // with 0 in each, so the roll that makes is one the dice roller takes.
    const values = sheet.over(data);
    const expression = diceWithValues(initiative.expression, (placeholder) => values.placeholder(placeholder) ?? 0);
    try {
      parseDiceExpression(expression);
    } catch {
      // The sheet's numbers make a roll past the dice roller's limits.
      return null;
    }
    return { kind: 'roll', expression, label: expression };
  };
}

function rulesOf(definition: SystemPackage, parts: readonly SheetPart[], sheet: PackageSheet): SystemRules {
  const hitPoints = definition.table?.hitPoints;
  const resource = hitPoints === undefined ? undefined : parts.find((part) => part.id === hitPoints && part.type === 'resource');
  return {
    nameField: definition.sheet.nameField,
    // A computed field is worked out and is no key of a stored sheet.
    gmOnlyFields: parts.filter((part) => part.gmOnly === true && part.type !== 'computed').map((part) => part.id),
    hitPoints: resource?.type === 'resource' ? { field: resource.id, temporary: resource.temporary === true, stopsAtZero: true } : null,
    hitPointMaximum: (data) => (resource === undefined ? null : sheet.maximum(resource.id, isSheet(data) ? data : {})),
    hitDice: false,
    statBlockScale: 'standard',
    characterInitiative: initiativeOf(definition, parts, sheet),
    statBlockInitiative: () => null,
  };
}

function templatesOf(definition: SystemPackage, parts: readonly SheetPart[]): PackageStarterTemplates {
  // What a new sheet starts with before a preset says otherwise.
  const defaults: [string, number][] = [];
  for (const part of parts) if (part.type === 'number' && part.default !== undefined) defaults.push([part.id, part.default]);

  const made = (key: string, name: string, description: string, data: Record<string, unknown>): PackageStarterTemplate =>
    frozen({ key, name, description, gameSystem: definition.id, data: Object.fromEntries([...defaults, ...Object.entries(structuredClone(data))]) });

  const presets = (definition.presets ?? []).map((preset) => made(preset.name, preset.label, preset.description ?? '', preset.data));
  const all = presets.some((preset) => preset.key === BLANK) ? presets : [made(BLANK, 'Blank sheet', '', {}), ...presets];
  const byKey = new Map(all.map((template) => [template.key, template]));
  frozen(all);
  return {
    all: () => all,
    get: (name = BLANK) => {
      const found = byKey.get(name);
      if (found === undefined) throw new Error('This game system has no starting sheet of that name.');
      return found;
    },
  };
}

/**
 * The registry entry of a package the reader has accepted
 * (validators/systemPackage). Its checksum is worked out here from the
 * package. A package the reader would refuse for its formulas, or for hit
 * points or an initiative field named from the wrong kind of part, is
 * answered with the reasons, as the reader gives them; it never throws.
 */
export function packageEntry(definition: SystemPackage): PackageEntryResult {
  const built = buildPackageSheet(definition, { issues: PACKAGE_ISSUES_LISTED });
  if (!built.ok) return { ok: false, issues: built.issues.map(({ path, reason }) => packageIssue(path, reason)) };
  try {
    const parts = partsOf(definition);
    const byId = new Map(parts.map((part) => [part.id, part]));
    const hitPoints = definition.table?.hitPoints;
    if (hitPoints !== undefined && byId.get(hitPoints)?.type !== 'resource') {
      return { ok: false, issues: [packageIssue(['table', 'hitPoints'], 'This names no resource of the sheet.')] };
    }
    const initiative = definition.table?.initiative;
    if (initiative?.kind === 'field') {
      const type = byId.get(initiative.field)?.type;
      if (type !== 'number' && type !== 'computed') {
        return { ok: false, issues: [packageIssue(['table', 'initiative', 'field'], 'This names no number or computed field of the sheet.')] };
      }
    }
    const checksum = definitionChecksum(definition);
    return {
      ok: true,
      entry: {
        kind: 'package',
        id: definition.id,
        checksum,
        definition,
        sheet: built.sheet,
        rules: rulesOf(definition, parts, built.sheet),
        sheetSchema: buildSheetSchema(definition),
        templates: templatesOf(definition, parts),
        sheetConversion: null,
        oldFields: null,
      },
    };
  } catch {
    return { ok: false, issues: [packageIssue([], 'The package could not be read.')] };
  }
}
