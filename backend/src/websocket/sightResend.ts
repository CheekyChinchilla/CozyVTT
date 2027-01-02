/**
 * On a lit map, which tokens a player is sent depends on the lights, walls
 * and doors. After any of them changes, players are sent the map again as
 * they can now see it: a creature a new light shows, or a door opens onto,
 * appears at once, and one whose light goes out leaves their browser. Then
 * the initiative order goes to whoever it is another for: it names the
 * character of a combatant only to those the map sends that token
 * (tokensForOrder). Only for the map the table is on, since players are sent
 * no other.
 *
 * After a change of its lights the map goes to the connections it changed
 * anything for (`to`, tellingLights in lightNews.ts), and nowhere where there
 * are none. After one of its walls, which every player has, it goes to every
 * player, and callers ask for it only where that change reaches them
 * (wallChangeReachesPlayers and the like in utils/spirit-layer.ts): a closed
 * door locked or unlocked changes nothing a player can see, and the map
 * arriving would tell them that something had just changed.
 *
 * Changes come in bursts (a wall drawn as two segments, a replace after a
 * drag), so one re-send per map follows the first change of a burst by
 * SIGHT_RESEND_MS, for all of them saved by then; a later one starts the
 * next. Counted from the last change, a player opening and closing a door
 * faster than that kept the map from everyone. The frames of a drag go by the
 * change at once.
 */

import type { Server } from 'socket.io';
import { prisma } from '../config/database';
import { inBackgroundAfter } from '../utils/backgroundWork';
import logger from '../utils/logger';
import { resendInitiativeState } from './handlers/initiative';
import { getState as getCombatState } from './initiativeState';
import { broadcastMapData } from './shared';
import { noteSightChange, sightToTell, type SightAudience } from './sightChanges';

const SIGHT_RESEND_MS = 150;
/** The re-sends waiting for their time, by campaign and map: whom each goes to so far, and what to call once it has gone out. */
const pendingSightResends = new Map<string, { audiences: SightAudience[]; told: Array<() => void> }>();

export function resendSightAfterChange(io: Server, campaignId: string, mapId: string, to: SightAudience = 'players'): void {
  noteSightChange(mapId);
  if (to !== 'players' && to.size === 0) return;
  const key = `${campaignId}:${mapId}`;
  const told = sightToTell(mapId, to);
  const waiting = pendingSightResends.get(key);
  if (waiting) {
    waiting.audiences.push(to);
    waiting.told.push(told);
    return;
  }
  const pending = { audiences: [to], told: [told] };
  pendingSightResends.set(key, pending);
  inBackgroundAfter('sight re-sent after a light or wall change', SIGHT_RESEND_MS, async () => {
    pendingSightResends.delete(key);
    try {
      // Asked first, as most maps are not lit; where it cannot be, they are sent it.
      const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: { lightingEnabled: true } }).catch((err: unknown) => {
        logger.warn('Whether a map is lit could not be read after a change of its walls or lights; it is sent again as if it were', { err, mapId });
        return { lightingEnabled: true };
      });
      if (!map?.lightingEnabled) return;
      const pages = new Set(pending.audiences.flatMap((audience) => (audience === 'players' ? [] : [...audience])));
      await broadcastMapData(io, campaignId, mapId, pending.audiences.includes('players') ? 'players' : { gm: false, tokens: [], pages });
    } finally {
      for (const gone of pending.told) gone();
    }
    if (getCombatState(campaignId).combatants.some((c) => c.mapId === mapId)) await resendInitiativeState(io, campaignId);
  });
}
