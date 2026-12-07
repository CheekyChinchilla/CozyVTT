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
 *   GM-only defaults       the defaults of the number fields marked gmOnly,
 *                          which a new character carries (utils/gmNotes.ts)
 *
 *   its creatures         the creatures block, a small sheet of its own
 *                         (utils/rules/packageCreatures.ts), and the schema
 *                         of the values a stat block keeps for one
 *
 *   a creature's initiative creatures.initiative, from the values a stat
 *                         block labelled with the package keeps
 *
 * A package has no hit dice and nothing an older version stored to convert.
 *
 * The package's formulas are read here and held in the entry (`sheet`). The
 * package keeps each as the text its file gave, so an entry is built again
 * from a stored package and nothing read is ever stored.
 */

import type { SystemRules } from '../utils/rules/systemRules';
import { buildPackageSheet, packageHitPoints, type PackageSheet } from '../utils/rules/packageSheet';
import { packageInitiative } from '../utils/rules/packageInitiative';
import { buildCreatureSheet, creatureInitiative, creatureSheetDefinition } from '../utils/rules/packageCreatures';
import type { PackageField, PackageSection, SystemPackage } from '../utils/rules/packageDefinition';
import { PACKAGE_ISSUES_LISTED, packageIssue, type PackageIssue } from '../validators/systemPackage/issues';
import { definitionChecksum } from '../validators/systemPackage/canonical';
import { buildCreatureValuesSchema, buildSheetSchema } from './packageSchema';
import type { PackageCreatureEntry, PackageStarterTemplate, PackageStarterTemplates, PackageSystemEntry } from './registry';

export type PackageEntryResult =
  | { ok: true; entry: PackageSystemEntry }
  | { ok: false; issues: PackageIssue[] };

/** How far from zero an initiative a field gives may be (utils/rules/packageInitiative.ts). */
export { PACKAGE_INITIATIVE_MAX } from '../utils/rules/packageInitiative';

/** The name `get` finds the blank starting sheet by. */
const BLANK = 'blank';

type SheetPart = PackageField | Exclude<PackageSection, { type: 'group' }>;

/** Every part of the sheet that has an id of its own, in the order the package writes them. */
function partsOf(definition: SystemPackage): SheetPart[] {
  return definition.sheet.sections.flatMap((section): SheetPart[] => (section.type === 'group' ? section.fields : [section]));
}

/** `value` and everything inside it, frozen. A package nests no deeper than its reader's limit. */
function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const inner of Object.values(value)) frozen(inner);
    Object.freeze(value);
  }
  return value;
}

function rulesOf(definition: SystemPackage, parts: readonly SheetPart[], sheet: PackageSheet, creatureSheet: PackageSheet | null): SystemRules {
  return {
    nameField: definition.sheet.nameField,
    // A computed field is worked out and is no key of a stored sheet.
    gmOnlyFields: parts.filter((part) => part.gmOnly === true && part.type !== 'computed').map((part) => part.id),
    // The same reading as the page's (utils/rules/packageSheet.ts).
    ...packageHitPoints(definition, sheet),
    hitDice: false,
    // A package's numbers count as on the standard scale, as 5E's.
    statBlockScale: 'standard',
    // The same reading as the page's roll picker (utils/rules/packageInitiative.ts).
    characterInitiative: packageInitiative(definition, sheet),
    // From the values a stat block labelled with the package keeps (utils/rules/packageCreatures.ts).
    statBlockInitiative: creatureInitiative(definition, creatureSheet),
  };
}

/** Each number field's default, in the order the package writes them: what a new sheet starts with before a preset says otherwise. */
function numberDefaults(parts: readonly SheetPart[]): { id: string; value: number; gmOnly: boolean }[] {
  return parts.flatMap((part) => (part.type === 'number' && part.default !== undefined ? [{ id: part.id, value: part.default, gmOnly: part.gmOnly === true }] : []));
}

function templatesOf(definition: SystemPackage, parts: readonly SheetPart[]): PackageStarterTemplates {
  // Those of GM-only fields too: a create by anyone but the GM drops them,
  // and the server writes them back (utils/gmNotes.ts, sheetWithGmDefaults).
  const defaults = numberDefaults(parts).map(({ id, value }): [string, number] => [id, value]);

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
  // Built as an installed package is read: the file reader has held an import or an update to every rule first.
  const built = buildPackageSheet(definition, { issues: PACKAGE_ISSUES_LISTED, stored: true });
  if (!built.ok) return { ok: false, issues: built.issues.map(({ path, reason }) => packageIssue(path, reason)) };
  const creatureSheet = buildCreatureSheet(definition, { issues: PACKAGE_ISSUES_LISTED, stored: true });
  if (creatureSheet !== null && !creatureSheet.ok) {
    return { ok: false, issues: creatureSheet.issues.map(({ path, reason }) => packageIssue(path, reason)) };
  }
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
    const creatureDefinition = creatureSheetDefinition(definition);
    const valuesSchema = buildCreatureValuesSchema(definition);
    const creatures: PackageCreatureEntry | null = creatureSheet !== null && creatureDefinition !== null && valuesSchema !== null
      ? { definition: creatureDefinition, sheet: creatureSheet.sheet, valuesSchema }
      : null;
    return {
      ok: true,
      entry: {
        kind: 'package',
        id: definition.id,
        checksum,
        definition,
        sheet: built.sheet,
        creatures,
        rules: rulesOf(definition, parts, built.sheet, creatures?.sheet ?? null),
        sheetSchema: buildSheetSchema(definition),
        templates: templatesOf(definition, parts),
        gmOnlyDefaults: frozen(numberDefaults(parts).filter(({ gmOnly }) => gmOnly).map(({ id, value }): [string, number] => [id, value])),
        sheetConversion: null,
        oldFields: null,
      },
    };
  } catch {
    return { ok: false, issues: [packageIssue([], 'The package could not be read.')] };
  }
}
