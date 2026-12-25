/**
 * The wall brush with Snap to grid off, which moves a stroke's corners onto
 * the lines of the map's picture: the picture as the map shows it.
 *
 * It read the picture's own pixels as if they were the map's, so on any map
 * that is not exactly the picture's size in pixels it looked somewhere else.
 *
 * jsdom draws nothing, so the canvas here works its pixels out: which point
 * of the picture each one shows, and how bright the picture is there.
 */

import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { edgeSnapPoints, type Point } from '../geometry';

/** A picture's size, and how bright it is at a point in its own pixels. */
interface Picture { width: number; height: number; bright: (x: number, y: number) => number }

let picture: Picture;
/** The canvases made, by size. */
let canvases: string[];

function pixelContext(canvas: HTMLCanvasElement) {
  let shift = [0, 0];
  let drawn: { from: number[]; to: number[] } | null = null;
  return {
    setTransform: (_a: number, _b: number, _c: number, _d: number, x: number, y: number) => { shift = [x, y]; },
    clearRect: () => { drawn = null; },
    drawImage: (_image: unknown, ...at: number[]) => {
      drawn = at.length === 4 ? { from: [0, 0, picture.width, picture.height], to: at } : { from: at.slice(0, 4), to: at.slice(4) };
    },
    getImageData: (x0: number, y0: number, w: number, h: number) => {
      canvases.push(`${canvas.width}x${canvas.height}`);
      const data = new Uint8ClampedArray(w * h * 4);
      if (!drawn) return { data };
      const { from, to } = drawn;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const along = (x0 + x + 0.5 - shift[0] - to[0]) / to[2];
          const down = (y0 + y + 0.5 - shift[1] - to[1]) / to[3];
          if (along < 0 || along >= 1 || down < 0 || down >= 1) continue;
          const i = (y * w + x) * 4;
          data.fill(picture.bright(from[0] + along * from[2], from[1] + down * from[3]), i, i + 3);
          data[i + 3] = 255;
        }
      }
      return { data };
    },
  };
}

beforeEach(() => {
  canvases = [];
  const contexts = new Map<HTMLCanvasElement, ReturnType<typeof pixelContext>>();
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    writable: true,
    value(this: HTMLCanvasElement) {
      const ctx = contexts.get(this) ?? pixelContext(this);
      contexts.set(this, ctx);
      return ctx;
    },
  });
});
afterEach(() => {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: () => null, configurable: true, writable: true });
});

function snap(points: Point[], area: { x: number; y: number; w: number; h: number }, map: { w: number; h: number }, radius: number): Point[] {
  const image = document.createElement('img');
  Object.defineProperties(image, { naturalWidth: { value: picture.width }, naturalHeight: { value: picture.height } });
  return edgeSnapPoints(points, { image, area }, map, radius);
}

/** Dark up to `x` of the picture's own pixels, and bright past it. */
const edgeAt = (width: number, height: number, x: number): Picture => ({ width, height, bright: (at) => (at < x ? 20 : 230) });
const expectAcross = (points: Point[], x: number) => {
  for (const point of points) expect(Math.abs(point.x - x)).toBeLessThanOrEqual(1);
};

const map = { w: 1400, h: 700 };

describe('the wall brush on the lines of the picture', () => {
  it('finds a line on a picture of the map\'s own size', () => {
    picture = edgeAt(1400, 700, 350);
    const snapped = snap([{ x: 340, y: 100 }, { x: 358, y: 600 }], { x: 0, y: 0, ...map }, map, 20);
    expectAcross(snapped, 350);
    // The line runs down the picture, so each end stays as far down as it was drawn.
    expect(snapped.map(({ y }) => y)).toEqual([100, 600]);
  });

  it('leaves a press that made no stroke, and a stroke on one even colour', () => {
    picture = edgeAt(1400, 700, 350);
    expect(snap([{ x: 340, y: 100 }], { x: 0, y: 0, ...map }, map, 20)).toEqual([{ x: 340, y: 100 }]);
    picture = { width: 1400, height: 700, bright: () => 128 };
    const stroke = [{ x: 340, y: 100 }, { x: 358, y: 600 }];
    expect(snap(stroke, { x: 0, y: 0, ...map }, map, 20)).toEqual(stroke);
  });

  it.each([[2800, 1400, 700], [700, 350, 175], [1408, 704, 352]])('finds it where the map shows it, on a picture %i by %i', (width, height, line) => {
    picture = edgeAt(width, height, line);
    expectAcross(snap([{ x: 340, y: 100 }, { x: 358, y: 600 }], { x: 0, y: 0, ...map }, map, 20), 350);
  });

  it('finds it on a picture lined up with the grid', () => {
    // 1,000 by 500 pixels drawn at 1.5 times their size, 45 in from the left.
    picture = edgeAt(1000, 500, 300);
    expectAcross(snap([{ x: 500, y: 100 }, { x: 488, y: 600 }], { x: 45, y: 0, w: 1500, h: 750 }, map, 20), 495);
  });

  it('leaves the stroke where it was drawn with no line near it, and off the picture', () => {
    picture = edgeAt(1000, 500, 300);
    const area = { x: 45, y: 0, w: 750, h: 375 };
    const strokes = [{ x: 600, y: 100 }, { x: 700, y: 200 }, { x: 1200, y: 600 }, { x: -400, y: 90 }];
    expect(snap(strokes, area, map, 20)).toEqual(strokes);
  });

  it('takes no edge of the picture itself for a line of it', () => {
    picture = { width: 1000, height: 500, bright: () => 230 };
    const strokes = [{ x: 50, y: 5 }, { x: 790, y: 370 }];
    expect(snap(strokes, { x: 45, y: 0, w: 750, h: 375 }, map, 20)).toEqual(strokes);
  });

  it('looks at one small canvas, however long the stroke', () => {
    picture = edgeAt(2800, 1400, 700);
    snap([{ x: 0, y: 0 }, { x: 700, y: 300 }, { x: 1400, y: 700 }], { x: 0, y: 0, ...map }, map, 20);
    expect(canvases).toEqual(['43x43', '43x43', '43x43']);
  });
});
