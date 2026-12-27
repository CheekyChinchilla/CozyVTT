// ============================================
// Whether a point lies in a polygon that is asked about many points
//
// What a token looks out on past thousands of walls has tens of thousands of
// corners, and so has what a light reaches. isPointVisible goes round all of
// them for one point, and on a lit map each creature is asked about with every
// one of a player's tokens and every light. Only the sides that pass the
// point's own height have a say in the answer, so the sides are filed once by
// the rows of the map they pass, and a point is asked of those in its row. The
// answer is isPointVisible's, by the same arithmetic on the same sides.
// ============================================

import { isPointVisible, type Point, type VisibilityPolygon } from './raycasting';

/** A polygon of fewer corners is gone round each time. */
const CORNERS_FROM = 256;
const ROWS_AT_MOST = 512;
/** The sides filed, over all the rows, for each side there is: with more than this, as where most of them run the height of the map, it has fewer rows. */
const FILED_EACH_AT_MOST = 4;

/** A polygon's sides by the row: those of row `r` are the ones in `sides` from `starts[r]` to `starts[r + 1]`, each by the number of the corner it ends at. */
interface SidesByRow { rowOf: (y: number) => number; starts: Uint32Array; sides: Uint32Array }

/** The sides of each polygon that has many, for as long as it is kept: at most 16 bytes a corner. */
const filed = new WeakMap<VisibilityPolygon, SidesByRow>();

function sidesByRow(points: readonly Point[]): SidesByRow {
  let [top, bottom] = [Infinity, -Infinity];
  for (const { y } of points) {
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  for (let rows = ROWS_AT_MOST; ; rows /= 2) {
    const height = (bottom - top) / rows || 1;
    // It never falls as `y` grows, so a side is filed in the row of every point whose height it passes.
    const rowOf = (y: number) => Math.min(rows - 1, Math.max(0, Math.floor((y - top) / height)));
    /** Calls `file` with each side and each of the rows it is filed in. */
    const eachFiled = (file: (side: number, row: number) => void) => {
      for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
        const [a, b] = [rowOf(points[j].y), rowOf(points[i].y)];
        for (let row = Math.min(a, b), last = Math.max(a, b); row <= last; row += 1) file(i, row);
      }
    };
    const starts = new Uint32Array(rows + 1);
    eachFiled((_side, row) => { starts[row + 1] += 1; });
    for (let row = 0; row < rows; row += 1) starts[row + 1] += starts[row];
    if (rows > 1 && starts[rows] > FILED_EACH_AT_MOST * points.length) continue;
    const next = starts.slice(0, rows);
    const sides = new Uint32Array(starts[rows]);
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
export function fileSides(polygon: VisibilityPolygon): SidesByRow | undefined {
  if (polygon.points.length < CORNERS_FROM) return undefined;
  const known = filed.get(polygon);
  if (known) return known;
  const made = sidesByRow(polygon.points);
  filed.set(polygon, made);
  return made;
}

/** isPointVisible, for a polygon that is asked about one point after another. */
export function isPointInSight(point: Point, polygon: VisibilityPolygon): boolean {
  const byRow = fileSides(polygon);
  if (!byRow) return isPointVisible(point, polygon);
  const { points } = polygon;
  const { rowOf, starts, sides } = byRow;
  const { x, y } = point;
  const row = rowOf(y);
  let inside = false;
  for (let at = starts[row], end = starts[row + 1]; at < end; at += 1) {
    const i = sides[at];
    const { x: xi, y: yi } = points[i];
    const { x: xj, y: yj } = points[i === 0 ? points.length - 1 : i - 1];
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}
