// ============================================
// The lines of a map of hexes, for the map's own canvas (drawGrid.ts) and
// for the preview in the map forms, which draw them alike.
// Pure: no React, no component closures.
// ============================================

import { gridExtentPx, gridSquaresToPx, type PxRect } from '../coords';
import { hexCentre, hexCorners, hexesWithin, hexRepeatPx, type HexGrid, type HexMap } from '../hexGrid';
import { MAX_BACKING_PIXELS } from '../layerCanvas';
import type { Point } from '../mapGeometry';

/**
 * Past either of the first two no lines are drawn: more hexes in view than
 * `mostInView`, which take too long at each step of a zoom, or hexes under
 * `leastAcrossPx` across on screen, in CSS pixels, whose lines, two pixels
 * wide, would run together. With more in view than `mostEachFrame` the lines
 * are kept and copied, where the caller has somewhere to keep them. Those in
 * view are counted for as much of the map as fits in it, wherever the map is
 * moved to, so lines come and go with the zoom alone, and what is kept, which
 * is little larger, is never of many more than `mostInView`.
 */
export const HEX_GRID_LIMITS = { mostInView: 30_000, leastAcrossPx: 4, mostEachFrame: 5_000 };

/**
 * How many repeats of the pattern the kept lines are longer and wider than
 * what they cover: the choice there is of where to copy them, one of which
 * lies nearest to whole pixels.
 */
const SPARE_REPEATS = 4;

/**
 * What the lines were last drawn for, and the canvas they are kept on (a
 * React ref works). `start` is where in them the pattern starts, in canvas
 * pixels; null while they have been drawn once for it and are not kept yet,
 * when the canvas is the one of a zoom before.
 */
export interface HexLinesCache {
  current: { key: readonly unknown[]; canvas: HTMLCanvasElement | null; start: Point | null } | null;
}

/** Somewhere to keep the lines, and how the canvas they are for shows the map: canvas pixels to a CSS pixel, and the pan in CSS pixels. */
export interface KeptHexLines { cache: HexLinesCache; dpr: number; pan: Point }

/** Lets the kept lines go, where none are to be kept or the map is left: their canvas may be as large as the screen's own, and a browser can hold its pixels until it is emptied. */
export function dropHexLines(cache: HexLinesCache): void {
  if (cache.current?.canvas) Object.assign(cache.current.canvas, { width: 0, height: 0 });
  cache.current = null;
}

/** About how many hexes an area holds: two to each repeat of the pattern. */
function hexesIn(map: HexMap, { w, h }: PxRect): number {
  const repeat = hexRepeatPx(map);
  return (2 * w * h) / (repeat.w * repeat.h);
}

/** Strokes every side of the hexes with any of them in `area`, once each and as one path. */
function strokeSides(ctx: CanvasRenderingContext2D, grid: HexGrid, area: PxRect): void {
  // Three sides in a row of every hex are each side of the pattern once: the
  // other three are a neighbour's. A cell's margin holds the neighbours whose
  // sides are at the edge of the area.
  const first = { col: 0, row: 0 };
  const middle = hexCentre(grid, first);
  const corners = hexCorners(grid, first).slice(0, 4).map((corner) => ({ x: corner.x - middle.x, y: corner.y - middle.y }));
  const margin = gridSquaresToPx(1, grid.cellPx);
  const drawn = hexesWithin(grid, { x: area.x - margin, y: area.y - margin, w: area.w + 2 * margin, h: area.h + 2 * margin });

  ctx.beginPath();
  for (const hex of drawn) {
    const at = hexCentre(grid, hex);
    corners.forEach((corner, i) => {
      if (i === 0) ctx.moveTo(at.x + corner.x, at.y + corner.y);
      else ctx.lineTo(at.x + corner.x, at.y + corner.y);
    });
  }
  ctx.stroke();
}

/**
 * The place nearest to a whole pixel among those a whole number of repeats
 * from `from`, between `least` and `most`, rounded to it. The pattern is the
 * same at each, so lines copied there lie at most half a pixel off.
 */
function wholeRepeatsFrom(from: number, repeat: number, least: number, most: number): number {
  let nearest = from;
  let off = Infinity;
  for (let at = from + Math.ceil((least - from) / repeat) * repeat; at <= most; at += repeat) {
    const miss = Math.abs(at - Math.round(at));
    if (miss >= off) continue;
    nearest = at;
    off = miss;
  }
  return Math.round(nearest);
}

/**
 * Copies the lines on from a canvas that holds them, for the part of the map
 * on `ctx`. They are stroked only for another zoom, layout, colour or size of
 * the screen: a pan copies the same ones from elsewhere, so it costs the same
 * however many hexes there are. Where a canvas for all of that part would be
 * larger than a browser may draw (MAX_BACKING_PIXELS), as beside a map's own
 * canvas near that size, it holds half the height or less, and is copied once
 * for each piece from the top down. False, with nothing drawn, for the first
 * frame of a zoom: a wheel or a pinch has another at every step, and sizing a
 * canvas as large as the screen for each would be work for nothing. False too
 * where no canvas can be made for them.
 */
