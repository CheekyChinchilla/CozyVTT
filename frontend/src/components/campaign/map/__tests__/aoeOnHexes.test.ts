/**
 * A spell area on a map of hexes: a shape is centred on the middle of the hex
 * it is placed in, a cone and a line leave that hex by its own outline,
 * whichever way they are aimed, and none is fitted to squares. A map of
 * squares is beside it for the shape that is fitted to them.
 */

import { describe, it, expect } from 'vitest';
import { HEX_GRID_TYPES, type GridType } from '@/utils/rules/mapGrid';
import { recordingContext, type Call } from '@/test/recordingCanvas';
import { exitPoint, squareExitPoint } from '../aoeGeometry';
import { hexAt, hexCentre, hexCorners, hexExitPoint } from '../hexGrid';
import { drawAoEOverlay, type AoEConfig, type AoEOverlayState } from '../layers/drawOverlays';
import type { Viewport } from '../layers/types';

type Pt = { x: number; y: number };
const CELL = 50;
const viewOf = (gridType: GridType): Viewport => ({ zoom: 1, panOffset: { x: 0, y: 0 }, gridSize: CELL, mapWidth: 20, mapHeight: 15, gridType });
/** Where the map is clicked, away from the middle of its hex and of its square. */
const CLICKED: Pt = { x: 130, y: 260 };
const apart = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const radians = (degrees: number) => (degrees * Math.PI) / 180;

function draw(gridType: GridType, config: AoEConfig, extra: Partial<AoEOverlayState> = {}): Call[] {
  const { ctx, calls } = recordingContext(document.createElement('canvas'));
  drawAoEOverlay(ctx, {
    config, anchor: { point: CLICKED, exact: false }, hoverMapPx: null, aimMapPx: null, hoverExact: false,
    scale: { perCell: 5, unit: 'ft' }, coneRule: 'width-equals-distance', ...extra,
  }, viewOf(gridType));
  return calls;
}
const pointOf = (calls: Call[], method: string): Pt => {
  const [x, y] = calls.find((c) => c.method === method)?.args.map(Number) ?? [NaN, NaN];
  return { x, y };
};

describe.each(HEX_GRID_TYPES)('on %s', (type) => {
  const grid = { type, cellPx: CELL };
  const own = hexAt(grid, CLICKED);
  const middle = hexCentre(grid, own);
  const corners = hexCorners(grid, own);
  /** Whether a point is on a side of the hex: the way to one end and to the other come to its length. */
  const isOnOutline = (at: Pt) =>
    corners.some((c, i) => Math.abs(apart(c, at) + apart(at, corners[(i + 1) % 6]) - apart(c, corners[(i + 1) % 6])) < 1e-6);
  /** The point to aim at, a long way off. */
  const aimAt = (degrees: number): Pt => ({ x: middle.x + 400 * Math.cos(radians(degrees)), y: middle.y + 400 * Math.sin(radians(degrees)) });

  it('a circle is centred on the middle of the hex', () => {
    expect(apart(pointOf(draw(type, { shape: 'sphere', size: 20 }), 'arc'), middle)).toBeLessThan(1e-9);
  });

  it.each([5, 10, 12.5, 15])('a cube of %d ft is upright, its true size, and centred on it too', (size) => {
    const [x, y, w, h] = draw(type, { shape: 'cube', size }).find((c) => c.method === 'rect')?.args.map(Number) ?? [];
    expect([w, h]).toEqual([size * 10, size * 10]);
    expect(apart({ x: x + w / 2, y: y + h / 2 }, middle)).toBeLessThan(1e-9);
  });

  it('a cone starts on the outline at every angle, on the side it is aimed at, with no jump from one to the next', () => {
    const startAt = (degrees: number) => pointOf(draw(type, { shape: 'cone', size: 20 }, { aimMapPx: aimAt(degrees) }), 'moveTo');
    const wrong: number[] = [];
    let before = startAt(-1);
    for (let degrees = 0; degrees < 360; degrees++) {
      const at = startAt(degrees);
      const aimed = Math.cos(radians(degrees)) * (at.x - middle.x) + Math.sin(radians(degrees)) * (at.y - middle.y);
      if (!isOnOutline(at) || Math.abs(aimed - apart(at, middle)) > 1e-6 || apart(at, before) > 0.012 * CELL) wrong.push(degrees);
      before = at;
    }
    expect(wrong).toEqual([]);
  });

  it('a line starts where a cone does', () => {
    for (const degrees of [0, 17, 90, 200, 301]) {
      const corner = draw(type, { shape: 'line', size: 30, width: 10 }, { aimMapPx: aimAt(degrees) })
        .filter((c) => c.method === 'moveTo' || c.method === 'lineTo').map((c) => c.args.map(Number));
      const start = { x: (corner[0][0] + corner[3][0]) / 2, y: (corner[0][1] + corner[3][1]) / 2 };
      expect(apart(start, hexExitPoint(grid, middle, radians(degrees)))).toBeLessThan(1e-6);
    }
  });

  it('placed freely, each is at the exact point', () => {
    const free = { anchor: { point: CLICKED, exact: true }, aimMapPx: { x: 130, y: 500 } };
    expect(pointOf(draw(type, { shape: 'cone', size: 20 }, free), 'moveTo')).toEqual(CLICKED);
    expect(draw(type, { shape: 'cube', size: 10 }, free).find((c) => c.method === 'rect')?.args).toEqual([80, 210, 100, 100]);
  });
});

describe('on squares', () => {
  it('a cube still covers whole squares: an even one is centred on a corner, an odd one on a square', () => {
    expect(draw('square', { shape: 'cube', size: 10 }).find((c) => c.method === 'rect')?.args).toEqual([100, 250, 100, 100]);
    expect(draw('square', { shape: 'cube', size: 15 }).find((c) => c.method === 'rect')?.args).toEqual([50, 200, 150, 150]);
  });

  it('a cone still leaves by the edge of its square', () => {
    for (const degrees of [0, 30, 45, 135, 260]) {
      const aimMapPx = { x: 125 + 400 * Math.cos(radians(degrees)), y: 275 + 400 * Math.sin(radians(degrees)) };
      const at = pointOf(draw('square', { shape: 'cone', size: 20 }, { aimMapPx }), 'moveTo');
      expect(apart(at, squareExitPoint({ x: 125, y: 275 }, CELL, radians(degrees)))).toBeLessThan(1e-6);
    }
  });
});

describe('where an aim leaves the cell it starts in', () => {
  const at = { x: 125, y: 75 };

  it('is by the outline of the kind of cell the map has', () => {
    for (const angle of [0, 1, 2.5, -1.2]) {
      expect(exitPoint({ type: 'square', cellPx: CELL }, at, angle)).toEqual(squareExitPoint(at, CELL, angle));
      for (const type of HEX_GRID_TYPES) expect(exitPoint({ type, cellPx: CELL }, at, angle)).toEqual(hexExitPoint({ type, cellPx: CELL }, at, angle));
    }
  });
});
