// This file holds material under the ORC License, beside CozyVTT's own code under the AGPL-3.0.
// See GAME_CONTENT_NOTICES.md for the notice and credits.

/**
 * How a game system writes a creature's numbers, which decides what the
 * token editor and the Creature Library's form offer (see "Derived versus
 * printed" in docs/GAME_SYSTEMS.md).
 *
 * - `derived`: 5E. Saves and skills are worked out from the ability scores
 *   and the Challenge Rating.
 * - `fantasyD20`: Fantasy d20. A Level and printed attribute modifiers, saves and
 *   skills, checked loosely against the level's benchmarks.
 * - `printed`: Horror d100, which has neither a rating nor a proficiency bonus.
 *   The scores and skills are stored as typed.
 * - `package`: an installed package whose definition the page holds and
 *   which has a `creatures` block. The creature's numbers and texts are kept
 *   under `values`, by the ids of the block's parts (PackageStatBlockEditor).
 *
 * Each system's entry in the registry says which is its own.
 */

import type { NpcStatBlock } from '@/types';
import { isGameSystem } from '@/constants/game-systems';
import { PACKAGE_ID_PATTERN } from '@/constants/sheetLimits';
import { isBuiltInSystem, systemEntry, type CreatureModel, type PackageSystemEntry } from '@/game-systems/registry';
import { installedEntry } from '@/game-systems/installedSystems';
import { namedStatBlockSystem } from '@/game-systems/statBlockSystem';
import { normaliseGameSystem } from '@/legacy/gameSystemAliases';
import type { AbilityKey } from '@/utils/rules/fifthEdition';
import type { PackageCreatures, SystemPackage } from '@/utils/rules/packageDefinition';
import type { PackageSheet } from '@/utils/rules/packageSheet';
import { creatureHitPointMaximum } from '@/utils/rules/packageCreatures';

export type { CreatureModel };

/** The model for a campaign's game system; 5E's for an unknown or unset one, as `buildNpcRolls` treats it. */
export function creatureModel(gameSystem: string | null | undefined): CreatureModel {
  return systemEntry(gameSystem).creatureModel;
}

/**
 * The name of one of the stat block's six score slots in a game system. A
 * Horror d100 creature keeps its characteristics in them, as the open d100
 * rules name them: POW in Wisdom's slot, and CHA in Charisma's, which the
 * slot's own name already gives.
 */
export function scoreLabel(gameSystem: string | null | undefined, ability: AbilityKey): string {
  return systemEntry(gameSystem).creatureScoreNames[ability] ?? ability.toUpperCase();
}

/**
 * The stat block named for the game system it is edited in. The server reads
 * that name to choose the bounds on its scores and skills
 * (statBlockNumberBounds), so a Horror d100 creature may hold STR 60.
 * With no game system, or one this build does not know (the value of a
 * system CozyVTT no longer supports), the stat block keeps the one it has.
 * A package's creature is named for its package by its own editor
 * (PackageStatBlockEditor).
 */
export function withGameSystem<T extends Partial<NpcStatBlock>>(statBlock: T, gameSystem: string | null | undefined): T {
  return isGameSystem(gameSystem) ? { ...statBlock, gameSystem } : statBlock;
}

/** A package's entry whose definition, with a `creatures` block, and the creatures' formulas the page holds. */
export type PackageCreatureEntry = PackageSystemEntry & {
  readonly definition: SystemPackage & { readonly creatures: PackageCreatures };
  readonly creatureSheet: PackageSheet;
};

/** Whether the entry is a package's whose creatures the page holds. */
export function holdsCreatures(entry: PackageSystemEntry | undefined): entry is PackageCreatureEntry {
  return entry !== undefined && entry.creatureModel === 'package' && entry.definition?.creatures !== undefined && entry.creatureSheet !== null;
}

/**
 * The package a stat block's label names: a label that is no game system
 * CozyVTT ships, nor the value one had before 1.7.0, and is written as a
 * package's id is. Null for any other label, and for none.
 */
function namedPackage(statBlock: Pick<NpcStatBlock, 'gameSystem'> | null | undefined): string | null {
  const label = statBlock?.gameSystem;
  if (typeof label !== 'string' || isBuiltInSystem(label) || normaliseGameSystem(label) !== undefined) return null;
  return PACKAGE_ID_PATTERN.test(label) ? label : null;
}

/**
 * How the creature editors edit a stat block, asked by the system it is read
 * as (its label, else the campaign's; statBlockSystem):
 * - `system`: by the editors of a system CozyVTT ships, as `system`, which
 *   is null where neither the label nor the campaign names one the page
 *   knows (edited as 5E, named for none). A package without a `creatures`
 *   block, or before its definition is held, is edited as no system's.
 * - `package`: by the package's own editor.
 * - `notHeld`: not at all. The label names a package whose definition the
 *   page does not hold, whatever the campaign, or one held without a
 *   `creatures` block while the stat block holds values (the block went in
 *   an update); any other editor would write over its values.
 *   StatBlockNotHeld fetches the definition `id` names.
 */
export type StatBlockEditing =
  | { readonly kind: 'system'; readonly system: string | null }
  | { readonly kind: 'package'; readonly entry: PackageCreatureEntry }
  | { readonly kind: 'notHeld'; readonly id: string };

export function statBlockEditing(
  campaignSystem: string | null | undefined,
  statBlock: Pick<NpcStatBlock, 'gameSystem' | 'values'> | null | undefined
): StatBlockEditing {
  const named = namedPackage(statBlock);
  if (named !== null) {
    const entry = installedEntry(named);
    if (holdsCreatures(entry)) return { kind: 'package', entry };
    if (entry?.definition != null && statBlock?.values === undefined) return { kind: 'system', system: named };
    return { kind: 'notHeld', id: named };
  }
  const system = namedStatBlockSystem(campaignSystem, statBlock);
  const entry = installedEntry(system);
  return holdsCreatures(entry) ? { kind: 'package', entry } : { kind: 'system', system };
}

/** The six scores every stat block holds, at 10. */
const NEUTRAL_ABILITIES: NpcStatBlock['abilities'] = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };

/**
 * A new stat block for a creature of the campaign's system. A package
 * whose creatures the page holds gets the envelope every stat block must
 * hold at neutral values its editor never shows (AC 0, no speed, every
 * score 10), the defaults of its number fields, the hit points those give
 * where it fixes or works them out, and its name. Anything else gets the
 * blank stat block the editors have always started from, named by its
 * first edit.
 */
export function blankStatBlock(campaignSystem: string | null | undefined): NpcStatBlock {
  const entry = installedEntry(campaignSystem);
  if (!holdsCreatures(entry)) return { ac: 10, speed: '30 ft.', abilities: { ...NEUTRAL_ABILITIES } };
  const values: Record<string, unknown> = {};
  for (const section of entry.definition.creatures.sections) {
    if (section.type !== 'group') continue;
    for (const field of section.fields) if (field.type === 'number' && field.default !== undefined) values[field.id] = field.default;
  }
  const hpMax = creatureHitPointMaximum(entry.definition, entry.creatureSheet, values);
  return {
    gameSystem: entry.id,
    ac: 0,
    speed: '',
    abilities: { ...NEUTRAL_ABILITIES },
    ...(hpMax !== null ? { hpMax } : {}),
    values,
  };
}
