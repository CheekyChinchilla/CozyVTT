/**
 * The stat block a creature is shown in, for each game system: one for
 * every system, and the plain one for a stat block nothing names a system
 * for.
 *
 * A stat block is shown as it is read (statBlockReading in
 * statBlockSystem.ts): as the system its label names, else the campaign's
 * where CozyVTT ships it, so a 5E creature placed in a Horror d100 campaign
 * keeps its 5E stat block; a creature of an installed package as its
 * `creatures` block describes it; one naming a package the page does not
 * hold by a notice while its definition is fetched or where it cannot be
 * had; and the plain one where nothing names a system: an unlabelled stat
 * block in a campaign with no system or of a package.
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
import { statBlockReading } from './statBlockSystem';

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

/** The stat block of a creature in a campaign of `campaignSystem`, as it is read. */
export function renderStatBlock(campaignSystem: string | null | undefined, props: StatBlockProps): ReactNode {
  const { statBlock, tokenName, onRoll } = props;
  const reading = statBlockReading(campaignSystem, statBlock);
  switch (reading.kind) {
    case 'builtIn':
      return reading.named ? STAT_BLOCKS[reading.system](props) : <GenericStatBlock statBlock={statBlock} tokenName={tokenName} />;
    case 'package':
      return <PackageStatBlockView statBlock={statBlock} tokenName={tokenName} entry={reading.entry} onRoll={onRoll} />;
    case 'notHeld':
      return <PackageStatBlockNotice statBlock={statBlock} tokenName={tokenName} id={reading.id} />;
  }
}
