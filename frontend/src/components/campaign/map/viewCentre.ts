// ============================================
// The middle of what the GM is looking at
//
// A token added with no drop position (Add to Map in the roster, a creature
// from the library, a token template, a token made in the Token Manager) is
// put near the middle of the map's view, not the middle of the map. The map
// canvas says where that is as the GM pans and zooms; whatever adds a token
// asks for it here. Which square the token ends on, and its name, the server
// settles (autoPlace on the add request). On a map of hexes the page finds
// the free hex, among the tokens in the store, and the server keeps it, or
// takes the nearest free one to it where a token has come to stand there.
//
// No React, no canvas.
// ============================================

import { TokenLayer, type CreateTokenRequest, type Position, type Size, type Token } from '@/types';
import { useGameStore } from '@/stores/gameStore';
import { freePosition, mapCells, type CellsOfMap } from './coords';

/** The point in the middle of each map's view, as a position, by map id. */
const centres = new Map<string, Position>();

/** The map canvas: this point is in the middle of the view of this map. */
export function publishViewCentre(mapId: string, at: Position): void {
  centres.set(mapId, at);
}

/** The map canvas, when its view of the map goes away. */
export function forgetViewCentre(mapId: string): void {
  centres.delete(mapId);
}

/**
 * The tokens of one layer of a map, as this page holds them. While another
 * map's are being replaced by this one's, it is taken as empty.
 */
export function tokensOnLayer(mapId: string, layer: TokenLayer = TokenLayer.TOKEN): Token[] {
  const { tokens, tokensMapId } = useGameStore.getState();
  return tokensMapId === mapId ? Object.values(tokens).filter((token) => (token.layer ?? TokenLayer.TOKEN) === layer) : [];
}

/**
 * The position and `autoPlace` to send with a token added with no drop
 * position, by its size and layer: the square in the middle of the map's
 * view, or on hexes the nearest place there that is clear of the layer's
 * other tokens (freePosition). It is the map's own middle where nothing has
 * been published (the map is not open on this page). `autoPlace` asks the
 * server for the nearest free square to it, or on hexes to keep it while it
 * is free and else for the nearest free hex, and for a numbered name.
 */
export function autoPlacement(
  map: CellsOfMap & { id: string },
  { size, layer }: { size: Size; layer?: TokenLayer },
): Pick<CreateTokenRequest, 'position' | 'autoPlace'> {
  const at = centres.get(map.id) ?? { x: map.width / 2, y: map.height / 2 };
  return {
    position: freePosition(mapCells(map), at, size, tokensOnLayer(map.id, layer)),
    autoPlace: true,
  };
}
