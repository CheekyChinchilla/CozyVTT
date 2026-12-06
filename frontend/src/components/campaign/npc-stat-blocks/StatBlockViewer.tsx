/**
 * StatBlockViewer
 * Renders an NPC stat block in a cozy, parchment-styled panel, as the
 * game system it is read as shows one (game-systems/statBlocks.tsx): the
 * one its label names where the page holds it, the campaign's otherwise.
 * Drawn again when the page comes to hold an installed package's
 * definition, which a package creature's stat block waits for.
 */

import type { NpcStatBlock } from '@/types';
import { renderStatBlock, type StatBlockProps } from '@/game-systems/statBlocks';
import { useInstalledSystems } from '@/hooks/useInstalledSystems';

interface StatBlockViewerProps {
  statBlock: NpcStatBlock;
  tokenName: string;
  /** The campaign's own system, for a stat block whose label names none the page holds; one CozyVTT does not ship is shown as none. */
  gameSystem: string | null;
  /** Rolls at the table, for the roll buttons of a package creature's stat block; absent where there is no table to roll on. */
  onRoll?: StatBlockProps['onRoll'];
}

export default function StatBlockViewer({ statBlock, tokenName, gameSystem, onRoll }: StatBlockViewerProps) {
  useInstalledSystems();
  return renderStatBlock(gameSystem, { statBlock, tokenName, onRoll });
}
