/**
 * The stat block a creature is shown in, for each game system: one for
 * every system, and the plain one for a campaign with no system or with a
 * value CozyVTT does not know.
 *
 * Apart from registry.ts so that asking a system's entry loads no stat block.
 */

import type { ComponentProps, ReactNode } from 'react';
import { GameSystem } from '@/types/gameSystem';
import FifthEditionStatBlock from '@/components/campaign/npc-stat-blocks/FifthEditionStatBlock';
import FantasyD20StatBlockView from '@/components/campaign/npc-stat-blocks/FantasyD20StatBlockView';
import HorrorD100StatBlockView from '@/components/campaign/npc-stat-blocks/HorrorD100StatBlockView';
import GenericStatBlock from '@/components/campaign/npc-stat-blocks/GenericStatBlock';
import { isBuiltInSystem } from './registry';

/** What a stat block is handed: the creature's numbers and the name over them. */
export type StatBlockProps = ComponentProps<typeof GenericStatBlock>;

const STAT_BLOCKS: Readonly<Record<GameSystem, (props: StatBlockProps) => ReactNode>> = {
  [GameSystem.FIFTH_EDITION]: ({ statBlock, tokenName }) => <FifthEditionStatBlock statBlock={statBlock} tokenName={tokenName} />,
  [GameSystem.FANTASY_D20]: ({ statBlock, tokenName }) => <FantasyD20StatBlockView statBlock={statBlock} tokenName={tokenName} />,
  [GameSystem.HORROR_D100]: ({ statBlock, tokenName }) => <HorrorD100StatBlockView statBlock={statBlock} tokenName={tokenName} />,
};

/** The stat block of a creature in a campaign of `system`; the plain one for no system or a value CozyVTT does not know. */
export function renderStatBlock(system: string | null | undefined, props: StatBlockProps): ReactNode {
  if (isBuiltInSystem(system)) return STAT_BLOCKS[system](props);
  return <GenericStatBlock statBlock={props.statBlock} tokenName={props.tokenName} />;
}
