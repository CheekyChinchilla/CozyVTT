// This file holds material under the ORC License, beside CozyVTT's own code under the AGPL-3.0.
// See GAME_CONTENT_NOTICES.md for the notice and credits.

// ============================================
// Pure geometry helpers for the map canvas
// Extracted from MapCanvas.tsx so the math is
// unit-testable and reusable by the upcoming draw-layer modules.
// ============================================

import { isHex, standsAnywhere, type PxRect } from '@/components/campaign/map/coords';
import { hexSteps } from '@/components/campaign/map/hexGrid';
import { drawPictureOver } from '@/components/campaign/map/picturePlacement';
import { distanceText, straightDistance, toHundredths, type ScaledMap } from '@/utils/distance';
import { mapScale, type MapScale } from '@/utils/rules/mapGrid';
import type { CampaignMap } from '@/types';

export interface Point {
  x: number;
  y: number;
}

/**
 * The distance between two squares, `dx` across and `dy` up, where a square
 * is `perCell` of the map's unit.
 * flat: Chebyshev — every diagonal costs the same as a straight move (5E)
 * alternating: every second diagonal costs two squares instead of one (Fantasy d20:
 * 5 ft, then 10 ft, on 5 ft squares)
 */
export function calcGridDistance(
  dx: number,
  dy: number,
  perCell: number,
  diagonalRule: 'flat' | 'alternating'
): number {
  if (diagonalRule === 'alternating') {
    const diag = Math.min(dx, dy);
    const straight = Math.max(dx, dy) - diag;
    const diagCost = (diag + Math.floor(diag / 2)) * perCell;
    return diagCost + straight * perCell;
  }
  return Math.max(dx, dy) * perCell;
}

/** The fields of a stored map a distance on it is measured by. */
export type MeasuredMap = ScaledMap & Pick<CampaignMap, 'gridType' | 'diagonalRule'>;

/** A distance on a map, as it is shown: the squares crossed, or null where there are none to count, the hexes on a map of them, and what it comes to in the map's unit. */
export interface GridMeasure {
  squares: number | null;
  hexes?: number;
  distance: number;
  unit: MapScale['unit'];
}

/**
 * The distance from `from` to `to` on a map. With no grid it is the straight
 * line between the two points. On hexes it is the hexes a move between them
 * comes to (hexSteps) by the map's scale: every neighbour is one step, so the
 * diagonal rule is not asked. On a map of squares it is the larger of the two
 * steps in squares, a diagonal counting one, and the distance by the map's
 * scale and diagonal rule. The ruler measures with it, and so does the readout
 * of how far a held token has come (map/tokenHold.ts), so the two never disagree.
 */
export function gridMeasure(from: Point, to: Point, map: MeasuredMap): GridMeasure {
  const { perCell, unit } = mapScale(map);
  const dx = Math.abs(to.x - from.x);
  const dy = Math.abs(to.y - from.y);
  if (standsAnywhere(map.gridType)) return { squares: null, distance: straightDistance(Math.hypot(dx, dy) * perCell, unit), unit };
  if (isHex(map.gridType)) {
    const hexes = hexSteps(map.gridType, from, to);
    return { squares: null, hexes, distance: toHundredths(hexes * perCell), unit };
  }
  return { squares: Math.max(dx, dy), distance: toHundredths(calcGridDistance(dx, dy, perCell, map.diagonalRule)), unit };
}

/**
 * A distance as the ruler and the held token's readout write it,
 * "15 ft  (3 sq)", "15 ft  (3 hexes)", or "17 ft" on a map with no grid. The two
 * spaces part the numbers on the ruler's canvas label; a page shows them as one.
 */
export function gridDistanceLabel({ squares, hexes, distance, unit }: GridMeasure): string {
  const text = distanceText(distance, unit);
  if (hexes !== undefined) return `${text}  (${hexes} ${hexes === 1 ? 'hex' : 'hexes'})`;
  return squares === null ? text : `${text}  (${squares} sq)`;
}

/**
 * Ramer–Douglas–Peucker polyline simplification.
 * Returns the subset of points needed to approximate the input polyline
 * within `epsilon` perpendicular distance.
 */
