/**
 * The lines of a map of hexes: each one once, cut at the map's edge, for the
 * part on screen alone, and none where they would be too many or too close to
 * be told apart.
 */
import { afterEach, describe, it, expect } from 'vitest';
import { recordDrawing, recordingContext, type Call } from '@/test/recordingCanvas';
import { HEX_GRID_TYPES, type HexLayout } from '@/utils/rules/mapGrid';
import { hexCorners, hexesOfMap, hexesWithin, hexRepeatPx, type HexMap } from '../hexGrid';
import { applyViewport, MAX_BACKING_PIXELS } from '../layerCanvas';
import { drawGrid, type GridDrawState } from '../layers/drawGrid';
import { drawHexGrid, HEX_GRID_LIMITS, type HexLinesCache } from '../layers/drawHexGrid';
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

/** A map of 500 by 500 on a canvas of its own, drawn frame by frame as the map's page draws it. */
function largeMap(gridType: HexLayout) {
  const map = mapOf(gridType, 500, 500, 20);
  const canvas = document.createElement('canvas');
  const { ctx, calls } = recordingContext(canvas);
  const cache: HexLinesCache = { current: null };
  const size = { w: 700, h: 500 };
  const drawFrame = (zoom: number, pan: { x: number; y: number }, { dpr = 1, gridColor = 'black', now = gridType }: { dpr?: number; gridColor?: GridDrawState['gridColor']; now?: Viewport['gridType'] } = {}): Call[] => {
    canvas.width = size.w * dpr;
    canvas.height = size.h * dpr;
    calls.length = 0;
    const viewport: Viewport = { zoom, panOffset: pan, gridSize: map.cellPx, mapWidth: map.cols, mapHeight: map.rows, gridType: now };
    applyViewport(ctx, viewport, dpr);
    const view = { x: -pan.x / zoom, y: -pan.y / zoom, w: size.w / zoom, h: size.h / zoom };
    drawGrid(ctx, { gridColor, view, kept: { cache, dpr } }, viewport);
    return calls.slice();
  };
  return { map, canvas, cache, size, drawFrame };
}
const numbers = (call: Call | undefined): number[] => (call?.args ?? []).filter((arg) => typeof arg === 'number');

