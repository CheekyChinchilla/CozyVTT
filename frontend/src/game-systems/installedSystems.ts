/**
 * The game systems an administrator installed as packages, as the page
 * holds them: each package the server lists (GET /api/game-systems), and
 * each definition fetched for a sheet (GET /api/game-systems/:id/definition).
 * React Query fetches both (hooks/queries/index.ts) and puts what it gets
 * here; the registry (registry.ts) answers from here after the built-in
 * systems and before the entry for no system, as the server's does.
 *
 * A package's entry answers from the list until its definition is held, and
 * from the definition alone for a package the list leaves out (a disabled
 * one, whose characters still open). A new checksum in the list drops the
 * definition held for the old one, so the next sheet fetches the new one.
 *
 * Everything from a package is a stranger's text, held as text: an id is
 * looked up in a Map and nowhere else, so an id named as a member every
 * object has finds only a package of that id.
 *
 * Loaded with the registry, so with the sign-in page: it imports the entry
 * type's file, the entry for no system and the sheet limits, which import
 * nothing that runs, and the shared rules files a package's formulas are
 * read by.
 */

import type { ListedGameSystem } from '@/types';
import type { PackageTint, SystemPackage } from '@/utils/rules/packageDefinition';
import { buildPackageSheet, type PackageSheet } from '@/utils/rules/packageSheet';
import { buildCreatureSheet } from '@/utils/rules/packageCreatures';
import { packageSheetWithoutRetired } from '@/utils/rules/packageRetired';
import { PACKAGE_TINTS, STANDARD_ROLL_MODE_LABELS, type PackageSystemEntry, type StarterPreset, type SystemTint } from './entry';
import { noSystem } from './noSystem';
import { PACKAGE_ID_PATTERN } from '@/constants/sheetLimits';

/** A definition the page holds, with the checksum it was sent under and its formulas read, its creatures' among them. */
export interface HeldDefinition {
  readonly checksum: string;
  readonly definition: SystemPackage;
  readonly sheet: PackageSheet;
  /** Null for a package without a `creatures` block. */
  readonly creatureSheet: PackageSheet | null;
}

/** The listed packages by id, each row as the server sent it. Replaced whole, never changed. */
let listed: ReadonlyMap<string, ListedGameSystem> = new Map();
/** The list as text, so a list fetched again unchanged tells nobody. */
let listedText = '[]';
const definitions = new Map<string, HeldDefinition>();
/** Each package's entry once built, until what it is built from changes. */
const entries = new Map<string, PackageSystemEntry>();
const listeners = new Set<() => void>();
let version = 0;

function changed(): void {
  entries.clear();
  version += 1;
  for (const listener of [...listeners]) listener();
}

/**
 * What a listed row must hold to be a package's: an id a package can have,
 * and the name and checksum the server sends for each. A row with any other
 * id is dropped, as one no server of ours would send.
 */
function isPackageRow(row: ListedGameSystem): boolean {
  return !row.builtIn && typeof row.id === 'string' && PACKAGE_ID_PATTERN.test(row.id)
    && typeof row.name === 'string' && typeof row.checksum === 'string';
}

/**
 * Takes the systems the server lists in place of those held before. The
 * built-in systems' rows are left to their own entries. A definition held
 * for a package the list names under another checksum is dropped; one for a
 * package the list leaves out is kept.
 */
export function holdListedSystems(rows: readonly ListedGameSystem[]): void {
  const packages = rows.filter(isPackageRow);
  const text = JSON.stringify(packages);
  if (text === listedText) return;
  const next = new Map(packages.map((row) => [row.id, row]));
  for (const [id, held] of definitions) {
    const row = next.get(id);
    if (row !== undefined && row.checksum !== held.checksum) definitions.delete(id);
  }
  listed = next;
  listedText = text;
  changed();
}

/** A definition with its formulas and its creatures' read; null when either cannot be. */
function readDefinition(checksum: string, definition: SystemPackage): HeldDefinition | null {
  // Read as the server reads an installed package, which holds an import or an update to every rule first.
  const built = buildPackageSheet(definition, { stored: true });
  if (!built.ok) return null;
  const creatures = buildCreatureSheet(definition, { stored: true });
  if (creatures !== null && !creatures.ok) return null;
  return { checksum, definition, sheet: built.sheet, creatureSheet: creatures?.sheet ?? null };
}

/**
 * Holds a package's definition, as the server sent it for `id` under
 * `checksum`, with its formulas read. False, and nothing held, for a
 * definition of another id, one under a checksum other than the one the
 * list names, and one whose formulas, or its creatures', cannot be read.
 */
export function holdDefinition(id: string, checksum: string, definition: SystemPackage): boolean {
  if (typeof definition !== 'object' || definition === null || definition.id !== id || typeof checksum !== 'string') return false;
  const row = listed.get(id);
  if (row !== undefined && row.checksum !== checksum) return false;
  if (definitions.get(id)?.checksum === checksum) return true;
  const held = readDefinition(checksum, definition);
  if (held === null) return false;
  definitions.set(id, held);
  changed();
  return true;
}

/** The row the server lists a package by; undefined for a built-in system, a package it does not list, and anything else. */
export function listedSystem(id: unknown): ListedGameSystem | undefined {
  return typeof id === 'string' ? listed.get(id) : undefined;
}

