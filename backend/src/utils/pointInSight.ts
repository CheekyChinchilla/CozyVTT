// ============================================
// Whether a point lies in a polygon that is asked about many points
//
// What a token looks out on past thousands of walls has tens of thousands of
// corners, and so has what a light reaches. isPointVisible goes round all of
// them for one point, and on a lit map each creature is asked about with every
// one of a player's tokens and every light. Only the sides that pass the
// point's own height have a say in the answer, so the sides are filed once by
// the rows of the map they pass, and a point is asked of those in its row. The
// answer is isPointVisible's (raycasting.ts), by the same arithmetic on the
// same sides.
// ============================================

import { cornersOf, type Outline } from './outline';
import type { Point } from './raycasting';

/** A polygon of fewer corners is gone round each time. */
const CORNERS_FROM = 256;
const ROWS_AT_MOST = 512;
/** The sides filed, over all the rows, for each side there is: with more than this, as where most of them run the height of the map, it has fewer rows. */
const FILED_EACH_AT_MOST = 4;

/** A polygon's sides by the row: those of row `r` are the ones in `sides` from `starts[r]` to `starts[r + 1]`, each by the number of the corner it ends at. */
interface SidesByRow { rowOf: (y: number) => number; starts: Uint32Array; sides: Uint16Array | Uint32Array }

/** The sides of each polygon that has many, for as long as it is kept: at most 8 bytes a corner, where 65,536 corners or fewer can be numbered in two. */
const filed = new WeakMap<Outline, SidesByRow>();
const CORNERS_IN_TWO_BYTES = 0x10000;

function sidesByRow(ys: Float64Array): SidesByRow {
  const corners = ys.length;
  let [top, bottom] = [ys[0], ys[0]];
  for (const y of ys) {
    if (y < top) top = y;
    if (y > bottom) bottom = y;
  }
  /** The row each corner is in. */
  const rowAt = new Uint16Array(corners);
  for (let rows = ROWS_AT_MOST; ; rows /= 2) {
    const height = (bottom - top) / rows || 1;
    // It never falls as `y` grows, so a side is filed in the row of every point whose height it passes.
    const rowOf = (y: number) => {
      const row = (y - top) / height;
      return row <= 0 ? 0 : row >= rows ? rows - 1 : Math.floor(row);
    };
    for (let i = 0; i < corners; i += 1) rowAt[i] = rowOf(ys[i]);
    /** Calls `file` with each side and each of the rows it is filed in. */
    const eachFiled = (file: (side: number, row: number) => void) => {
      for (let i = 0, j = corners - 1; i < corners; j = i, i += 1) {
        const [first, last] = rowAt[j] < rowAt[i] ? [rowAt[j], rowAt[i]] : [rowAt[i], rowAt[j]];
        for (let row = first; row <= last; row += 1) file(i, row);
      }
    };
    const starts = new Uint32Array(rows + 1);
    eachFiled((_side, row) => { starts[row + 1] += 1; });
    for (let row = 0; row < rows; row += 1) starts[row + 1] += starts[row];
    if (rows > 1 && starts[rows] > FILED_EACH_AT_MOST * corners) continue;
    const next = starts.slice(0, rows);
    const sides = corners <= CORNERS_IN_TWO_BYTES ? new Uint16Array(starts[rows]) : new Uint32Array(starts[rows]);
    eachFiled((side, row) => {
      sides[next[row]] = side;
      next[row] += 1;
    });
    return { rowOf, starts, sides };
  }
}

/**
 * Files a polygon's sides, which takes about as long as going round it a few
 * times. isPointInSight does so at the first point it is asked; work done in
 * steps does it with the step that casts the polygon, so that the step that
 * asks about the first token does not do it for all of them.
 */
export function fileSides(outline: Outline): SidesByRow | undefined {
  if (cornersOf(outline) < CORNERS_FROM) return undefined;
  const known = filed.get(outline);
  if (known) return known;
  const made = sidesByRow(outline.y);
  filed.set(outline, made);
  return made;
}

/** Whether a line to the right of a point crosses the side that ends at corner `i`. */
function crossesSide(point: Point, { x, y }: Outline, i: number): boolean {
  const j = i === 0 ? x.length - 1 : i - 1;
  return ((y[i] > point.y) !== (y[j] > point.y)) && (point.x < (x[j] - x[i]) * (point.y - y[i]) / (y[j] - y[i]) + x[i]);
}

/** isPointVisible, for a polygon that is asked about one point after another. */
export function isPointInSight(point: Point, outline: Outline): boolean {
  const corners = cornersOf(outline);
  if (corners < 3) return false;
  let inside = false;
  const byRow = fileSides(outline);
  if (!byRow) {
    for (let i = 0; i < corners; i += 1) if (crossesSide(point, outline, i)) inside = !inside;
    return inside;
  }
  const { rowOf, starts, sides } = byRow;
  const row = rowOf(point.y);
  for (let at = starts[row], end = starts[row + 1]; at < end; at += 1) {
    if (crossesSide(point, outline, sides[at])) inside = !inside;
  }
  return inside;
}
