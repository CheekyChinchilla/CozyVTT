// ============================================
// The lengths and shapes the map's grid files share
//
// It imports nothing, so coords.ts and hexGrid.ts can both be built on it.
// Everything else takes these from coords.ts.
// ============================================

/** A rectangle in map pixels, by its top left corner. */
export interface PxRect { x: number; y: number; w: number; h: number }

export type ArrowKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

/** A length in cells, in map pixels: a radius, a width, a tolerance. */
export function gridSquaresToPx(squares: number, cellPx: number): number {
  return squares * cellPx;
}

/** A length in map pixels, in cells. */
export function pxToGridSquares(px: number, cellPx: number): number {
  return px / cellPx;
}
