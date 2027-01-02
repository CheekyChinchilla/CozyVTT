/**
 * The line of walls being drawn goes with its walls: one the server refused,
 * or someone else took away, was still drawn as a thin line until the line
 * was finished, and the next wall was drawn on from its end.
 */

import { describe, it, expect } from 'vitest';
import { lineAsItStands, type LinePoint } from '../lineInProgress';
import { drawWallDrawOverlay } from '../layers/drawOverlays';
import type { Viewport } from '../layers/types';

const start = { x: 0, y: 0 };
const to = (n: number): LinePoint => ({ x: n * 10, y: 0, wallId: `w${n}` });
const bare = ({ x, y }: LinePoint): LinePoint => ({ x, y });
const viewport: Viewport = { zoom: 1, panOffset: { x: 0, y: 0 }, gridSize: 50, mapWidth: 10, mapHeight: 10, gridType: 'square' };
const walls = (...ns: number[]) => ns.map((n) => ({ id: `w${n}` }));

describe('lineAsItStands', () => {
  it('is every point placed while its walls are all there', () => {
    expect(lineAsItStands([start, to(1), to(2)], walls(9, 1, 2))).toEqual([start, to(1), to(2)]);
  });

  it('goes back to the point before a wall that is gone from its end', () => {
    expect(lineAsItStands([start, to(1), to(2)], walls(1))).toEqual([start, to(1)]);
    expect(lineAsItStands([start, to(1), to(2)], [])).toEqual([start]);
  });

  it('has a gap where one is gone from its middle', () => {
    expect(lineAsItStands([start, to(1), to(2), to(3)], walls(1, 3))).toEqual([start, to(1), bare(to(2)), to(3)]);
  });

  it('starts at the first point a wall leaves', () => {
    expect(lineAsItStands([start, to(1), to(2)], walls(2))).toEqual([bare(to(1)), to(2)]);
  });
});

describe('drawWallDrawOverlay', () => {
  it('draws a line for each wall that is there, and none over a gap', () => {
    const path: string[] = [];
    const ctx = new Proxy({}, {
      get: (_, key) => (key === 'moveTo' || key === 'lineTo' ? (x: number) => { path.push(`${key} ${x}`); } : () => undefined),
      set: () => true,
    }) as CanvasRenderingContext2D;
    drawWallDrawOverlay(ctx, {
      wallInProgress: lineAsItStands([start, to(1), to(2), to(3)], walls(1, 3)),
      hoverMapPx: null, hoverCoords: null, wallType: 'wall', snapPoint: (at) => at, findWallAtPoint: () => null,
    }, viewport);

    expect(path).toEqual(['moveTo 0', 'lineTo 10', 'moveTo 20', 'lineTo 30']);
  });
});
