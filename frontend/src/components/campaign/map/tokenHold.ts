// ============================================
// A held token: where it is drawn, the square a pointer carries it to, and
// the move that puts it back. On a map with no grid a "square" here is the
// exact point, and on one of hexes where the token stands on them, by the
// map's own kind of grid (map/coords.ts).
//
// Picking a token up and moving the cursor sends every other client a move
// per frame, so they draw the token wherever the cursor went. Placing it
// sends the final square. Cancelling the hold sent nothing, and the others
// were left showing the token at the last cursor position until it next
// moved. The release is one more move, back to the square it was picked up
// from, so their picture matches the one the server still holds.
//
// A mouse carries a held token wherever it goes over the map, and so does a
// pen hovering over it. A finger carries one only while it drags it; a token
// taken by a tap stays on its own square when the finger lifts, and while
// another drag pans the map, until a tap puts it down. Where nothing carries
// it, it is drawn on its own square, as the store has it.
//
// While it is held, the map's lower left shows how far it has come from its
// own square to where it would be put down, measured as the ruler measures.
// ============================================

import type { Position, Token, TokenMoveEvent } from '@/types';
import { gridMeasure, type GridMeasure, type MeasuredMap } from '@/utils/geometry';
import { carriedFrom, carriedPosition, mapCells, takesFractions, type CellsOfMap } from './coords';
import { isPointerOn, type TokenPointer } from './tokenHitTest';
import type { PlacedToken } from './tokenPicture';

/** The move that puts a held token back where it was picked up. */
export function releaseHeldToken(token: Pick<Token, 'id' | 'position'>, mapId: string): TokenMoveEvent {
  return { tokenId: token.id, mapId, x: token.position.x, y: token.position.y };
}

/**
 * A pointer carrying a held token: the grid square under it, and the square
 * of the token it took the token by, counted from the token's own square. On
 * a map with no grid or with hexes, the point under it and the part of the
 * token it took.
 */
export interface Carrier {
  square: Position;
  offset: Position;
}

/**
 * The square a carried token stands on: the pointer's square less the
 * offset, so the square it was taken by stays under the pointer, and kept
 * whole on the map.
 */
export function carriedSquare(carrier: Carrier, size: Token['size'], map: CellsOfMap): Position {
  return carriedPosition(mapCells(map), carrier.square, carrier.offset, size);
}

/**
 * Where a held token is drawn: under the pointer that carries it while one
 * does, and otherwise on its own square. `held` is the token as the store
 * has it, whose square someone else's move may have changed.
 */
export function heldDrawnAt(held: Pick<Token, 'position' | 'size'>, carrier: Carrier | null, map: CellsOfMap): Position {
  return carrier ? carriedSquare(carrier, held.size, map) : held.position;
}

/**
 * Whether a press on a held token puts it back where it was: on a map with no
 * grid or with hexes, a finger's or a pen's on the token as it waits on its
 * own place, carried by nothing. Its second tap lands a little way from its
 * first, and would move the token by the distance between the two, or onto
 * the next hex, which a corner of the token is over. On a map of squares
 * the square tapped says it already, and a token a mouse holds is under the
 * pointer wherever it is pressed.
 */
export function pressPutsBack(held: PlacedToken, press: { at: TokenPointer; byMouse: boolean; carried: boolean }, map: CellsOfMap): boolean {
  return takesFractions(map.gridType) && !press.byMouse && !press.carried && isPointerOn(held, press.at, map);
}

/**
 * How far a held token has come: from its own square, as the store has it,
 * to where it is drawn (heldDrawnAt), by the map's Grid Scale and diagonal
 * rule, as the ruler takes them. On hexes it is the hexes from where it stood
 * to where it would stand, so a token on a corner that goes to the next one
 * has come one, though the ruler may find both on one hex.
 */
export function carriedDistance(
  held: Pick<Token, 'position' | 'size'>,
  carrier: Carrier | null,
  map: CellsOfMap & MeasuredMap,
): GridMeasure {
  const from = carriedFrom(mapCells(map), held.position, held.size);
  return gridMeasure(from, carrier ? carriedSquare(carrier, held.size, map) : from, map);
}
