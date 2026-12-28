// ============================================
// A polygon as it is kept
//
// What a token looks out on past thousands of walls, or a light reaches, has
// up to thirty thousand corners, and a map may have two hundred lights. Each
// corner a cast of rays comes to is an object of about 80 bytes, on the heap
// the server's work has. Kept as two lists of numbers it takes 16, and those
// lie outside that heap.
// ============================================

import type { VisibilityPolygon } from './raycasting';

/** The corners of a polygon, in order: corner `i` is at `x[i]`, `y[i]`. */
export interface Outline { readonly x: Float64Array; readonly y: Float64Array }

export function outlineOf({ points }: VisibilityPolygon): Outline {
  const [x, y] = [new Float64Array(points.length), new Float64Array(points.length)];
  for (let i = 0; i < points.length; i += 1) {
    x[i] = points[i].x;
    y[i] = points[i].y;
  }
  return { x, y };
}

export const cornersOf = ({ x }: Outline): number => x.length;

/** The most bytes a corner takes: two numbers, and its sides as pointInSight.ts files them. */
export const CORNER_BYTES = 24;
