/**
 * The game system a creature's stat block is read as: the one its label
 * names (`gameSystem`, which the token editor and the Creature Library
 * write, and the SRD import writes as 5E), where the page holds that
 * system; otherwise the campaign's; and where the campaign has none, or a
 * value the page does not know, the system its stat blocks are shaped for
 * (`creatureSystem`, 5E). A label an older version wrote names its system
 * by its current value.
 *
 * What a creature rolls, in which roll modes, and the heading over its
 * rolls are asked with this, so a 5E creature placed in a Horror d100
 * campaign keeps its 5E rolls and modes, and a Horror d100 one rolls 1d100.
 * The server settles a creature's initiative by the same rule
 * (statBlockEntry in backend/src/game-systems/registry.ts).
 */

import type { NpcStatBlock } from '@/types';
import { normaliseGameSystem } from '@/legacy/gameSystemAliases';
import { NO_SYSTEM, isKnownSystem } from './registry';

export function statBlockSystem(
  campaignSystem: string | null | undefined,
  statBlock: Pick<NpcStatBlock, 'gameSystem'> | null | undefined
): string {
  return namedStatBlockSystem(campaignSystem, statBlock) ?? NO_SYSTEM.creatureSystem;
}

/**
 * The system the stat block's label or the campaign names, by the same rule
 * as `statBlockSystem`; null where neither names one the page knows. The
 * creature editors edit a stat block as this system, and name it for none
 * where it is null.
 */
export function namedStatBlockSystem(
  campaignSystem: string | null | undefined,
  statBlock: Pick<NpcStatBlock, 'gameSystem'> | null | undefined
): string | null {
  const label = statBlock?.gameSystem;
  if (typeof label === 'string' && label !== '') {
    const named = normaliseGameSystem(label) ?? label;
    if (named !== null && isKnownSystem(named)) return named;
  }
  if (typeof campaignSystem === 'string' && isKnownSystem(campaignSystem)) return campaignSystem;
  return null;
}

/**
 * The game system a stat block's label names, by its current value, where
 * the page holds that system; null for a stat block with no label or one
 * naming a system the page does not hold. The stat block viewer asks this,
 * and shows an unlabelled block as the campaign's system shows one.
 */
export function labelledSystem(statBlock: Pick<NpcStatBlock, 'gameSystem'> | null | undefined): string | null {
  const label = statBlock?.gameSystem;
  if (typeof label !== 'string' || label === '') return null;
  const named = normaliseGameSystem(label) ?? label;
  return named !== null && isKnownSystem(named) ? named : null;
}
