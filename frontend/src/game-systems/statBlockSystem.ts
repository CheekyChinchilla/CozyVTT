/**
 * How a creature's stat block is read: the one decision the stat block
 * viewer, the Roll picker, a creature's roll modes and the creature editors
 * all ask (`statBlockReading`). The server reads a stat block by the same
 * rule (statBlockEntry in backend/src/game-systems/registry.ts); the table
 * in test/fixtures/statBlockReadings.json holds the two together.
 *
 * - A label (`gameSystem`, which the creature editors and the SRD import
 *   write) naming a system CozyVTT ships is read as that system, in any
 *   campaign, so a 5E creature placed in a Horror d100 campaign keeps its
 *   5E stat block, rolls and roll modes. A label an older version wrote
 *   names its system by its current value.
 * - A label written as a package's id is read as that package's creature
 *   where the page holds the package with a `creatures` block; as not held
 *   where it holds no definition of it, or holds one without the block
 *   while the stat block keeps `values` its package no longer reads; and,
 *   held without the block and keeping none, as the system stat blocks are
 *   shaped for, as no system's creatures are.
 * - A stat block naming neither is read as the campaign's system where
 *   CozyVTT ships it, and otherwise as the system the no-system entry names
 *   as `creatureSystem` (5E), shown plain: in a campaign with no system, of
 *   a value the page does not know, or of an installed package, where every
 *   creature made before the package had creatures is a 5E stat block with
 *   no label.
 */

import type { NpcStatBlock } from '@/types';
import type { GameSystem } from '@/types/gameSystem';
import { normaliseGameSystem } from '@/legacy/gameSystemAliases';
import { PACKAGE_ID_PATTERN } from '@/constants/sheetLimits';
import type { PackageCreatures, SystemPackage } from '@/utils/rules/packageDefinition';
import type { PackageSheet } from '@/utils/rules/packageSheet';
import { NO_SYSTEM, isBuiltInSystem, type PackageSystemEntry } from './registry';
import { installedEntry } from './installedSystems';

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
 * How a stat block is read:
 * - `builtIn`: as `system`, a system CozyVTT ships. `named` where the label
 *   or a campaign of that system names it, which the viewer shows as that
 *   system's stat block; not where nothing the page reads names a system,
 *   which it shows plain and the editors leave unlabelled.
 * - `package`: as the creature of a package the page holds with creatures.
 * - `notHeld`: as the creature of the package `id`, which the page does not
 *   hold: nothing is offered to roll or edit, and the viewer fetches the
 *   definition and shows a notice until it comes.
 */
export type StatBlockReading =
  | { readonly kind: 'builtIn'; readonly system: GameSystem; readonly named: boolean }
  | { readonly kind: 'package'; readonly entry: PackageCreatureEntry }
  | { readonly kind: 'notHeld'; readonly id: string };

/** What nothing names: the system stat blocks are shaped for. */
const SHAPED_FOR: StatBlockReading = { kind: 'builtIn', system: NO_SYSTEM.creatureSystem, named: false };

export function statBlockReading(
  campaignSystem: string | null | undefined,
  statBlock: Pick<NpcStatBlock, 'gameSystem' | 'values'> | null | undefined,
): StatBlockReading {
  const label = statBlock?.gameSystem;
  if (typeof label === 'string' && label !== '') {
    const named = normaliseGameSystem(label) ?? label;
    if (isBuiltInSystem(named)) return { kind: 'builtIn', system: named, named: true };
    if (PACKAGE_ID_PATTERN.test(named)) {
      const entry = installedEntry(named);
      if (holdsCreatures(entry)) return { kind: 'package', entry };
      return entry?.definition != null && statBlock?.values === undefined ? SHAPED_FOR : { kind: 'notHeld', id: named };
    }
  }
  return isBuiltInSystem(campaignSystem) ? { kind: 'builtIn', system: campaignSystem, named: true } : SHAPED_FOR;
}
