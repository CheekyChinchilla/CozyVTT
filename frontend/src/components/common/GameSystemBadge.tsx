// ============================================
// Game System Badge
// Display badge for game system with color coding
// ============================================

import type { SystemId } from '@/types';
import { FLEXIBLE_SYSTEM_LABEL, UNSUPPORTED_SYSTEM_LABEL } from '@/constants/game-systems';
import { isKnownSystem, systemEntry } from '@/game-systems/registry';
import { useInstalledSystems } from '@/hooks/useInstalledSystems';

interface GameSystemBadgeProps {
  gameSystem: SystemId | null;
  size?: 'sm' | 'md' | 'lg';
  showFull?: boolean; // Show full label vs short label
}

/** No game system's colours: a Flexible sheet, a code the page cannot answer for, or a package that names no tint. */
const PLAIN_COLORS = { bg: 'bg-surface', text: 'text-ink-muted', border: 'border-ink/20' };

export default function GameSystemBadge({
  gameSystem,
  size = 'md',
  showFull = false,
}: GameSystemBadgeProps) {
  // An installed package is shown by its own name and tint once the page
  // holds it. A code it cannot answer for, such as the value of a system
  // CozyVTT no longer supports, is shown as Unsupported system.
  useInstalledSystems();
  const entry = systemEntry(gameSystem);
  const known = isKnownSystem(gameSystem);
  const colors = entry.tint ?? PLAIN_COLORS;
  const label = known
    ? showFull ? entry.label : entry.shortLabel
    : gameSystem ? UNSUPPORTED_SYSTEM_LABEL : FLEXIBLE_SYSTEM_LABEL;
  // A package's name is a stranger's text and goes nowhere but text content:
  // its short label is shown, and its full name read out in place of it.
  const packageShort = entry.kind === 'package' && !showFull && entry.label !== entry.shortLabel;

  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 border
                 ${colors.bg} ${colors.text} ${colors.border}
                 ${size === 'sm' ? 'text-xs' : size === 'lg' ? 'text-sm font-medium' : 'text-xs font-medium'}`}
      title={entry.kind === 'builtIn' && !showFull ? entry.label : undefined}
    >
      {packageShort ? (
        <>
          <span aria-hidden="true">{label}</span>
          <span className="sr-only">{entry.label}</span>
        </>
      ) : label}
    </span>
  );
}
