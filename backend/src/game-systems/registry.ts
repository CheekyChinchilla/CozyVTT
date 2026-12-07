/**
 * The game system registry: one entry for each game system, holding every
 * answer the server needs about it, and one for a character, template or
 * campaign with no system. A game system described by a package has an
 * entry of a third kind, built from the package (packageEntry.ts). The
 * registry holds the entry of each package the instance has installed and
 * could read (services/loadedGameSystems.ts puts them here, before the
 * server listens and after each change an administrator makes), and
 * `systemEntry` answers with it.
 *
 * What the page must know too (where a sheet keeps hit points, how
 * initiative is settled) is in utils/rules/systemRules.ts, the same file in
 * both projects, and each entry carries its system's. What only the server
 * has is here: the schema a sheet is checked by, the starter templates, the
 * conversion of sheets an older version stored, the move of fields older
 * versions kept elsewhere, and what a sheet of the system looks like when no
 * system is recorded with it.
 *
 * `systemEntry` takes whatever a stored row holds and never throws: a value
 * that is neither a system CozyVTT ships nor a package the registry holds
 * is answered as no system. A row may name an installed package the
 * registry does not hold; `systemIsHeld` tells, and code that sends or
 * changes a sheet asks it first. A request naming a system by an older
 * version's value is read as the new one first
 * (legacy/gameSystemAliases.ts), by the caller.
 *
 * An entry has a `kind`, and code that does something for one kind alone
 * names the kind: a package's starting sheets and a built-in system's are
 * of different types, and a package has no shape to be told by.
 *
 * Code that needs to know something about a system asks its entry. An answer
 * no entry gives yet is added to the entry type, so every system, and no
 * system, has to give it.
 */

import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import {
  BUILT_IN_SYSTEM_IDS, NO_SYSTEM_RULES, isBuiltInSystemId, systemRules,
  type BuiltInSystemId, type SystemRules,
} from '../utils/rules/systemRules';
import { fifthEditionCharacterDataSchema, type FifthEditionCharacterData } from '../validators/game-systems/fifthEdition.schema';
import { fantasyD20CharacterDataSchema, type FantasyD20CharacterData } from '../validators/game-systems/fantasyD20.schema';
import { HorrorD100SheetSchema, type HorrorD100Sheet } from '../validators/game-systems/horrorD100Sheet.schema';
import { flexibleCharacterDataSchema, type FlexibleCharacterData } from '../validators/game-systems/flexible.schema';
import type { CharacterTemplate } from '../utils/character-templates/types';
import { getFifthEditionTemplate, getFifthEditionTemplates } from '../utils/character-templates/fifthEdition-templates';
import { getFantasyD20Template, getFantasyD20Templates } from '../utils/character-templates/fantasyD20-templates';
import { getHorrorD100Template, getHorrorD100Templates } from '../utils/character-templates/horrorD100-templates';
import {
  sheetAsRead, sheetAsSent, sheetKeepingConversionRecord, sheetWithoutConversionRecord, sheetWithoutKeptPlayerName,
} from '../legacy/sheetConversion';
import { convertHorrorD100Sheet } from '../legacy/horrorD100Sheet';
import { fantasyD20Likeness, fifthEditionLikeness, horrorD100Likeness, type SheetLikeness } from './sheetShapes';
import type { PackageSheet } from '../utils/rules/packageSheet';
import { normaliseGameSystem } from '../legacy/gameSystemAliases';
import { PACKAGE_ID_PATTERN } from '../validators/game-systems/sheetLimits';
import type { SystemPackage } from '../utils/rules/packageDefinition';
import type { InitiativeResolution } from '../utils/rules/initiative';
import {
  fantasyD20HasOldFields, fifthEditionHasOldFields, horrorD100HasOldFields,
  migrateFantasyD20, migrateFifthEdition, migrateHorrorD100,
} from '../utils/sheetFieldMigrations';

/** A sheet of one of the game systems, as its schema parses it. */
export type SystemSheet = FifthEditionCharacterData | FantasyD20CharacterData | HorrorD100Sheet;