function copyKeptLines(ctx: CanvasRenderingContext2D, map: HexMap, scale: number, { cache, dpr, pan }: KeptHexLines): boolean {
  // From here on in canvas pixels. `origin` is where the map's top left is.
  const perMapPx = scale * dpr;
  const origin = { x: pan.x * dpr, y: pan.y * dpr };
  const extent = gridExtentPx(map);
  const mapPx = { w: extent.w * perMapPx, h: extent.h * perMapPx };
  const repeat = hexRepeatPx(map);
  const step = { w: repeat.w * perMapPx, h: repeat.h * perMapPx };
  const w = Math.ceil(Math.min(ctx.canvas.width, mapPx.w) + SPARE_REPEATS * step.w);
  const seenHigh = Math.min(ctx.canvas.height, mapPx.h);
  const spareHigh = SPARE_REPEATS * step.h;
  const mostHigh = Math.floor(MAX_BACKING_PIXELS / w) - spareHigh;
  if (!(mostHigh > 0)) {
    dropHexLines(cache);
    return false;
  }
  const pieceHigh = Math.ceil(seenHigh / Math.ceil(seenHigh / mostHigh));
  const h = Math.floor(pieceHigh + spareHigh);

  const key = [map.type, map.cellPx, perMapPx, ctx.strokeStyle, ctx.lineWidth, w, h];
  const held = cache.current;
  if (!held || held.key.some((part, i) => part !== key[i])) {
    cache.current = { key, canvas: held?.canvas ?? null, start: null };
    return false;
  }
  const canvas = held.canvas ?? ctx.canvas.ownerDocument.createElement('canvas');
  let { start } = held;
  if (!start) {
    const off = canvas.getContext('2d');
    if (!off) return false;
    // A canvas's size set, even to what it was, clears it and its state.
    canvas.width = w;
    canvas.height = h;
    start = { x: origin.x - Math.floor(origin.x), y: origin.y - Math.floor(origin.y) };
    off.setTransform(perMapPx, 0, 0, perMapPx, start.x, start.y);
    off.strokeStyle = ctx.strokeStyle;
    off.lineWidth = ctx.lineWidth;
    strokeSides(off, map, { x: -start.x / perMapPx, y: -start.y / perMapPx, w: w / perMapPx, h: h / perMapPx });
    // A canvas whose GPU context was lost is blank once it has it back.
    if (!held.canvas) canvas.addEventListener('contextrestored', () => { if (cache.current?.canvas === canvas) dropHexLines(cache); });
    cache.current = { key, canvas, start };
  }

  // Each piece from wherever the kept lines reach both of its ends. No two
  // share a row, so no line is drawn over itself.
  const placed = (from: number, to: number, length: number, origin: number, repeats: number, started: number) =>
    wholeRepeatsFrom(origin - started, repeats, to - length, from);
  const left = Math.max(0, Math.floor(origin.x));
  const right = Math.min(ctx.canvas.width, Math.ceil(origin.x + mapPx.w));
  const bottom = Math.min(ctx.canvas.height, Math.ceil(origin.y + mapPx.h));
  const x = placed(left, right, w, origin.x, step.w, start.x);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (let top = Math.max(0, Math.floor(origin.y)); top < bottom; top += pieceHigh) {
    const end = Math.min(top + pieceHigh, bottom);
    const y = placed(top, end, h, origin.y, step.h, start.y);
    ctx.drawImage(canvas, left - x, top - y, right - left, end - top, left, top, right - left, end - top);
  }
  return true;
}

/**
 * Draws the sides of the hexes in `view`, a part of the pattern in map
 * pixels, in the canvas's own stroke colour and width, and nothing past the
 * map's edge. `scale` is how many CSS pixels a map pixel is on screen. With
 * somewhere to keep them, the lines of many hexes are kept at the second frame
 * of a zoom, and copied while the map is moved.
 */
export function drawHexGrid(ctx: CanvasRenderingContext2D, map: HexMap, view: PxRect, scale: number, kept?: KeptHexLines): void {
  const { w: mapW, h: mapH } = gridExtentPx(map);
  const x = Math.max(view.x, 0);
  const y = Math.max(view.y, 0);
  const seen = { x, y, w: Math.min(view.x + view.w, mapW) - x, h: Math.min(view.y + view.h, mapH) - y };
  if (!(seen.w > 0 && seen.h > 0)) return;
  const many = hexesIn(map, { ...seen, w: Math.min(view.w, mapW), h: Math.min(view.h, mapH) });
  const isDrawn = gridSquaresToPx(scale, map.cellPx) >= HEX_GRID_LIMITS.leastAcrossPx && many <= HEX_GRID_LIMITS.mostInView;
  if (!isDrawn) {
    if (kept) dropHexLines(kept.cache);
    return;
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, mapW, mapH);
  ctx.clip();
  const isKept = kept !== undefined && many > HEX_GRID_LIMITS.mostEachFrame;
  if (kept && !isKept) dropHexLines(kept.cache);
  if (!(isKept && copyKeptLines(ctx, map, scale, kept))) strokeSides(ctx, map, seen);
  ctx.restore();
}
