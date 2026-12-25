// ============================================
// How large a token is, and where its centre is in map pixels
//
// The point a token sees from, and the point at which others see it. The
// server decides which tokens to send a player from it; the client draws
// sight from it and picks what a preview shows. It is the same file, byte for
// byte, in backend/src/utils and frontend/src/utils; a backend test fails if
// the two copies drift.
//
// Token grid coordinates count y from the bottom row, and a token covers
// `height` rows upward from its position. Map pixels count y from the top,
// so the centre is half the token's height below its top edge.
// ============================================

/** A token's size as its map's list holds it, which nothing has checked since it was written. */
export type StoredSize = { width?: unknown; height?: unknown } | null | undefined;

export interface CentredToken {
  position: { x: number; y: number };
  size?: StoredSize;
}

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
 * How far around its centre a token makes things out with no light and no
 * darkvision, in cells: half its longer side, its own ground.
 */
export function ownReach(size: StoredSize): number {
  const { width, height } = sizeInCells(size);
  return Math.max(width, height) / 2;
}

/** The centre of a token's box, in map pixels with y counted from the top. */
export function tokenCentre(token: CentredToken, gridSize: number, mapHeight: number): { x: number; y: number } {
  const { width, height } = sizeInCells(token.size);
  return {
    x: (token.position.x + width / 2) * gridSize,
    y: (mapHeight - token.position.y - height / 2) * gridSize,
  };
}
