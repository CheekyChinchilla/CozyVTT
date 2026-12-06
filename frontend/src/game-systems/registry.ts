/**
 * The game system registry: one entry for each game system, holding every
 * answer the page needs about it, and one for a character, template or
 * campaign with no system.
 *
 * What only the page has is here: the names and the tint a system is shown
 * by, its credits, the starting sheets it offers, its roll modes, its
 * conditions, the shape of its cones, how its creatures' numbers are
 * written. The entries are entry.ts's types, one
 * file each. What the server must know too (where a sheet keeps hit points,
 * how initiative is settled) is asked of `systemRules` in
 * utils/rules/systemRules.ts, the same file in both projects, by the same
 * value and with the same answer for no system.
 *
 * `systemEntry` takes whatever a character or campaign holds and never
 * throws. It asks the built-in systems, then the packages an administrator
 * installed that the page holds (installedSystems.ts), and answers any other
 * value as no system. Where such a value is shown differently from none, as
 * Unsupported system, the caller asks `isKnownSystem` first; what has one
 * answer for each built-in system asks `isBuiltInSystem`.
 *
 * Code that needs to know something about a system asks its entry. An answer
 * no entry gives yet is added to the entry type, so every system, and no
 * system, has to give it.
 *
 * This file is loaded with the sign-in page, which names the systems in
 * About CozyVTT, so an entry holds no more than a page that only names a
 * system should load. What takes more code is beside it, each file with one
 * answer for every system or the build fails: the rolls of a sheet in
 * sheetRolls.ts, the sheets a system is read and edited on in
 * sheetPages.tsx and sheetWindows.tsx, the rolls of a creature's stat block
 * in creatureRolls.ts and the stat block a creature is shown in, in
 * statBlocks.tsx. Nothing this file or an entry
 * imports may import the registry back, a component, or anything built from
 * the entries as it loads (constants/game-systems.ts): what an entry needs
 * from elsewhere is in a file that imports nothing that runs, as
 * conditionLists.ts and constants/gameContentNotices.ts are. The store of
 * installed packages holds to the same rule.
 */

import { GameSystem } from '@/types/gameSystem';
import type { BuiltInSystemEntry, NoSystemEntry, PackageSystemEntry, SystemEntry } from './entry';
import { installedEntry, listedEntries } from './installedSystems';
import { fifthEdition } from './fifthEdition';
import { fantasyD20 } from './fantasyD20';
import { horrorD100 } from './horrorD100';
import { noSystem } from './noSystem';

export type { BuiltInSystemEntry, CreatureModel, NoSystemEntry, PackageSystemEntry, StarterPreset, SystemEntry, SystemTint } from './entry';

export const NO_SYSTEM: NoSystemEntry = noSystem;

const BUILT_IN: Readonly<Record<GameSystem, BuiltInSystemEntry>> = {
  [GameSystem.FIFTH_EDITION]: fifthEdition,
  [GameSystem.FANTASY_D20]: fantasyD20,
  [GameSystem.HORROR_D100]: horrorD100,
};

const SYSTEM_IDS: readonly GameSystem[] = Object.values(GameSystem);

const BUILT_IN_ENTRIES: readonly BuiltInSystemEntry[] = SYSTEM_IDS.map((id) => BUILT_IN[id]);

/** Whether `value` names one of the game systems CozyVTT ships, each of which has an answer of its own beside the registry. */
export function isBuiltInSystem(value: unknown): value is GameSystem {
  return SYSTEM_IDS.some((id) => id === value);
}

/**
 * Whether `value` names a game system the page can answer for: one CozyVTT
 * ships, or an installed package it holds. A character or campaign stored
 * with the value of a system CozyVTT no longer supports names neither, as
 * can a file made on another instance, or a package not listed and whose
 * definition is not held (yet, or ever).
 */
export function isKnownSystem(value: unknown): boolean {
  return isBuiltInSystem(value) || installedEntry(value) !== undefined;
}

/**
 * The entry of a system CozyVTT ships, then of an installed package the page
 * holds; that of no system for null, undefined or any other value.
 */
export function systemEntry(system: string | null | undefined): SystemEntry {
  if (isBuiltInSystem(system)) return BUILT_IN[system];
  return installedEntry(system) ?? NO_SYSTEM;
}

/** The entries of the game systems, in the order they are listed. */
export function builtInEntries(): readonly BuiltInSystemEntry[] {
  return BUILT_IN_ENTRIES;
}

/**
 * The systems a new campaign, character or character template may choose:
 * those CozyVTT ships, then each enabled package the server lists, in its
 * order. A disabled package is never offered, though a sheet on one opens.
 */
export function offeredSystems(): readonly (BuiltInSystemEntry | PackageSystemEntry)[] {
  return [...BUILT_IN_ENTRIES, ...listedEntries()];
}

/** One answer from each system's entry, keyed by the system, in the order they are listed. */
export function perSystem<T>(answer: (entry: BuiltInSystemEntry) => T): Record<GameSystem, T> {
  return {
    [GameSystem.FIFTH_EDITION]: answer(fifthEdition),
    [GameSystem.FANTASY_D20]: answer(fantasyD20),
    [GameSystem.HORROR_D100]: answer(horrorD100),
  };
}

/** The entry of the system the creatures CozyVTT can import are written for: the SRD 5.1's. */
export const SRD_CREATURES_SYSTEM: BuiltInSystemEntry = fifthEdition;

/** Each game system's credits, in the order the systems are offered. */
export const GAME_CONTENT_NOTICES: readonly { system: string; lines: readonly string[] }[] =
  BUILT_IN_ENTRIES.map((entry) => ({ system: entry.label, lines: entry.notice }));