/**
 * The conversion of a system's sheets from the shape an older version stored
 * (legacy/sheetConversion.ts, which stays the only reader of that shape).
 */
export interface SheetConversion {
  /** A stored sheet as the server answers and reads it: an old one converted in memory, nothing written. */
  asRead(data: Prisma.JsonValue, now?: Date): Prisma.JsonValue;
  /** A sheet a request sent, as the server takes it: an old one converted. */
  asSent(data: unknown, now?: Date): unknown;
  /** The sheet an update stores: with the stored sheet's conversion record, or none when it has none. */
  keepingRecord(sheet: unknown, stored: unknown, now?: Date): unknown;
  /** The sheet without its conversion record, as a template takes one from a request. */
  withoutRecord<T>(sheet: T): T;
  /** The sheet as a template sends it: its record without a player's name it kept. */
  withoutKeptPlayerName<T>(sheet: T): T;
  /**
   * A sheet converted for a tool that lists what it changes: the sheet, and
   * each thing the conversion found no place for. Any sheet that is not in
   * the older shape comes back as it is, the same value, with nothing listed.
   */
  converting(data: unknown, now: Date): { sheet: unknown; kept: string[] };
  /** What such a tool says of a sheet it converted. */
  readonly note: string;
}

/** The move of the fields a system's sheets carried before 1.3.0 (utils/sheetFieldMigrations.ts). */
export interface OldFieldMigration {
  /** Whether the sheet carries any of those fields. */
  has(sheet: Record<string, unknown>): boolean;
  /**
   * The sheet with them moved to where it is read now. A line for each thing
   * moved, and for each kept where it was with nowhere to go, is added to
   * `notes` when it is given.
   */
  migrate(sheet: Record<string, unknown>, notes?: string[]): Record<string, unknown>;
}

/** The starter sheets a system ships. */
export interface StarterTemplates {
  /** The one of that name; the blank one when no name is given. Throws for a name the system has none of. */
  get(name?: string): CharacterTemplate;
  all(): CharacterTemplate[];
}

/** What every entry answers, a system's and no system's alike. */
export interface EntryAnswers {
  /** What the server and the page both know about the system. */
  readonly rules: SystemRules;
  /** The schema a sheet is checked by, which decides what is stored. */
  readonly sheetSchema: z.ZodType;
  /** The conversion of sheets an older version stored; null when there is none. */
  readonly sheetConversion: SheetConversion | null;
  /** The move of fields from before 1.3.0; null when there are none. */
  readonly oldFields: OldFieldMigration | null;
}

/** The entry of a game system CozyVTT ships. */
export interface BuiltInSystemEntry extends EntryAnswers {
  readonly kind: 'builtIn';
  readonly id: BuiltInSystemId;
  readonly sheetSchema: z.ZodType<SystemSheet>;
  readonly templates: StarterTemplates;
  /**
   * How far a sheet with no system recorded looks like one of this system,
   * from its shape alone; null when it does not (sheetShapes.ts).
   */
  looksLike(sheet: object): SheetLikeness | null;
}

/** The entry of no game system: a Flexible sheet. Its starter sheets are utils/character-templates/flexible-templates.ts. */
export interface NoSystemEntry extends EntryAnswers {
  readonly kind: 'none';
  readonly id: null;
  readonly sheetSchema: z.ZodType<FlexibleCharacterData>;
  readonly templates: null;
}

/** A starting sheet of a game system package: one of its presets, begun from its fields' defaults. */
export interface PackageStarterTemplate {
  /** The preset's own name in the package, which `get` takes. */
  readonly key: string;
  /** Its name as people see it. */
  readonly name: string;
  readonly description: string;
  /** The package's id. */
  readonly gameSystem: string;
  /** The sheet itself, which nothing may change: a character is made from a copy. */
  readonly data: Readonly<Record<string, unknown>>;
}

/** The starting sheets of a game system package. There is always a blank one. */
export interface PackageStarterTemplates {
  /** The one of that name; the blank one when no name is given. Throws for a name the package has no preset of. */
  get(name?: string): PackageStarterTemplate;
  all(): readonly PackageStarterTemplate[];
}

