/**
 * The stat block a creature is shown in, for each game system: one for
 * every system, and the plain one for a campaign with no system or with a
 * value CozyVTT does not know.
 *
 * A stat block is shown as the system its label names, where the page
 * holds that system, and as the campaign's otherwise
 * (game-systems/statBlockSystem.ts), so a 5E creature placed in a Horror
 * d100 campaign keeps its 5E stat block. A creature of an installed
 * package with a `creatures` block is shown as that block describes it; a
 * package without one shows its creatures as no system does.
 *
 * Apart from registry.ts so that asking a system's entry loads no stat block.
 */

import type { ComponentProps, ReactNode } from 'react';
import { GameSystem } from '@/types/gameSystem';
import FifthEditionStatBlock from '@/components/campaign/npc-stat-blocks/FifthEditionStatBlock';
import FantasyD20StatBlockView from '@/components/campaign/npc-stat-blocks/FantasyD20StatBlockView';
import HorrorD100StatBlockView from '@/components/campaign/npc-stat-blocks/HorrorD100StatBlockView';
import GenericStatBlock from '@/components/campaign/npc-stat-blocks/GenericStatBlock';
import PackageStatBlockView, { PackageStatBlockNotice, type StatBlockRollHandler } from '@/components/campaign/npc-stat-blocks/PackageStatBlockView';
import { normaliseGameSystem } from '@/legacy/gameSystemAliases';
import { PACKAGE_ID_PATTERN } from '@/constants/sheetLimits';
import { isBuiltInSystem, systemEntry } from './registry';
import { labelledSystem } from './statBlockSystem';

/**
 * What a stat block is handed: the creature's numbers and the name over
 * them, and the table's dice where the host has a table to roll on, which
 * the stat block of a package's creature gives roll buttons for.
 */
export type StatBlockProps = ComponentProps<typeof GenericStatBlock> & { onRoll?: StatBlockRollHandler };

const STAT_BLOCKS: Readonly<Record<GameSystem, (props: StatBlockProps) => ReactNode>> = {
  [GameSystem.FIFTH_EDITION]: ({ statBlock, tokenName }) => <FifthEditionStatBlock statBlock={statBlock} tokenName={tokenName} />,
  [GameSystem.FANTASY_D20]: ({ statBlock, tokenName }) => <FantasyD20StatBlockView statBlock={statBlock} tokenName={tokenName} />,
  [GameSystem.HORROR_D100]: ({ statBlock, tokenName }) => <HorrorD100StatBlockView statBlock={statBlock} tokenName={tokenName} />,
};

/** The package a stat block's label names when the page holds no system of that name: an id a package could have, and no built-in system's. */
function unheldPackage(label: unknown): string | null {
  if (typeof label !== 'string' || !PACKAGE_ID_PATTERN.test(label)) return null;
  return isBuiltInSystem(normaliseGameSystem(label) ?? label) ? null : label;
}

/**
 * The stat block of a creature in a campaign of `campaignSystem`, shown as
 * the system its label names where the page holds it, and as the
 * campaign's otherwise; the plain one for no system or a value CozyVTT
 * does not know. A stat block read as a package's, while the page waits
 * for its definition, and one naming a package the page does not hold,
 * show a notice with their lists and notes.
 */
export function renderStatBlock(campaignSystem: string | null | undefined, props: StatBlockProps): ReactNode {
  const { statBlock, tokenName, onRoll } = props;
  const labelled = labelledSystem(statBlock);
  const unheld = labelled === null ? unheldPackage(statBlock.gameSystem) : null;
  if (unheld !== null) return <PackageStatBlockNotice statBlock={statBlock} tokenName={tokenName} systemName={unheld} loading={false} />;
  const system = labelled ?? campaignSystem;
  if (isBuiltInSystem(system)) return STAT_BLOCKS[system](props);
  const entry = systemEntry(system);
  if (entry.kind === 'package') {
    const { definition, creatureSheet } = entry;
    if (definition === null) return <PackageStatBlockNotice statBlock={statBlock} tokenName={tokenName} systemName={entry.label} loading />;
    if (creatureSheet !== null) return <PackageStatBlockView statBlock={statBlock} tokenName={tokenName} entry={{ ...entry, definition, creatureSheet }} onRoll={onRoll} />;
  }
  return <GenericStatBlock statBlock={statBlock} tokenName={tokenName} />;
}
