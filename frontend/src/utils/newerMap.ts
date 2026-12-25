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
 */
export function newerMap<T extends Pick<CampaignMap, 'updatedAt'>>(held: T, map: T): T {
  return held.updatedAt > map.updatedAt ? held : map;
}
