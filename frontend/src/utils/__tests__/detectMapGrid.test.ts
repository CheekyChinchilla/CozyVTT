/**
 * What the grid detector answers for made pictures: dark lines on a light
 * ground, one at the start of each square. jsdom draws nothing, so the
 * picture's pixels are worked out here at whatever size the detector draws it
 * at, each the average of the ground it covers.
 */

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { detectMapGrid } from '../detectMapGrid';

interface Picture {
  width: number;
  height: number;
  /** The size of a square, or one across and one down. */
  cell: number | [number, number] | null;
  /** Where the first line lies, across and down. */
  offset?: [number, number];
  /** How dark the lines are against the ground, 180 where it is not given. */
  contrast?: number;
  /** How far a pixel strays from what is drawn there, either way. */
  noise?: number;
}

let picture: Picture;
/** The canvases the detector made, and the parts it read of them. */
let canvases: Array<{ width: number; height: number }>;
let reads: Array<{ x: number; y: number; w: number; h: number }>;

/** How much of the picture from `from` to `to`, in its own pixels, lies on a line 2 pixels wide. */
function lineShare(from: number, to: number, cell: number, offset: number): number {
  let covered = 0;
  for (let line = offset + Math.floor((from - offset) / cell) * cell; line < to; line += cell) {
    covered += Math.max(0, Math.min(to, line + 2) - Math.max(from, line));
  }
  return covered / (to - from);
}

/** A made-up number from 0 to 1 that is the same each time for the same pixel. */
function scatter(x: number, y: number): number {
  const mixed = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return mixed - Math.floor(mixed);
}

/** Part of the picture as a canvas `across` by `down` holds it. */
function pixels(across: number, down: number, x0: number, y0: number, w: number, h: number): Uint8ClampedArray {
  const { width, height, cell, offset = [0, 0], contrast = 180, noise = 0 } = picture;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  const share = (start: number, count: number, size: number, drawn: number, side: 0 | 1) => {
    if (cell === null) return new Array<number>(count).fill(0);
    const square = typeof cell === 'number' ? cell : cell[side];
    return Array.from({ length: count }, (_, i) =>
      lineShare(((start + i) * size) / drawn, ((start + i + 1) * size) / drawn, square, offset[side]));
  };
  const cols = share(x0, w, width, across, 0);
  const rows = share(y0, h, height, down, 1);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const stray = noise === 0 ? 0 : (scatter(x0 + x, y0 + y) - 0.5) * 2 * noise;
      const bright = 220 - contrast * Math.max(cols[x], rows[y]) + stray;
      const at = (y * w + x) * 4;
      data[at] = data[at + 1] = data[at + 2] = bright;
    }
  }
  return data;
}

function giveCanvases(works: boolean) {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    writable: true,
    value(this: HTMLCanvasElement) {
      if (!works) return null;
      let drawn = { across: 0, down: 0 };
      return {
        fillRect: () => undefined,
        drawImage: (_image: unknown, _x: number, _y: number, across: number, down: number) => {
          drawn = { across, down };
          canvases.push({ width: this.width, height: this.height });
        },
        getImageData: (x: number, y: number, w: number, h: number) => {
          reads.push({ x, y, w, h });
          return { data: pixels(drawn.across, drawn.down, x, y, w, h) };
        },
      };
    },
  });
}

