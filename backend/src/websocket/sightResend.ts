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
 * Callers ask for it only after a change to the walls or lights players are
 * sent (wallChangeReachesPlayers, lightReachesPlayers and the like in
 * utils/spirit-layer.ts). A closed door locked or unlocked, or a light that
 * is off and stays off, changes nothing a player can see, and the map
 * arriving would tell them that something had just changed.
 *
 * Changes come in bursts (a wall drawn as two segments, a replace after a
 * drag), so one re-send per map follows the last change of a burst by
 * SIGHT_RESEND_MS. The frames of a drag go by the change at once.
 */

import type { Server } from 'socket.io';
import { prisma } from '../config/database';
import { inBackgroundAfter, type WaitingWork } from '../utils/backgroundWork';
import { resendInitiativeState } from './handlers/initiative';
import { getState as getCombatState } from './initiativeState';
import { broadcastMapData } from './shared';
import { noteSightChange } from './sightChanges';

const SIGHT_RESEND_MS = 150;
const pendingSightResends = new Map<string, WaitingWork>();

export function resendSightAfterChange(io: Server, campaignId: string, mapId: string): void {
  noteSightChange(mapId);
  const key = `${campaignId}:${mapId}`;
  pendingSightResends.get(key)?.cancel();
  pendingSightResends.set(key, inBackgroundAfter('sight re-sent after a light or wall change', SIGHT_RESEND_MS, async () => {
    pendingSightResends.delete(key);
    // Asked first, as most maps are not lit; where it cannot be, they are sent it.
    const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: { lightingEnabled: true } }).catch(() => ({ lightingEnabled: true }));
    if (!map?.lightingEnabled) return;
    await broadcastMapData(io, campaignId, mapId, 'players');
    if (getCombatState(campaignId).combatants.some((c) => c.mapId === mapId)) await resendInitiativeState(io, campaignId);
  }));
}
