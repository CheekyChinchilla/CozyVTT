// ============================================
// Whether a member may act on the map a socket event names, asked before the
// event waits for that map.
// ============================================

import type { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { canReadMap } from '../services/permissions';
import { MAP_TURN_LIMITS, within, withMapsLocked, type MapChange } from '../utils/mapTokens';
import { createTurnQueue } from '../utils/turnQueue';
import type { AuthenticatedFields } from './auth';

/** Who names a map: the campaign and the role their connection has. */
export type MapMember = { campaignId: string } & Pick<AuthenticatedFields, 'role'>;

/** The answer to an event that names a map withMapLockedFor turns away: the one a map that does not exist has. */
export const NOT_THEIR_MAP = { refused: 'Map not found' };

/** Whether a map is one of this member's campaign that they may read now: the GM any, anyone else the one the table is on (canReadMap). */
export async function mayActOnMap(mapId: string, { campaignId, role }: MapMember): Promise<boolean> {
  const map = await prisma.map.findUnique({ where: { id: mapId }, select: { campaignId: true, campaign: { select: { currentMapId: true } } } });
  return map !== null && map.campaignId === campaignId && canReadMap(role, mapId, map.campaign.currentMapId);
}

/**
 * The line for that question, for each map as one campaign's members name
 * it. Events sent together ask it one after another, so they go on to the
 * map's own line in the order they came. A member of another campaign waits
 * in a line of their own campaign's, and holds up nobody here.
 */
const asking = createTurnQueue();

/**
 * withMapsLocked, for the one map a member's event names. A map that is not
 * theirs to act on answers null, as one that does not exist does, before the
 * event joins the map's line: a member of any campaign can name any map, and
 * one that waited there held up the table it belongs to. `fn` asks again
 * under the lock, since the map or the role may have changed meanwhile.
 */
export async function withMapLockedFor<T>(
  mapId: string,
  member: MapMember,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  change: MapChange<T> = {},
): Promise<T | null> {
  const next = await asking.turnFor(`${member.campaignId}:${mapId}`);
  let changing: Promise<T>;
  try {
    if (!(await within(MAP_TURN_LIMITS.tellMs, 'Asking whose map it is', mayActOnMap(mapId, member)))) return null;
    // Takes its place in the map's line as it is called, before the next event asks.
    changing = withMapsLocked([mapId], fn, change);
  } finally {
    next();
  }
  return changing;
}
