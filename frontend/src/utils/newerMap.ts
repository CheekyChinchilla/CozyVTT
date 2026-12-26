// ============================================
// Which of two copies of one map is the newer
// ============================================

import type { CampaignMap } from '@/types';

/**
 * `map`, the server's answer to something this page did, unless `held` is of
 * a later change. An answer carries the map as its own request left it, and
 * comes by another road than the live table's news: a save in another tab a
 * moment later may be heard of first, and the answer would take the map back.
 * What the live table sends needs no such check, as it comes in order.
 * Only the GM is sent when a map was changed: a player's page saves none, and
 * takes each as it is read.
 */
export function newerMap<T extends Pick<CampaignMap, 'updatedAt'>>(held: T, map: T): T {
  if (held.updatedAt === undefined || map.updatedAt === undefined) return map;
  return held.updatedAt > map.updatedAt ? held : map;
}

/** The campaign's list of maps as just read, but for those the page has `held` a later change of since: it heard of it while the answer was on its way. */
export function newerMaps<T extends Pick<CampaignMap, 'id' | 'updatedAt'>>(held: readonly T[] | undefined, read: readonly T[]): T[] {
  const byId = new Map(held?.map((map) => [map.id, map]));
  return read.map((map) => newerMap(byId.get(map.id) ?? map, map));
}