describe.each(HEX_GRID_TYPES)('the lines of many hexes in view, of %s', (gridType) => {
  const { recorded } = recordDrawing();
  /** The calls the kept lines were drawn with since the last look. */
  const keptCalls = (): Call[] => [...recorded.values()].flatMap((calls) => calls.splice(0));
  const strokesIn = (calls: Call[]) => calls.filter(({ method }) => method === 'stroke').length;

  it('are drawn once more after a zoom, and copied in whole pixels however far the map is moved', () => {
    const { drawFrame } = largeMap(gridType);
    drawFrame(0.35, { x: -2100, y: -700 });
    expect(linesIn(drawFrame(0.35, { x: -2100, y: -700 }))).toEqual([]);
    expect(strokesIn(keptCalls())).toBe(1);
    for (let i = 1; i <= 40; i += 1) {
      const frame = drawFrame(0.35, { x: -2100 + i * 31, y: -700 - i * 17.25 });
      const copies = frame.filter(({ method }) => method === 'drawImage');
      expect(copies).toHaveLength(1);
      expect(numbers(copies[0]).every(Number.isInteger)).toBe(true);
      expect([strokesIn(frame), linesIn(frame).length, strokesIn(keptCalls())]).toEqual([0, 0, 0]);
    }
  });

  // Each step of a wheel or a pinch is another zoom, whose lines a canvas would keep for nothing.
  it('are drawn straight on the map while it is zoomed, and kept from the second frame at one zoom', () => {
    const { cache, drawFrame } = largeMap(gridType);
    const pan = { x: -900, y: -700 };
    /** What a frame drew: strokes on the map, strokes to be kept, copies, and whether a canvas was sized for it. */
    const frame = (zoom: number) => {
      const before = cache.current?.canvas?.width;
      const calls = drawFrame(zoom, pan);
      return [strokesIn(calls), strokesIn(keptCalls()), calls.filter(({ method }) => method === 'drawImage').length, cache.current?.canvas?.width !== before];
    };
    for (const zoom of [0.35, 0.36, 0.37]) expect(frame(zoom)).toEqual([1, 0, 0, false]);
    expect(frame(0.37)).toEqual([0, 1, 1, true]);
    expect(frame(0.37)).toEqual([0, 0, 1, false]);
    for (const zoom of [0.38, 0.39, 0.4]) expect(frame(zoom)).toEqual([1, 0, 0, false]);
    expect(frame(0.4)).toEqual([0, 1, 1, true]);
    // Back at a zoom it had before, the lines kept are of another.
    expect(frame(0.37)).toEqual([1, 0, 0, false]);
  });

  /**
   * How many pieces a frame is copied in. Together they show every row of what
   * is seen of the map, once each and pixel for pixel, with the lines at most
   * half a pixel from their place. `from` is where the pattern starts on the
   * kept canvas.
   */
  function piecesOf({ map, canvas, cache }: ReturnType<typeof largeMap>, frame: Call[], zoom: number, pan: { x: number; y: number }, dpr: number, from: number[]): number {
    const cellPx = map.cellPx * zoom * dpr;
    const repeat = hexRepeatPx({ ...map, cellPx });
    const [originX, originY] = [pan.x * dpr, pan.y * dpr];
    const kept = cache.current?.canvas;
    const copies = frame.filter(({ method }) => method === 'drawImage').map(numbers);
    let row = Math.max(0, Math.floor(originY));
    for (const [sx, sy, sw, sh, x, y, w, h] of copies) {
      expect([sx, sy, sw, sh, x, y].every(Number.isInteger)).toBe(true);
      expect([w, h]).toEqual([sw, sh]);
      expect([sx >= 0, sy >= 0, sx + sw <= (kept?.width ?? 0), sy + sh <= (kept?.height ?? 0)]).toEqual([true, true, true, true]);
      expect([x <= Math.max(0, originX), x + w >= Math.min(canvas.width, originX + map.cols * cellPx)]).toEqual([true, true]);
      for (const [at, origin, step] of [[x - sx + from[0], originX, repeat.w], [y - sy + from[1], originY, repeat.h]]) {
        const apart = (at - origin) / step;
        expect(Math.abs(apart - Math.round(apart)) * step).toBeLessThanOrEqual(0.5 + 1e-6);
      }
      expect(y).toBe(row);
      row += h;
    }
    expect(row).toBeGreaterThanOrEqual(Math.min(canvas.height, originY + map.rows * cellPx));
    return copies.length;
  }
  /** Where the pattern starts on the canvas the lines were just drawn on. */
  const patternStart = (calls: Call[]) => numbers(calls.filter(({ method, args }) => method === 'setTransform' && args[0] !== 1)[0]).slice(4);
  // The middle, each edge of the map in view, and parts of a pixel.
  const PLACES = [{ x: -900, y: -700 }, { x: 60, y: 40 }, { x: -2900.5, y: -3050.25 }, { x: 12.75, y: -3100 }, { x: -1234.4, y: -987.6 }, { x: 3, y: 5 }];

  it.each([1, 2, 1.5])('lie within half a pixel of their place and cover the map to its edges, at %s pixels to one', (dpr) => {
    const large = largeMap(gridType);
    const { canvas, size, drawFrame } = large;
    drawFrame(0.35, { x: 0, y: 0 }, { dpr });
    drawFrame(0.35, { x: 0, y: 0 }, { dpr });
    const from = patternStart(keptCalls());
    for (const pan of PLACES) {
      const frame = drawFrame(0.35, pan, { dpr });
      expect(piecesOf(large, frame, 0.35, pan, dpr, from)).toBe(1);
      expect(frame.find(({ method }) => method === 'rect')?.args).toEqual([0, 0, 10_000, 10_000]);
      expect(canvas.width).toBe(size.w * dpr);
    }
  });

  it('are drawn again for another zoom, colour, pixel ratio or size of the screen, and for no other reason', () => {
    const { size, drawFrame } = largeMap(gridType);
    const pan = { x: -900, y: -700 };
    const again = (...frame: Parameters<typeof drawFrame>) => { drawFrame(...frame); drawFrame(...frame); return strokesIn(keptCalls()); };
    expect(again(0.35, pan)).toBe(1);
    expect(again(0.35, pan)).toBe(0);
    expect(again(0.36, pan)).toBe(1);
    expect(again(0.36, pan, { gridColor: 'white' })).toBe(1);
    expect(again(0.36, pan, { gridColor: 'white', dpr: 2 })).toBe(1);
    size.w = 720;
    expect(again(0.36, pan, { gridColor: 'white', dpr: 2 })).toBe(1);
    expect(again(0.36, pan, { gridColor: 'white', dpr: 2 })).toBe(0);
  });

  it('are drawn again once the browser has given the kept ones back blank', () => {
    const { cache, drawFrame } = largeMap(gridType);
    drawFrame(0.35, { x: -900, y: -700 });
    drawFrame(0.35, { x: -900, y: -700 });
    keptCalls();
    cache.current?.canvas?.dispatchEvent(new Event('contextrestored'));
    drawFrame(0.35, { x: -900, y: -700 });
    drawFrame(0.35, { x: -900, y: -700 });
    expect(strokesIn(keptCalls())).toBe(1);
  });

  describe('with a corner of the map in view', () => {
    const { mostInView, mostEachFrame } = HEX_GRID_LIMITS;
    afterEach(() => { Object.assign(HEX_GRID_LIMITS, { mostInView, mostEachFrame }); });
    // A tenth of the limits, for a view as much smaller than a screen.
    const fewer = () => Object.assign(HEX_GRID_LIMITS, { mostInView: mostInView / 10, mostEachFrame: mostEachFrame / 10 });
    /** How many hexes were stroked, on the map or to be kept, three sides each. */
    const hexesStroked = (frame: Call[]) => (linesIn(frame).length + linesIn(keptCalls()).length) / 3;

    // 700 by 500 holds 4,000 of them at ten pixels a hex, and 2,800 at twelve; the corner two thirds as many.
    it.each([0.5, 0.6])('are stroked for hardly more hexes than are drawn at once, at a zoom of %s', (zoom) => {
      fewer();
      const { size, drawFrame } = largeMap(gridType);
      const corner = { x: size.w * 0.2, y: size.h * 0.15 };
      // The kept ones reach a few repeats further than the view.
      for (let i = 0; i < 3; i += 1) expect(hexesStroked(drawFrame(zoom, { x: corner.x + i, y: corner.y }))).toBeLessThanOrEqual(1.3 * HEX_GRID_LIMITS.mostInView);
    });

    it('are there or not by the zoom, and never by how far the map is moved', () => {
      fewer();
      const { size, drawFrame } = largeMap(gridType);
      const pans = [{ x: -900, y: -700 }, { x: size.w * 0.2, y: size.h * 0.15 }, { x: size.w * 0.9, y: size.h * 0.9 }];
      const shows = (zoom: number) => pans.map((pan) => {
        const frame = drawFrame(zoom, pan);
        return strokesIn(frame) + frame.filter(({ method }) => method === 'drawImage').length > 0;
      });
      expect(shows(0.5)).toEqual([false, false, false]);
      expect(shows(0.6)).toEqual([true, true, true]);
    });
  });

  // A kept canvas a few repeats larger than the map's own would be past the most one may hold where that one is near it.
  it.each([
    ['a screen of 2560 by 1720 at two pixels to one', { w: 2516, h: 1621 }, 2, 0.9, 2],
    ['a map as large as a canvas may be', { w: 2048, h: 2048 }, 2, 1, 2],
    ['a screen of more pixels than that', { w: 7680, h: 4320 }, 1, 1.9, 3],
  ])('are copied in pieces from a canvas no larger than any other, on %s', (_screen, screen, dpr, zoom, pieces) => {
    const large = largeMap(gridType);
    const { cache, size, drawFrame } = large;
    Object.assign(size, screen);
    drawFrame(zoom, PLACES[0], { dpr });
    drawFrame(zoom, PLACES[0], { dpr });
    const stroked = keptCalls();
    expect(strokesIn(stroked)).toBe(1);
    // At the screen's own pixels, so as sharp as lines stroked on it.
    expect(stroked.find(({ method, args }) => method === 'setTransform' && args[0] !== 1)?.args.slice(0, 4)).toEqual([zoom * dpr, 0, 0, zoom * dpr]);
    const from = patternStart(stroked);
    const kept = cache.current?.canvas;
    expect((kept?.width ?? Infinity) * (kept?.height ?? Infinity)).toBeLessThanOrEqual(MAX_BACKING_PIXELS);
    for (let i = 0; i < 40; i += 1) {
      const pan = { x: PLACES[0].x - i * 31, y: PLACES[0].y - i * 17.25 };
      const frame = drawFrame(zoom, pan, { dpr });
      expect(piecesOf(large, frame, zoom, pan, dpr, from)).toBe(pieces);
      expect([strokesIn(frame), linesIn(frame).length, strokesIn(keptCalls()), cache.current?.canvas === kept]).toEqual([0, 0, 0, true]);
    }
    for (const pan of PLACES) piecesOf(large, drawFrame(zoom, pan, { dpr }), zoom, pan, dpr, from);
  });

  // No screen is this narrow: a few repeats of its height are more than a canvas may hold.
  it('are drawn straight on the map where no piece of them fits on a canvas', () => {
    const { cache, size, drawFrame } = largeMap(gridType);
    Object.assign(size, { w: 300_000, h: 40 });
    for (let i = 0; i < 2; i += 1) {
      const frame = drawFrame(0.9, PLACES[0]);
      expect([strokesIn(frame), frame.filter(({ method }) => method === 'drawImage').length, cache.current]).toEqual([1, 0, null]);
    }
  });

  it.each([
    ['with the map zoomed in on a few', 1, gridType],
    ['with it zoomed out to where they are left out', 0.15, gridType],
    ['on a map of squares', 0.35, 'square'],
    ['on a map with no grid', 0.35, 'none'],
  ] as const)('are let go of %s', (_when, zoom, now) => {
    const { cache, drawFrame } = largeMap(gridType);
    const pan = { x: -900, y: -700 };
    drawFrame(0.35, pan);
    drawFrame(0.35, pan);
    const canvas = cache.current?.canvas;
    expect(canvas?.width).toBeGreaterThan(700);
    drawFrame(zoom, pan, { now });
    expect(cache.current).toBeNull();
    // A browser may hold a canvas's pixels until it is empty, long after nothing uses it.
    expect([canvas?.width, canvas?.height]).toEqual([0, 0]);
  });

  it("are drawn straight on the map where few are in view, or where no canvas can be made to keep them", () => {
    const { cache, drawFrame } = largeMap(gridType);
    const few = drawFrame(1, { x: -900, y: -700 });
    expect([strokesIn(few), few.filter(({ method }) => method === 'drawImage').length, cache.current]).toEqual([1, 0, null]);
    HTMLCanvasElement.prototype.getContext = () => null;
    drawFrame(0.35, { x: -900, y: -700 });
    const many = drawFrame(0.35, { x: -900, y: -700 });
    expect([strokesIn(many), many.filter(({ method }) => method === 'drawImage').length]).toEqual([1, 0]);
  });
});