/**
 * A package's creatures as its entry holds them: the creature as a package
 * of its own, its formulas read, and the schema of the values a stat block
 * keeps for one (utils/rules/packageCreatures.ts, packageSchema.ts).
 */
export interface PackageCreatureEntry {
  readonly definition: SystemPackage;
  readonly sheet: PackageSheet;
  readonly valuesSchema: z.ZodType;
}

/**
 * The entry of a game system described by a package (packageEntry.ts builds
 * one). Its rules, schema and starting sheets are read from the package.
 */
export interface PackageSystemEntry extends EntryAnswers {
  readonly kind: 'package';
  /** The package's own id. */
  readonly id: string;
  /** The checksum of the package's canonical text, which its schema is kept under. */
  readonly checksum: string;
  readonly definition: SystemPackage;
  /** The package's formulas, read. Held in memory alone: the package keeps each as text. */
  readonly sheet: PackageSheet;
  /** Its creatures; null for a package without a `creatures` block, whose creatures are no system's. */
  readonly creatures: PackageCreatureEntry | null;
  readonly templates: PackageStarterTemplates;
  /** Each number field only the GM reads that has a default, with it, in the order the package writes them. */
  readonly gmOnlyDefaults: readonly (readonly [string, number])[];
  readonly sheetConversion: null;
  readonly oldFields: null;
}

/** An entry of any kind; `kind` tells them apart. */
export type SystemEntry = BuiltInSystemEntry | NoSystemEntry | PackageSystemEntry;

export const NO_SYSTEM: NoSystemEntry = {
  kind: 'none',
  id: null,
  rules: NO_SYSTEM_RULES,
  sheetSchema: flexibleCharacterDataSchema,
  templates: null,
  sheetConversion: null,
  oldFields: null,
};

const BUILT_IN: Readonly<Record<BuiltInSystemId, BuiltInSystemEntry>> = {
  FIFTH_EDITION: {
    kind: 'builtIn',
    id: 'FIFTH_EDITION',
    rules: systemRules('FIFTH_EDITION'),
    sheetSchema: fifthEditionCharacterDataSchema,
    templates: { get: getFifthEditionTemplate, all: getFifthEditionTemplates },
    sheetConversion: null,
    // Called through, here and below: utils/sheetFieldMigrations.ts asks this
    // module for an entry, so its functions may not be there yet when this
    // one loads.
    oldFields: {
      has: (sheet) => fifthEditionHasOldFields(sheet),
      migrate: (sheet, notes = []) => migrateFifthEdition(sheet, notes),
    },
    looksLike: fifthEditionLikeness,
  },
  FANTASY_D20: {
    kind: 'builtIn',
    id: 'FANTASY_D20',
    rules: systemRules('FANTASY_D20'),
    sheetSchema: fantasyD20CharacterDataSchema,
    templates: { get: getFantasyD20Template, all: getFantasyD20Templates },
    sheetConversion: null,
    oldFields: {
      has: (sheet) => fantasyD20HasOldFields(sheet),
      migrate: (sheet, notes = []) => migrateFantasyD20(sheet, notes),
    },
    looksLike: fantasyD20Likeness,
  },
  HORROR_D100: {
    kind: 'builtIn',
    id: 'HORROR_D100',
    rules: systemRules('HORROR_D100'),
    sheetSchema: HorrorD100SheetSchema,
    templates: { get: getHorrorD100Template, all: getHorrorD100Templates },
    sheetConversion: {
      asRead: (data, now) => sheetAsRead('HORROR_D100', data, now),
      asSent: (data, now) => sheetAsSent('HORROR_D100', data, now),
      keepingRecord: (sheet, stored, now) => sheetKeepingConversionRecord('HORROR_D100', sheet, stored, now),
      withoutRecord: (sheet) => sheetWithoutConversionRecord('HORROR_D100', sheet),
      withoutKeptPlayerName: (sheet) => sheetWithoutKeptPlayerName('HORROR_D100', sheet),
      converting: (data, now) => {
        const { sheet, kept } = convertHorrorD100Sheet(data, now);
        return { sheet, kept };
      },
      note: 'converted to the rebuilt Horror d100 sheet',
    },
    oldFields: {
      has: (sheet) => horrorD100HasOldFields(sheet),
      migrate: (sheet, notes = []) => migrateHorrorD100(sheet, notes),
    },
    looksLike: horrorD100Likeness,
  },
};