beforeEach(() => {
  canvases = [];
  reads = [];
  giveCanvases(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  giveCanvases(false);
});

const detect = (width: number, height: number, cell: Picture['cell'], more: Partial<Picture> = {}) => {
  picture = { width, height, cell, ...more };
  const image = document.createElement('img');
  Object.defineProperties(image, { naturalWidth: { value: width }, naturalHeight: { value: height } });
  return detectMapGrid(image);
};

/** Held to a twentieth of a pixel, which over 40 squares is 2 pixels of the picture. */
async function expectSquaresOf(cell: number, found: ReturnType<typeof detect>) {
  const result = await found;
  expect(result).toEqual({ cellSize: expect.any(Number), confidence: expect.any(Number) });
  const cellSize = result?.cellSize ?? 0;
  expect(Math.abs(cellSize - cell)).toBeLessThanOrEqual(0.05);
  expect(Math.round(cellSize * 100) / 100).toBe(cellSize);
}

describe('the squares found in a picture', () => {
  it.each([
    [500, 400, 50],
    [420, 350, 70],
    [1400, 700, 70],
    [448, 384, 64],
    [424, 318, 53],
    [1408, 704, 70.4],
    [2240, 1680, 112],
    [3874, 2700, 112],
    [1200, 900, 20],
  ])('are the size drawn, %i by %i with squares of %d', async (width, height, cell) => {
    await expectSquaresOf(cell, detect(width, height, cell));
  });

  it.each<[number, number, number, [number, number]]>([
    [1464, 845, 70.4, [26, 0]],
    [3874, 2700, 112, [26, 0]],
    [1000, 800, 63.37, [40.5, 11.25]],
  ])('are the size drawn where the first line is inside the picture, %i by %i with squares of %d', async (width, height, cell, offset) => {
    await expectSquaresOf(cell, detect(width, height, cell, { offset }));
  });

  it('are single squares in a picture with 150 of them across', async () => {
    await expectSquaresOf(70, detect(10500, 10500, 70));
  });

  it('are found under a rough ground and faint lines', async () => {
    await expectSquaresOf(70.4, detect(1408, 1056, 70.4, { offset: [26, 9], contrast: 25, noise: 40 }));
  });

  it('are the smaller size where one direction shows every line and the other every second one', async () => {
    await expectSquaresOf(50, detect(1000, 1000, [50, 100]));
    await expectSquaresOf(50, detect(1000, 1000, [100, 50]));
  });

  it('come with how sure it is, more than its least and never more than 1', async () => {
    const confidence = (await detect(500, 400, 50))?.confidence ?? 0;
    expect(confidence).toBeGreaterThan(0.22);
    expect(confidence).toBeLessThanOrEqual(1);
  });
});

describe('no grid is found', () => {
  it('in a picture of one colour', async () => {
    expect(await detect(500, 400, null)).toBeNull();
  });

  it('in a rough picture with no lines', async () => {
    expect(await detect(1000, 800, null, { noise: 60 })).toBeNull();
  });

  it('where the two directions disagree', async () => {
    expect(await detect(1000, 1000, [50, 62])).toBeNull();
    expect(await detect(1400, 1400, [70, 72])).toBeNull();
  });

  it('where only one direction has lines', async () => {
    expect(await detect(1000, 1000, [50, 5000])).toBeNull();
  });

  it('in a picture under three squares across', async () => {
    expect(await detect(500, 400, 260)).toBeNull();
  });

  it('in a picture with no size', async () => {
    expect(await detect(0, 0, 50)).toBeNull();
  });

  it('where the browser gives no canvas to look at it on', async () => {
    giveCanvases(false);
    expect(await detect(500, 400, 50)).toBeNull();
  });
});

describe('a picture 16,384 pixels on each side', () => {
  it('is drawn whole along one side at a time, and no more than 512 pixels deep', async () => {
    await expectSquaresOf(128, detect(16384, 16384, 128));
    expect(canvases).toEqual([{ width: 16384, height: 512 }, { width: 512, height: 16384 }]);
  });

  it('is read in parts, with the page free to answer between them', async () => {
    const waits = vi.spyOn(window, 'setTimeout');
    await detect(16384, 16384, 128);
    expect(Math.max(...reads.map(({ w, h }) => w * h))).toBeLessThanOrEqual(1024 * 1024 + 512);
    expect(reads.length).toBeGreaterThan(8);
    expect(waits.mock.calls.length).toBeGreaterThanOrEqual(reads.length);
  });
});
