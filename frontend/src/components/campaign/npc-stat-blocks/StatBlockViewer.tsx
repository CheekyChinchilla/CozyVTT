/**
 * StatBlockViewer
 * Renders an NPC stat block in a cozy, parchment-styled panel, as the
 * campaign's game system shows one (game-systems/statBlocks.tsx).
 */

import type { NpcStatBlock } from '@/types';
import { renderStatBlock } from '@/game-systems/statBlocks';

interface StatBlockViewerProps {
  statBlock: NpcStatBlock;
  tokenName: string;
  /** The campaign's own system; one CozyVTT does not ship is shown as none. */
  gameSystem: string | null;
}

export default function StatBlockViewer({ statBlock, tokenName, gameSystem }: StatBlockViewerProps) {
  return renderStatBlock(gameSystem, { statBlock, tokenName });
}
