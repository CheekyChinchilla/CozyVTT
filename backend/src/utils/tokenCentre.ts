// ============================================
// How large a token is, where it stands and may stand, and where its centre
// is in map pixels
//
// The point a token sees from, and the point at which others see it. The
// server decides which tokens to send a player from it; the client draws
// sight from it and picks what a preview shows. The square of the fog a token
// is judged by, and where a token fits on a map, are here for both as well.
// It is the same file, byte for byte, in
// backend/src/utils and frontend/src/utils; a backend test fails if the two
// copies drift.
//
// Token grid coordinates count y from the bottom row, and a token covers
// `height` rows upward from its position. Map pixels count y from the top,
// so the centre is half the token's height below its top edge.
// ============================================

/** A token's size as its map's list holds it, which nothing has checked since it was written. */
export type StoredSize = { width?: unknown; height?: unknown } | null | undefined;

/** A token's position as its map's list holds it, unchecked in the same way. */
export type StoredPosition = { x?: unknown; y?: unknown } | null | undefined;

export interface CentredToken {
  position: StoredPosition;
  size?: StoredSize;
}

/** The most cells a side of a token may cover; TOKEN_LIMITS has it from here. A map may hold a wider one, stored before there was a limit. */
export const WIDEST_SIDE = 10;

/**
 * A token's size in cells, by the size stored for it: a side that is no size
 * at all, or none stored, is one cell. Everything that asks how large a token
 * is asks this, so a stored size that cannot be read means the same thing to
 * what is sent, drawn, picked and placed.
 */
export function sizeInCells(size: StoredSize): { width: number; height: number } {
  const cells = (side: unknown): number => (typeof side === 'number' && Number.isFinite(side) && side > 0 ? side : 1);
  return { width: cells(size?.width), height: cells(size?.height) };
}

/**
 * The cells a token covers along each side, by the size stored for it
 * (sizeInCells), a part of a cell counted as the whole of it. Everything that
 * asks what a token covers to place it asks this, so no stored size can give
 * a position that is no number, or leave part of a token off the map.
 */
export function footprintOf(size: StoredSize): { width: number; height: number } {
  const { width, height } = sizeInCells(size);
  return { width: Math.ceil(width), height: Math.ceil(height) };
}

/**
 * Whether a token of this size, on a map of hexes, is centred where three
 * hexes meet, and not on a hex: one an even number of cells wide, by its
 * longer side.
 */
export function standsOnCorner(size: StoredSize): boolean {
  const { width, height } = footprintOf(size);
  return Math.max(width, height) % 2 === 0;
}

/**
 * A position that keeps the token's whole footprint (footprintOf) on a map:
 * pulled back from the far edge by its size, never below zero. A token larger
 * than the map starts at its corner. The page offers a move by it and the
 * server stores one by it, so what is offered is what is stored.
 */
export function clampTokenPosition(
  position: { x: number; y: number },
  size: StoredSize,
  map: { width: number; height: number }
): { x: number; y: number } {
  const covers = footprintOf(size);
  return {
    x: Math.max(0, Math.min(position.x, map.width - covers.width)),
    y: Math.max(0, Math.min(position.y, map.height - covers.height)),
  };
}

/**
 * How far around its centre a token makes things out with no light and no
 * darkvision, in cells: half its longer side, its own ground.
 */
export function ownReach(size: StoredSize): number {
  const { width, height } = sizeInCells(size);
  return Math.max(width, height) / 2;
}

/**
 * Where a token stands, by the position stored for it, or null where a side
 * is no finite number. Such a token has no place: it sees nothing, no player
 * is sent it, and it takes no square from another, until somebody puts it
 * down. A side is never guessed at, since a token at a point it was never put
 * would show its player what can be seen from there.
 */
export function placeOf(position: StoredPosition): { x: number; y: number } | null {
  const { x, y } = position ?? {};
  return typeof x === 'number' && Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y) ? { x, y } : null;
}

/** The centre of a token's box, in map pixels with y counted from the top, or null for one with no place (placeOf). */
export function tokenCentre(token: CentredToken, gridSize: number, mapHeight: number): { x: number; y: number } | null {
  const place = placeOf(token.position);
  if (!place) return null;
  const { width, height } = sizeInCells(token.size);
  return {
    x: (place.x + width / 2) * gridSize,
    y: (mapHeight - place.y - height / 2) * gridSize,
  };
}

/**
 * Whether one token stands on another: the centre of one is within the
 * other's own ground (ownReach). Never for one with no place (placeOf). On a
 * map of hexes the server moves a token added with no drop off another by it,
 * and the page sends no place that it would.
 */
export function standsOnOther(one: CentredToken, other: CentredToken): boolean {
  const from = tokenCentre(one, 1, 0);
  const to = tokenCentre(other, 1, 0);
  if (!from || !to) return false;
  return Math.hypot(to.x - from.x, to.y - from.y) < Math.max(ownReach(one.size), ownReach(other.size));
}

/**
 * The cell of a map a token's centre is in, numbered as fog numbers its
 * squares: from the top left, row by row. It decides whether fog hides the
 * token: the server sends a player a token whose cell is revealed, and the
 * page draws it.
 *
 * A centre on the line between two cells, as a token of two whole squares
 * has, is in the left one and the lower one. One past the map's edge, as a
 * token larger than the map can have, is in the nearest cell. Null for a
 * token with no place (placeOf).
 */
export function centreCell(token: CentredToken, map: { width: number; height: number }): number | null {
  const place = placeOf(token.position);
  if (!place) return null;
  const { width, height } = sizeInCells(token.size);
  const cellOf = (from: number, cells: number, side: number) => Math.max(0, Math.min(Math.ceil(from + cells / 2) - 1, side - 1));
  const rowFromTop = map.height - 1 - cellOf(place.y, height, map.height);
  return rowFromTop * map.width + cellOf(place.x, width, map.width);
}
