// ============================================
// Game System Badge
// Display badge for game system with color coding
// ============================================

import type { GameSystem } from '@/types';
import { FLEXIBLE_SYSTEM_LABEL, UNSUPPORTED_SYSTEM_LABEL } from '@/constants/game-systems';
import { isKnownSystem, systemEntry } from '@/game-systems/registry';

interface GameSystemBadgeProps {
  gameSystem: GameSystem | null;
  size?: 'sm' | 'md' | 'lg';
  showFull?: boolean; // Show full label vs short label
}

/** No game system's colours: a Flexible sheet, or a code this build does not know. */
const PLAIN_COLORS = { bg: 'bg-surface', text: 'text-ink-muted', border: 'border-ink/20' };

export default function GameSystemBadge({
  gameSystem,
  size = 'md',
  showFull = false,
}: GameSystemBadgeProps) {
  // A code this build does not know, such as the value of a system CozyVTT
  // no longer supports, is shown as Unsupported system.
  const entry = systemEntry(gameSystem);
  const known = isKnownSystem(gameSystem);
  const colors = entry.tint ?? PLAIN_COLORS;
  const label = known
    ? showFull ? entry.label : entry.shortLabel
    : gameSystem ? UNSUPPORTED_SYSTEM_LABEL : FLEXIBLE_SYSTEM_LABEL;

  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 border
                 ${colors.bg} ${colors.text} ${colors.border}
                 ${size === 'sm' ? 'text-xs' : size === 'lg' ? 'text-sm font-medium' : 'text-xs font-medium'}`}
      title={known && !showFull ? entry.label : undefined}
    >
      {label}
    </span>
  );
}