export function douglasPeucker(points: Point[], epsilon: number): Point[] {
  if (points.length <= 2) return points;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  let maxDist = 0;
  let maxIdx = 0;
  const dx = last.x - first.x;
  const dy = last.y - first.y;
  const lenSq = dx * dx + dy * dy;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i]!;
    let d: number;
    if (lenSq === 0) {
      d = Math.hypot(p.x - first.x, p.y - first.y);
    } else {
      const t = Math.max(0, Math.min(1, ((p.x - first.x) * dx + (p.y - first.y) * dy) / lenSq));
      d = Math.hypot(p.x - (first.x + t * dx), p.y - (first.y + t * dy));
    }
    if (d > maxDist) { maxDist = d; maxIdx = i; }
  }
  if (maxDist <= epsilon) return [first, last];
  const left = douglasPeucker(points.slice(0, maxIdx + 1), epsilon);
  const right = douglasPeucker(points.slice(maxIdx), epsilon);
  return [...left.slice(0, -1), ...right];
}

/** Inclusive pixel bounds within which `gray` samples (±1px) are valid. */
interface EdgeSnapRegion {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * Moves a point to the nearest strong edge within `r` pixels, by a
 * Sobel-style gradient of the brightness `gray` gives. It moves only for a
 * gradient that scores above 30; the score slightly favours an edge closer
 * to where the point was.
 */
function snapPointToEdge(point: Point, gray: (x: number, y: number) => number, region: EdgeSnapRegion, r: number): Point {
  const cx = Math.round(point.x);
  const cy = Math.round(point.y);
  const x0 = Math.max(region.minX, cx - r);
  const y0 = Math.max(region.minY, cy - r);
  const x1 = Math.min(region.maxX, cx + r);
  const y1 = Math.min(region.maxY, cy + r);
  if (x1 <= x0 || y1 <= y0) return point;

  let bestGrad = 0;
  let best = { x: cx, y: cy };
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      const dist = Math.hypot(px - cx, py - cy);
      if (dist > r) continue;
      const gx = gray(px + 1, py) - gray(px - 1, py);
      const gy = gray(px, py + 1) - gray(px, py - 1);
      const mag = Math.sqrt(gx * gx + gy * gy);
      const score = mag * (1 - dist / (r + 1) * 0.3);
      if (score > bestGrad) {
        bestGrad = score;
        best = { x: px, y: py };
      }
    }
  }
  return bestGrad > 30 ? best : point;
}

/**
 * Moves points of the map onto the lines of its picture, as the map shows
 * it: `area` is the rectangle of the map the picture covers (pictureArea).
 * Around each point the picture is drawn at the map's own size into one
 * small canvas, and searched there. The edge of the picture itself is no line
 * of it.
 */
export function edgeSnapPoints(
  points: Point[],
  picture: { image: HTMLImageElement; area: PxRect },
  map: { w: number; h: number },
  searchRadius: number
): Point[] {
  if (points.length < 2) return points;
  const { image, area } = picture;
  // The part of the map the picture is on, inside which a point may be moved.
  const left = Math.ceil(Math.max(0, area.x));
  const top = Math.ceil(Math.max(0, area.y));
  const right = Math.floor(Math.min(map.w, area.x + area.w));
  const bottom = Math.floor(Math.min(map.h, area.y + area.h));

  const r = Math.ceil(searchRadius);
  // One pixel more each way, which the last pixel searched is compared with.
  const side = 2 * r + 3;
  const canvas = document.createElement('canvas');
  canvas.width = side;
  canvas.height = side;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return points;

  return points.map((point) => {
    const x0 = Math.round(point.x) - r - 1;
    const y0 = Math.round(point.y) - r - 1;
    const region = {
      minX: Math.max(left, x0) + 1,
      minY: Math.max(top, y0) + 1,
      maxX: Math.min(right, x0 + side) - 2,
      maxY: Math.min(bottom, y0 + side) - 2,
    };
    if (region.maxX <= region.minX || region.maxY <= region.minY) return point;
    ctx.setTransform(1, 0, 0, 1, -x0, -y0);
    ctx.clearRect(x0, y0, side, side);
    drawPictureOver(ctx, image, area, { x: x0, y: y0, w: side, h: side });
    const { data } = ctx.getImageData(0, 0, side, side);
    const gray = (x: number, y: number) => {
      const i = ((y - y0) * side + (x - x0)) * 4;
      return data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
    };
    return snapPointToEdge(point, gray, region, r);
  });
}

/**
 * What each of the first `count` diagonal steps costs under a rule
 * (calcGridDistance), in the map's unit, as Create Map and Edit Map list them beside the
 * alternating rule: 5/10/5/10 on 5 ft squares, 10/20/10/20 on 10 ft ones.
 */
export function diagonalStepCosts(
  perCell: number,
  diagonalRule: 'flat' | 'alternating',
  count = 4
): number[] {
  return Array.from({ length: count }, (_, i) =>
    toHundredths(calcGridDistance(i + 1, i + 1, perCell, diagonalRule) - calcGridDistance(i, i, perCell, diagonalRule)));
}
