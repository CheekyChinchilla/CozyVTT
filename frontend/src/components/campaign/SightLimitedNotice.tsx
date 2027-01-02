// ============================================
// Says whose sight on the map was given up on
//
// Past thousands of walls close together, or that each cross the map from side
// to side, the server gives up casting a token's rays, or a light's, and looks
// through no more of one player's tokens than come to so much together
// (SIGHT_LIMITS). The player then sees nothing by that token, and the preview
// of them shows the same. The GM is told which it is and what puts it right,
// over the map, until it is or they put it away.
// Only the GM is sent it (`sight:limited`), and only their page shows it.
// ============================================

import { useState } from 'react';
import { EyeOff } from 'lucide-react';
import { useCampaign } from '@/contexts/CampaignContext';
import { useGameStore } from '@/stores/gameStore';
import type { SightLimitedBroadcast } from '@/types/walls';
import { listed } from '@/utils/format';
import Button from '@/components/ui/Button';
import { mapGrid, positionAt } from './map/coords';
import { standingAt } from './map/standing';

/** At most so many tokens, and lights, are named; the rest are counted. */
const NAMED = 3;
const firstOf = (names: string[]) => listed(names.length > NAMED ? [...names.slice(0, NAMED), `${names.length - NAMED} more`] : names);

/** What the notice says. A light has no name, so it goes by its place, as the corner of the map gives it. */
export function sightLimitedText({ tokens, lights }: SightLimitedBroadcast, map: Parameters<typeof standingAt>[0] & Parameters<typeof mapGrid>[0]): string {
  const placeOf = (light: SightLimitedBroadcast['lights'][number]) => {
    const at = positionAt(mapGrid(map), light);
    return standingAt(map, at) ?? `(${at.x}, ${at.y})`;
  };
  const [sees, shines] = [tokens.length === 1 ? 'sees' : 'see', lights.length === 1 ? 'light' : 'lights'];
  const said = [
    ...(tokens.length > 0 ? [`${firstOf(tokens.map((token) => token.name))} ${sees} nothing on this map.`] : []),
    ...(lights.length > 0 ? [`The ${shines} at ${firstOf(lights.map(placeOf))} ${lights.length === 1 ? 'lights' : 'light'} nothing.`] : []),
  ];
  const moved = tokens.length > 0 && lights.length > 0 ? 'them' : tokens.length > 0 ? `the ${tokens.length === 1 ? 'token' : 'tokens'}` : `the ${shines}`;
  // A token is named too where its player's others come to all that is looked at for one player.
  const orMany = tokens.length > 0 ? ', or one player has too many tokens here' : '';
  return `${said.join(' ')} Too many walls lie close together there or cross the whole map${orMany}. Use fewer walls, or move ${moved}.`;
}

export default function SightLimitedNotice() {
  const told = useGameStore((s) => s.sightLimited);
  const { currentMap, userRole } = useCampaign();
  /** What the GM put away: they are told again once it is another. */
  const [putAway, setPutAway] = useState<SightLimitedBroadcast | null>(null);
  const isShown = told !== null && told !== putAway && currentMap?.id === told.mapId;

  if (userRole !== 'GM') return null;
  // The region stays on the page, so that a screen reader reads what comes into it.
  return (
    <div role="status">
      {isShown && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 bg-warning/10 border-b border-warning/30 text-warning-ink">
          <p className="flex flex-1 basis-60 items-center gap-1.5 text-xs">
            <EyeOff className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">{sightLimitedText(told, currentMap)}</span>
          </p>
          <Button type="button" variant="secondary" size="sm" onClick={() => setPutAway(told)}>
            Dismiss
          </Button>
        </div>
      )}
    </div>
  );
}