const BUILT_IN_ENTRIES: readonly BuiltInSystemEntry[] = BUILT_IN_SYSTEM_IDS.map((id) => BUILT_IN[id]);

/** A package the registry holds. */
export interface HeldPackage {
  readonly entry: PackageSystemEntry;
  /** Whether a new campaign, character or template may choose it. Everything already on it works either way. */
  readonly enabled: boolean;
  /**
   * The checksum its row held when it was loaded; null for a row that held
   * none. A write that puts a first sheet on the package compares it with
   * the row's, to tell a package replaced since (services/gameSystemAccess.ts).
   */
  readonly rowChecksum: string | null;
}

/**
 * The packages held, by id. A Map, since a package's id may be the name of
 * a member every object has. It is never changed once it is here: a change
 * puts a new Map in its place, so a request reads the packages as they were
 * or as they are, and nothing in between.
 */
let packages: ReadonlyMap<string, HeldPackage> = new Map();

/** `value` and everything inside it, frozen. A package nests no deeper than its reader's limit. */
function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const inner of Object.values(value)) frozen(inner);
    Object.freeze(value);
  }
  return value;
}

/**
 * `value` frozen where it is plain data: an object made by `{}` or an array,
 * and what they hold, deeply. A function, a class instance (the Zod sheet
 * schema, a Map) and whatever is already frozen are left as they are:
 * freezing the first two would not stop them being changed or could break
 * them, and a frozen object is frozen already.
 */
function frozenPlain<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) return value;
  for (const inner of Object.values(value)) frozenPlain(inner);
  return Object.freeze(value);
}

/** What the registry keeps of a package: the entry and its definition, which nothing may change after. */
function kept(id: string, held: HeldPackage): HeldPackage {
  if (held.entry.id !== id) throw new Error('A package is held under its own id');
  if (isBuiltInSystemId(id)) throw new Error('A package cannot take the id of a game system CozyVTT ships');
  frozen(held.entry.definition);
  // The rules, the list of the GM's keys, the hit points and the set of starting sheets are plain data too.
  frozenPlain(held.entry);
  return Object.freeze({ entry: Object.freeze(held.entry), enabled: held.enabled, rowChecksum: held.rowChecksum });
}

/** Puts these packages in the place of every one held. */
export function holdPackages(held: Iterable<HeldPackage>): void {
  const next = new Map<string, HeldPackage>();
  for (const one of held) next.set(one.entry.id, kept(one.entry.id, one));
  packages = next;
}

/** Puts this package in the place of the one held under `id`, or holds none under it for null. The others stay. */
export function holdPackage(id: string, held: HeldPackage | null): void {
  const next = new Map(packages);
  if (held === null) next.delete(id);
  else next.set(id, kept(id, held));
  packages = next;
}

/** The packages held, by id. */
export function heldPackages(): readonly HeldPackage[] {
  return [...packages.values()].sort((a, b) => (a.entry.id < b.entry.id ? -1 : a.entry.id > b.entry.id ? 1 : 0));
}

/** The package held under `id`; undefined for any other value. */
export function heldPackage(id: unknown): HeldPackage | undefined {
  return typeof id === 'string' ? packages.get(id) : undefined;
}

/**
 * The entry of a system CozyVTT ships or of a package the registry holds;
 * that of no system for null, undefined or any other value.
 */
export function systemEntry(system: string | null | undefined): SystemEntry {
  if (isBuiltInSystemId(system)) return BUILT_IN[system];
  return heldPackage(system)?.entry ?? NO_SYSTEM;
}

