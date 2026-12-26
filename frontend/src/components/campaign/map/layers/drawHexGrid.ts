// ============================================
// The lines of a map of hexes, for the map's own canvas (drawGrid.ts) and
// for the preview in the map forms, which draw them alike.
// Pure: no React, no component closures.
// ============================================

import { gridExtentPx, gridSquaresToPx, type PxRect } from '../coords';
import { hexCentre, hexCorners, hexesWithin, hexRepeatPx, type HexMap } from '../hexGrid';

/**
 * Past either of these no lines are drawn: more hexes in view than
 * `mostInView`, which take too long at each step of a pan, or hexes under
 * `leastAcrossPx` across on screen, in CSS pixels, whose lines, two pixels
 * wide, would run together.
 */
export const HEX_GRID_LIMITS = { mostInView: 30_000, leastAcrossPx: 4 };

/** About how many hexes an area holds: two to each repeat of the pattern. */
function hexesIn(map: HexMap, { w, h }: PxRect): number {
  const repeat = hexRepeatPx(map);
  return (2 * w * h) / (repeat.w * repeat.h);
}

/**
 * Draws the sides of the hexes in `view`, a part of the pattern in map
 * pixels, in the canvas's own stroke colour and width, and nothing past the
 * map's edge. `scale` is how many CSS pixels a map pixel is on screen.
 */
export function drawHexGrid(ctx: CanvasRenderingContext2D, map: HexMap, view: PxRect, scale: number): void {
  const { w: mapW, h: mapH } = gridExtentPx(map);
  const x = Math.max(view.x, 0);
  const y = Math.max(view.y, 0);
  const seen = { x, y, w: Math.min(view.x + view.w, mapW) - x, h: Math.min(view.y + view.h, mapH) - y };
  if (!(seen.w > 0 && seen.h > 0)) return;
  if (gridSquaresToPx(scale, map.cellPx) < HEX_GRID_LIMITS.leastAcrossPx || hexesIn(map, seen) > HEX_GRID_LIMITS.mostInView) return;

  // Three sides in a row of every hex are each side of the pattern once: the
  // other three are a neighbour's. A cell's margin holds the neighbours whose
  // sides are at the edge of the view.
  const first = { col: 0, row: 0 };
  const middle = hexCentre(map, first);
  const corners = hexCorners(map, first).slice(0, 4).map((corner) => ({ x: corner.x - middle.x, y: corner.y - middle.y }));
  const margin = gridSquaresToPx(1, map.cellPx);
  const drawn = hexesWithin(map, { x: seen.x - margin, y: seen.y - margin, w: seen.w + 2 * margin, h: seen.h + 2 * margin });

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, mapW, mapH);
  ctx.clip();
  ctx.beginPath();
  for (const hex of drawn) {
    const at = hexCentre(map, hex);
    corners.forEach((corner, i) => {
      if (i === 0) ctx.moveTo(at.x + corner.x, at.y + corner.y);
      else ctx.lineTo(at.x + corner.x, at.y + corner.y);
    });
  }
  ctx.stroke();
  ctx.restore();
}
