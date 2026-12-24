/**
 * What the grid detector answers for made pictures: dark lines on a light
 * ground, one at the start of each square. jsdom draws nothing, so the
 * picture's pixels are worked out here at whatever size the detector asks
 * for, each the average of the ground it covers.
 */

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { detectMapGrid } from '../detectMapGrid';

interface Picture { width: number; height: number; cell: number | null; fails?: boolean }

let picture: Picture;

/** How much of the picture from `from` to `to`, in its own pixels, lies on a line 2 pixels wide. */
function lineShare(from: number, to: number, cell: number): number {
  let covered = 0;
  for (let line = Math.floor(from / cell) * cell; line < to; line += cell) {
    covered += Math.max(0, Math.min(to, line + 2) - Math.max(from, line));
  }
  return covered / (to - from);
}

function pixels(w: number, h: number): Uint8ClampedArray {
  const { width, height, cell } = picture;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  if (cell === null) return data;
  const cols = Array.from({ length: w }, (_, x) => lineShare((x * width) / w, ((x + 1) * width) / w, cell));
  const rows = Array.from({ length: h }, (_, y) => lineShare((y * height) / h, ((y + 1) * height) / h, cell));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const bright = 220 - 180 * Math.max(cols[x], rows[y]);
      data.fill(bright, (y * w + x) * 4, (y * w + x) * 4 + 3);
    }
  }
  return data;
}

function drawWith(context: object | null) {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: () => context, configurable: true, writable: true });
}

beforeEach(() => {
  vi.stubGlobal('Image', class {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    width = picture.width;
    height = picture.height;
    set src(_url: string) { queueMicrotask(() => (picture.fails ? this.onerror?.() : this.onload?.())); }
  });
  drawWith({
    drawImage: () => undefined,
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: pixels(w, h) }),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  drawWith(null);
});

const detect = (width: number, height: number, cell: number | null) => {
  picture = { width, height, cell };
  return detectMapGrid('/mill.png');
};

describe('the grid found in a picture', () => {
  const found = (gridSize: number, width: number, height: number) => ({ gridSize, width, height, confidence: expect.any(Number) });

  it.each([
    [500, 400, 50, found(50, 10, 8)],
    [420, 350, 70, found(70, 6, 5)],
    [1400, 700, 70, found(70, 20, 10)],
  ])('is the one drawn, %i by %i with squares of %d', async (width, height, cell, answer) => {
    expect(await detect(width, height, cell)).toEqual(answer);
  });

  it('is sure of itself by more than its least, and never by more than 1', async () => {
    const confidence = (await detect(500, 400, 50))?.confidence ?? 0;
    expect(confidence).toBeGreaterThan(0.22);
    expect(confidence).toBeLessThanOrEqual(1);
  });

  it.each([
    [448, 384, 64, found(65, 7, 6)],
    [424, 318, 53, found(55, 8, 6)],
    [1408, 704, 70.4, found(70, 20, 10)],
  ])('is moved to a multiple of 5, %i by %i with squares of %d', async (width, height, cell, answer) => {
    expect(await detect(width, height, cell)).toEqual(answer);
  });

  it.each([
    [2240, 1680, 112, found(115, 20, 15)],
    [3874, 2700, 112, found(115, 34, 24)],
  ])('is a few pixels out in a picture shrunk to be looked at, %i by %i with squares of %d', async (width, height, cell, answer) => {
    expect(await detect(width, height, cell)).toEqual(answer);
  });
});

describe('no grid is found', () => {
  it('in a picture of one colour', async () => {
    expect(await detect(500, 400, null)).toBeNull();
  });

  it('in a picture under three squares across', async () => {
    expect(await detect(500, 400, 260)).toBeNull();
  });

  it('in a picture with no size', async () => {
    expect(await detect(0, 0, 50)).toBeNull();
  });

  it('where the browser gives no canvas to look at it on', async () => {
    drawWith(null);
    expect(await detect(500, 400, 50)).toBeNull();
  });
});

it('says so when the picture does not load', async () => {
  picture = { width: 500, height: 400, cell: 50, fails: true };
  await expect(detectMapGrid('/mill.png')).rejects.toThrow('Image load failed');
});