/**
 * The system a creature's stat block is shaped for where nothing it is read
 * by names another: the page's no-system entry's `creatureSystem`
 * (frontend/src/game-systems/noSystem.ts). The table in
 * __tests__/fixtures/statBlockReadings.json holds the two together.
 */
const CREATURE_SYSTEM: BuiltInSystemId = 'FIFTH_EDITION';

/** What a stat block holds under a key of its own; undefined for anything else. */
function ownKey(statBlock: unknown, key: string): unknown {
  return typeof statBlock === 'object' && statBlock !== null && Object.prototype.hasOwnProperty.call(statBlock, key)
    ? (statBlock as Record<string, unknown>)[key]
    : undefined;
}

/**
 * The entry a creature's stat block is read by, the rule the page reads it
 * by too (statBlockReading in frontend/src/game-systems/statBlockSystem.ts;
 * the table in __tests__/fixtures/statBlockReadings.json holds the two
 * together):
 *
 * - A label naming a system CozyVTT ships (an older version's value read
 *   as its new one) is read as that system, in any campaign: a 5E creature
 *   placed in a Horror d100 campaign keeps its 5E rules.
 * - A label written as a package's id is read as that package where it is
 *   held with a `creatures` block; as a 5E stat block where it is held
 *   without one and the stat block keeps no `values`; and as no system's
 *   otherwise, since nothing here can read its values.
 * - A stat block naming neither is read as the campaign's system where
 *   CozyVTT ships it, as a 5E one in a package campaign (every creature
 *   made there before the package had creatures is a 5E stat block with no
 *   label), and as no system's otherwise.
 */
export function statBlockEntry(campaignSystem: string | null | undefined, statBlock: unknown): SystemEntry {
  const label = ownKey(statBlock, 'gameSystem');
  if (typeof label === 'string' && label !== '') {
    const named = normaliseGameSystem(label) ?? label;
    if (isBuiltInSystemId(named)) return BUILT_IN[named];
    if (PACKAGE_ID_PATTERN.test(named)) {
      const held = heldPackage(named)?.entry;
      if (held?.creatures != null) return held;
      return held !== undefined && ownKey(statBlock, 'values') === undefined ? BUILT_IN[CREATURE_SYSTEM] : NO_SYSTEM;
    }
  }
  if (isBuiltInSystemId(campaignSystem)) return BUILT_IN[campaignSystem];
  return heldPackage(campaignSystem) !== undefined ? BUILT_IN[CREATURE_SYSTEM] : NO_SYSTEM;
}

/**
 * Whether a creature's token keeps temporary hit points, by the system its
 * stat block is read as (statBlockEntry), as its rolls and initiative are,
 * the rule the page decides Edit Token's Temp HP box by too
 * (creatureTemporaryHp in frontend/src/utils/temporaryHp.ts; the table in
 * __tests__/fixtures/statBlockReadings.json holds the two together):
 *
 * - a label naming a system CozyVTT ships answers by that system's hit
 *   points, in any campaign: a Horror d100 creature keeps none;
 * - the campaign's own package's label, read as that package's creature
 *   or as nothing here can read, answers false: a package's creatures keep
 *   hit points with no temporary part; another package's label answers
 *   false where the stat block keeps values, and as an unlabelled block
 *   otherwise;
 * - anything else answers by the campaign's system, as before: null where
 *   it keeps no hit points of its own, which says nothing against a token's.
 */
export function creatureTemporaryHitPoints(campaignSystem: string | null | undefined, statBlock: unknown): boolean | null {
  const label = ownKey(statBlock, 'gameSystem');
  if (typeof label === 'string' && label !== '') {
    const named = normaliseGameSystem(label) ?? label;
    if (isBuiltInSystemId(named)) return BUILT_IN[named].rules.hitPoints?.temporary ?? null;
    // Another package's label keeping no values is read as an unlabelled
    // block is: a stat block names only its campaign's package, so such a
    // label is text an older version kept.
    if (PACKAGE_ID_PATTERN.test(named) && named !== campaignSystem && ownKey(statBlock, 'values') !== undefined) return false;
    if (PACKAGE_ID_PATTERN.test(named) && named === campaignSystem && statBlockEntry(campaignSystem, statBlock).kind !== 'builtIn') return false;
  }
  return systemEntry(campaignSystem).rules.hitPoints?.temporary ?? null;
}