/** The definition held for a package; undefined while none is. */
export function heldDefinition(id: unknown): HeldDefinition | undefined {
  return typeof id === 'string' ? definitions.get(id) : undefined;
}

/** Drops every package and definition held: on signing out, and between tests. */
export function clearInstalledSystems(): void {
  const held = listed.size > 0 || definitions.size > 0;
  listed = new Map();
  listedText = '[]';
  definitions.clear();
  if (held) changed();
}

/** Calls `listener` whenever what is held changes; returns the call that stops it. For useSyncExternalStore. */
export function subscribeInstalledSystems(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** A number that changes whenever what is held changes. For useSyncExternalStore. */
export function installedSystemsVersion(): number {
  return version;
}

/**
 * The name a package is shown by where there is little room: its name when
 * that is 12 characters or fewer, and otherwise the first letters of its
 * first three words. A package has no short name of its own.
 */
export function packageShortLabel(name: string): string {
  const trimmed = name.trim();
  if ([...trimmed].length <= 12) return trimmed;
  return trimmed.split(/\s+/).slice(0, 3).map((word) => [...word][0] ?? '').join('');
}

const TINTS: ReadonlyMap<string, SystemTint> = new Map(Object.entries(PACKAGE_TINTS));

/** The theme's tint for the colour a package names; null for none, and for a name that is no tint. */
function tintOf(tint: PackageTint | string | null | undefined): SystemTint | null {
  return typeof tint === 'string' ? TINTS.get(tint) ?? null : null;
}

/** The blank sheet the server adds first where a package names none, by the same name. */
const BLANK_PRESET: StarterPreset = { value: 'blank', label: 'Blank sheet', description: '' };

/** The starting sheets as the server's templates route answers them: each preset, after a blank one where the package has none. */
function presetsOf(definition: SystemPackage | null): readonly StarterPreset[] {
  if (definition === null) return [BLANK_PRESET];
  const presets = (definition.presets ?? []).map((preset) => ({ value: preset.name, label: preset.label, description: preset.description ?? '' }));
  return presets.some((preset) => preset.value === BLANK_PRESET.value) ? presets : [BLANK_PRESET, ...presets];
}

/** A package's entry, from its listed row, the definition held for it, or both. */
function entryFrom(id: string, row: ListedGameSystem | undefined, held: HeldDefinition | undefined): PackageSystemEntry {
  const definition = held?.definition ?? null;
  const name = row?.name ?? definition?.name ?? id;
  const entry: PackageSystemEntry = {
    kind: 'package',
    id,
    checksum: row?.checksum ?? held?.checksum ?? '',
    label: name,
    shortLabel: packageShortLabel(name),
    description: row !== undefined ? row.description : definition?.description ?? null,
    tint: tintOf(row !== undefined ? row.tint : definition?.tint),
    licence: row?.licence ?? { name: definition?.licence.name ?? '', notice: definition?.licence.notice ?? null },
    definition,
    sheet: held?.sheet ?? null,
    creatureSheet: held?.creatureSheet ?? null,
    starterPresets: presetsOf(definition),
    rollModes: definition?.dice?.advantage === true ? STANDARD_ROLL_MODE_LABELS : null,
    abilitiesTitle: 'Abilities',
    conditions: (definition?.table?.conditions ?? []).map((condition) => condition.name),
    effects: [],
    // The map's cones and diagonals play a package as no system. Its
    // creatures are its own once its definition is held and describes them;
    // before that, and for a package without a `creatures` block, they are
    // no system's.
    coneRule: noSystem.coneRule,
    diagonalRule: noSystem.diagonalRule,
    creatureModel: held?.creatureSheet != null && definition?.creatures !== undefined ? 'package' : noSystem.creatureModel,
    creatureScoreNames: noSystem.creatureScoreNames,
    creatureRollsModelled: noSystem.creatureRollsModelled,
    // A template's values no longer on the sheet are the template's: a new character takes none.
    sheetForNewCharacter: packageSheetWithoutRetired,
  };
  return entry;
}

function buildEntry(id: string): PackageSystemEntry | undefined {
  const row = listed.get(id);
  const held = definitions.get(id);
  if (row === undefined && held === undefined) return undefined;
  return entryFrom(id, row, held);
}

/**
 * The entry of a package file an administrator is previewing, built as a
 * held definition's is (from the definition alone) and held nowhere: no
 * sheet, picker or list sees it. Null when its formulas, or its creatures',
 * cannot be read.
 */
export function previewEntry(definition: SystemPackage, checksum: string): PackageSystemEntry | null {
  const held = readDefinition(checksum, definition);
  return held === null ? null : entryFrom(definition.id, undefined, held);
}

/** The entry of an installed package the page holds, listed or by its definition alone; undefined for any other value. */
export function installedEntry(id: unknown): PackageSystemEntry | undefined {
  if (typeof id !== 'string') return undefined;
  const built = entries.get(id);
  if (built !== undefined) return built;
  const entry = buildEntry(id);
  if (entry !== undefined) entries.set(id, entry);
  return entry;
}

/**
 * The entries of the packages the server lists, in the order it lists them:
 * the enabled ones, which a new campaign, character or template may choose.
 * A package held by its definition alone (a disabled one) is not among them.
 */
export function listedEntries(): readonly PackageSystemEntry[] {
  return [...listed.keys()].flatMap((id) => installedEntry(id) ?? []);
}
