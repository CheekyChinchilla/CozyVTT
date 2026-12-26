/**
 * The lines of a map of hexes: each one once, cut at the map's edge, for the
 * part on screen alone, and none where they would be too many or too close to
 * be told apart.
 */
import { describe, it, expect } from 'vitest';
import { recordingContext, type Call } from '@/test/recordingCanvas';
import { HEX_GRID_TYPES, type HexLayout } from '@/utils/rules/mapGrid';
import { hexCorners, hexesOfMap, hexesWithin, type HexMap } from '../hexGrid';
import { drawGrid } from '../layers/drawGrid';
import { drawHexGrid, HEX_GRID_LIMITS } from '../layers/drawHexGrid';
import type { Viewport } from '../layers/types';

const mapOf = (type: HexLayout, cols = 6, rows = 5, cellPx = 50): HexMap => ({ type, cols, rows, cellPx });
const whole = ({ cols, rows, cellPx }: HexMap) => ({ x: 0, y: 0, w: cols * cellPx, h: rows * cellPx });

type At = readonly [number, number];
const key = (a: At, b: At): string => [a, b].map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`.replace(/-0\.00/g, '0.00')).sort().join(' ');

/** Every line in the calls, by its two ends, whichever way it was drawn. */
function linesIn(calls: Call[]): string[] {
  const found: string[] = [];
  let from: At = [NaN, NaN];
  for (const { method, args } of calls) {
    if (method !== 'moveTo' && method !== 'lineTo') continue;
    const to: At = [Number(args[0]), Number(args[1])];
    if (method === 'lineTo') found.push(key(from, to));
    from = to;
  }
  return found;
}

function drawn(map: HexMap, view = whole(map), scale = 1): Call[] {
  const { ctx, calls } = recordingContext(document.createElement('canvas'));
  drawHexGrid(ctx, map, view, scale);
  return calls;
}

/** Every side of some hexes, each once. */
const sidesOf = (map: HexMap, hexes: ReturnType<typeof hexesOfMap>): Set<string> => new Set(hexes.flatMap((hex) => {
  const corners = hexCorners(map, hex).map(({ x, y }): At => [x, y]);
  return corners.map((corner, i) => key(corner, corners[(i + 1) % 6]));
}));

describe.each(HEX_GRID_TYPES)('the lines of a map of %s', (type) => {
  it('are every side of every hex on the map, each drawn once', () => {
    const map = mapOf(type);
    const lines = linesIn(drawn(map));
    expect(new Set(lines).size).toBe(lines.length);
    for (const side of sidesOf(map, hexesOfMap(map))) expect(lines).toContain(side);
  });

  it("are one stroke, cut at the map's edge, and leave the canvas as it was", () => {
    const map = mapOf(type);
    const methods = drawn(map).filter(({ method }) => method !== 'moveTo' && method !== 'lineTo');
    expect(methods).toEqual([
      { method: 'save', args: [] },
      { method: 'beginPath', args: [] },
      { method: 'rect', args: [0, 0, 300, 250] },
      { method: 'clip', args: [] },
      { method: 'beginPath', args: [] },
      { method: 'stroke', args: [] },
      { method: 'restore', args: [] },
    ]);
  });

  it('are those of the part on screen alone', () => {
    const map = mapOf(type, 200, 200);
    const view = { x: 4010, y: 2990, w: 400, h: 300 };
    const lines = linesIn(drawn(map, view));
    for (const side of sidesOf(map, hexesWithin(map, view))) expect(lines).toContain(side);
    // 12 cells and a margin by 10: a few hundred lines of the 138,000 on the map.
    expect(lines.length).toBeLessThan(3 * 14 * 12);
  });

  it('are none for a view that shows none of the map', () => {
    const map = mapOf(type);
    expect(drawn(map, { x: 400, y: 0, w: 300, h: 300 })).toEqual([]);
    expect(drawn(map, { x: -900, y: -900, w: 300, h: 300 })).toEqual([]);
  });

  it('are none where the hexes are smaller on screen than the least that can be told apart', () => {
    const map = mapOf(type, 40, 40);
    expect(linesIn(drawn(map, whole(map), HEX_GRID_LIMITS.leastAcrossPx / 50)).length).toBeGreaterThan(0);
    expect(drawn(map, whole(map), (HEX_GRID_LIMITS.leastAcrossPx - 0.01) / 50)).toEqual([]);
  });

  it('are none where more hexes are in view than are drawn at once', () => {
    const { mostInView } = HEX_GRID_LIMITS;
    // Two hexes to each cell by 1.732 cells.
    const side = Math.sqrt((mostInView * Math.sqrt(3)) / 2);
    const map = mapOf(type, 500, 500);
    const view = (cells: number) => ({ x: 0, y: 0, w: cells * 50, h: cells * 50 });
    expect(linesIn(drawn(map, view(side - 1))).length).toBeGreaterThan(2.9 * mostInView);
    expect(drawn(map, view(side + 1))).toEqual([]);
    expect(drawn(map)).toEqual([]);
  });
});

describe('drawGrid', () => {
  const viewport = (gridType: Viewport['gridType'], zoom = 1): Viewport => ({ zoom, panOffset: { x: 0, y: 0 }, gridSize: 50, mapWidth: 6, mapHeight: 5, gridType });

  it.each(HEX_GRID_TYPES)('draws them for the part of the map on screen, in the colours and the width of any grid (%s)', (gridType) => {
    const { ctx, calls } = recordingContext(document.createElement('canvas'));
    const view = { x: 60, y: 60, w: 50, h: 50 };
    drawGrid(ctx, { gridColor: 'white', view }, viewport(gridType, 2));
    expect(calls).toEqual(drawn(mapOf(gridType), view, 2));
    expect(ctx.strokeStyle).toBe('rgba(255, 255, 255, 0.6)');
    expect(ctx.lineWidth).toBe(1);
  });

  it('draws the whole map where the size of the screen is not known yet', () => {
    const { ctx, calls } = recordingContext(document.createElement('canvas'));
    drawGrid(ctx, { gridColor: 'black', view: null }, viewport('hex-rows'));
    expect(calls).toEqual(drawn(mapOf('hex-rows')));
  });
});