/**
 * Hit points `hp` as a creature's token or token template keeps them: with
 * no temporary hit points where its stat block keeps none
 * (creatureTemporaryHitPoints), so what is saved or imported is placed as
 * it is; as they are otherwise, and for anything that is no hit points.
 */
export function hitPointsKept<T>(hp: T, campaignSystem: string | null | undefined, statBlock: unknown): T {
  const temp = ownKey(hp, 'temp');
  if (typeof temp !== 'number' || temp === 0 || creatureTemporaryHitPoints(campaignSystem, statBlock) !== false) return hp;
  return { ...(hp as T & object), temp: 0 };
}

/**
 * Whether a stat block's label names a package other than `campaignSystem`,
 * the only one a stat block of that campaign may name: an id written as a
 * package's, held enabled or disabled, not loaded or never installed alike,
 * so what a request is answered with tells nothing of which packages are
 * installed. A system CozyVTT ships may be named in any campaign, and any
 * other text names no package.
 */
export function namesAnotherPackage(label: unknown, campaignSystem: string | null | undefined): label is string {
  if (typeof label !== 'string') return false;
  const named = normaliseGameSystem(label) ?? label;
  return !isBuiltInSystemId(named) && PACKAGE_ID_PATTERN.test(named) && named !== campaignSystem;
}

/**
 * Whether the registry can answer for the system a stored row names: no
 * system, one CozyVTT ships, or a package it holds. A row names an
 * installed system, so any other value is a package that could not be
 * read, or one not loaded yet: `systemEntry` answers for it as for no
 * system, and that answer says nothing true of its sheet. Code that sends
 * or changes a sheet asks this first (utils/gmNotes.ts).
 */
export function systemIsHeld(system: string | null | undefined): boolean {
  return system === null || system === undefined || isBuiltInSystemId(system) || heldPackage(system) !== undefined;
}

/**
 * Whether a new campaign, character or template may choose the system: one
 * CozyVTT ships, or a package held and enabled.
 */
export function systemIsOffered(system: string): boolean {
  return isBuiltInSystemId(system) || heldPackage(system)?.enabled === true;
}

/** The entries of the game systems CozyVTT ships, in the order they are listed. */
export function builtInEntries(): readonly BuiltInSystemEntry[] {
  return BUILT_IN_ENTRIES;
}

/**
 * How a creature's initiative is settled in a campaign of `campaignSystem`,
 * the one rule initiative.roll asks (the table in
 * __tests__/fixtures/statBlockReadings.json holds every pair):
 *
 * - In a campaign with no system every creature rolls a plain d20, labelled
 *   or not, as its Flexible characters do.
 * - A package's own creature rule applies only in a campaign on that
 *   package; anywhere else its creature rolls a plain d20, never a field's
 *   number among rolls of a d20.
 * - Otherwise a creature keeps the rule of the system its stat block is
 *   read as (statBlockEntry) where that system's numbers are on the scale
 *   of the campaign's (each entry's own `statBlockScale`), and rolls a
 *   plain d20 where they are not: a Horror d100 creature's DEX is a place
 *   in a percentile order, first in every fight among rolls of a d20. So a
 *   5E creature in a Fantasy d20 campaign keeps its Dexterity modifier.
 *
 * Null rolls the plain d20.
 */
export function creatureInitiativeIn(campaignSystem: string | null | undefined, statBlock: unknown): InitiativeResolution | null {
  if (campaignSystem === null || campaignSystem === undefined || campaignSystem === '') return null;
  const read = statBlockEntry(campaignSystem, statBlock);
  if (read.kind === 'package' && read.id !== campaignSystem) return null;
  if (read.rules.statBlockScale !== systemEntry(campaignSystem).rules.statBlockScale) return null;
  return read.rules.statBlockInitiative(statBlock);
}
