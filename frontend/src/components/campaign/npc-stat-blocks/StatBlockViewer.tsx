/**
 * StatBlockViewer
 * Renders an NPC stat block in a cozy, parchment-styled panel, as the
 * campaign's game system shows one (game-systems/statBlocks.tsx).
 */

import type { NpcStatBlock } from '@/types';
import type { GameSystem } from '@/types';
import { renderStatBlock } from '@/game-systems/statBlocks';

interface StatBlockViewerProps {
  statBlock: NpcStatBlock;
  tokenName: string;
  gameSystem: GameSystem | null;
}

export default function StatBlockViewer({ statBlock, tokenName, gameSystem }: StatBlockViewerProps) {
  return renderStatBlock(gameSystem, { statBlock, tokenName });
}
