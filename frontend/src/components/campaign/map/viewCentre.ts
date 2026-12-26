// ============================================
// The middle of what the GM is looking at
//
// A token added with no drop position (Add to Map in the roster, a creature
// from the library, a token template, a token made in the Token Manager) is
// put near the middle of the map's view, not the middle of the map. The map
// canvas says which square that is as the GM pans and zooms; whatever adds
// a token asks for it here. Which square the token ends on, and its name,
// the server settles (autoPlace on the add request).
//
// Pure: no React, no canvas.
// ============================================

import type { CreateTokenRequest } from '@/types';
import { clampTokenPosition } from '@/utils/tokenCentre';

type Square = { x: number; y: number };

const ONE_SQUARE = { width: 1, height: 1 };

/** The square in the middle of each map's view, by map id. */
const centres = new Map<string, Square>();

/** The map canvas: this square is in the middle of the view of this map. */
export function publishViewCentre(mapId: string, square: Square): void {
  centres.set(mapId, square);
}

/** The map canvas, when its view of the map goes away. */
export function forgetViewCentre(mapId: string): void {
  centres.delete(mapId);
}

/**
 * The position and `autoPlace` to send with a token added with no drop
 * position: the square in the middle of the map's view, kept on the map, or
 * the map's own middle where nothing has been published (the map is not open
 * on this page). `autoPlace` asks the server for the nearest free square to
 * it and a numbered name, which is a whole square on every kind of map.
 */
export function autoPlacement(map: { id: string; width: number; height: number }): Pick<CreateTokenRequest, 'position' | 'autoPlace'> {
  const seen = centres.get(map.id);
  return {
    position: seen
      ? clampTokenPosition(seen, ONE_SQUARE, map)
      : { x: Math.floor(map.width / 2), y: Math.floor(map.height / 2) },
    autoPlace: true,
  };
}
