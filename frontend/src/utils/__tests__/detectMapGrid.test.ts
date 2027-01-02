/**
 * What the grid detector answers for made pictures: dark lines on a light
 * ground, the middle of one on each edge of each square. jsdom draws nothing,
 * so the picture's pixels are worked out here at whatever size the detector
 * draws it at, each the average of the ground it covers.
 */

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { detectMapGrid } from '../detectMapGrid';

interface Picture {
  width: number;
  height: number;
  /** The size of a square, or one across and one down. */
  cell: number | [number, number] | null;
  /** Where the middle of the first line lies, across and down. */
  offset?: [number, number];
  /** How wide the lines are, 2 pixels where it is not given. */
  line?: number;
  /** Another line as dark in each square, this share of it further on, across and down. */
  second?: [number | null, number | null];
  /** Lines are drawn only from this share of the picture to that one, across and down; on all of it where it is not given. */
  shown?: [number, number];
  /** How dark the lines are against the ground, 180 where it is not given. */
  contrast?: number;
  /** How far a pixel strays from what is drawn there, either way. */
  noise?: number;
}

let picture: Picture;
/** The canvases the detector made, and the parts it read of them. */
let canvases: Array<{ width: number; height: number }>;
let reads: Array<{ x: number; y: number; w: number; h: number }>;

/** How much of the picture from `from` to `to`, in its own pixels, lies on a line `wide` pixels wide. */
function lineShare(from: number, to: number, cell: number, offset: number, wide: number): number {
  let covered = 0;
  for (let line = offset + Math.floor((from - wide - offset) / cell) * cell; line - wide / 2 < to; line += cell) {
    covered += Math.max(0, Math.min(to, line + wide / 2) - Math.max(from, line - wide / 2));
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
  const { width, height, cell, offset = [0, 0], line = 2, second = [null, null], shown = [0, 1], contrast = 180, noise = 0 } = picture;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  const share = (start: number, count: number, size: number, drawn: number, side: 0 | 1) => {
    if (cell === null) return new Array<number>(count).fill(0);
    const square = typeof cell === 'number' ? cell : cell[side];
    const further = second[side];
    return Array.from({ length: count }, (_, i) => {
      const [from, to] = [((start + i) * size) / drawn, ((start + i + 1) * size) / drawn];
      if (from < shown[0] * size || to > shown[1] * size) return 0;
      const first = lineShare(from, to, square, offset[side], line);
      return further === null ? first : first + lineShare(from, to, square, offset[side] + further * square, line);
    });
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
  const cellSize = (await found)?.cellSize ?? 0;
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

describe('where the first line of the grid lies', () => {
  it.each<[number, number, number, [number, number]]>([
    [1464, 845, 70.4, [26, 0]],
    [1434, 1000, 70.4, [0, 57]],
    [3874, 2700, 112, [26, 0]],
    [1000, 800, 63.37, [41, 11]],
    [1000, 800, 50, [25, 45]],
    [900, 640, 64, [60, 5]],
    [1200, 900, 20, [7, 13]],
    [1200, 900, 15, [6, 11]],
    [2900, 2500, 140, [130, 70]],
    [10500, 10500, 70, [33, 12]],
  ])('is the one drawn, %i by %i with squares of %d', async (width, height, cell, offset) => {
    expect((await detect(width, height, cell, { offset }))?.firstLine).toEqual({ x: offset[0], y: offset[1] });
  });

  it('is given to a whole pixel', async () => {
    expect((await detect(1000, 800, 63.37, { offset: [40.8, 11.25] }))?.firstLine).toEqual({ x: 41, y: 11 });
  });

  it('is on the picture\'s edge where the squares start there', async () => {
    expect((await detect(1408, 704, 70.4))?.firstLine).toEqual({ x: 0, y: 0 });
    expect((await detect(2240, 1680, 112))?.firstLine).toEqual({ x: 0, y: 0 });
  });

  // A line drawn inside each square has its middle a little past the edge, and would give the map a strip of squares for it.
  it('is on the edge where it is drawn just inside the picture, or half outside it', async () => {
    expect((await detect(1400, 700, 70, { offset: [1, 1.5] }))?.firstLine).toEqual({ x: 0, y: 0 });
    expect((await detect(1400, 700, 70, { offset: [69, 68.5] }))?.firstLine).toEqual({ x: 0, y: 0 });
    expect((await detect(1200, 900, 20, { offset: [1, 19] }))?.firstLine).toEqual({ x: 0, y: 0 });
  });

  // On large squares a share of one is many pixels, and a strip left out would show.
  it.each<[number, number, number, number]>([
    [3000, 2400, 300, 8],
    [3000, 2400, 300, 5],
    [2100, 1680, 140, 4],
    [5800, 4800, 580, 12],
  ])('is not called the edge where it is a few pixels in, %i by %i with squares of %d and lines %d px in', async (width, height, cell, inside) => {
    expect((await detect(width, height, cell, { offset: [inside, inside], noise: 10 }))?.firstLine).toEqual({ x: inside, y: inside });
    expect((await detect(width, height, cell, { offset: [cell - inside, cell - inside], noise: 10 }))?.firstLine).toEqual({ x: cell - inside, y: cell - inside });
  });

  it.each([1, 2, 2.5, 3, 3.5, 4, 4.5])('is on the edge both ways or neither where the lines are as far in both ways, %d px', async (inside) => {
    for (const cell of [70, 100, 140, 300]) {
      const firstLine = (await detect(cell * 11, cell * 8, cell, { offset: [inside, inside], noise: 10 }))?.firstLine;
      expect(firstLine).toBeTruthy();
      expect(firstLine?.x === 0).toBe(firstLine?.y === 0);
    }
  });

  it('is the middle of a wide line', async () => {
    expect((await detect(1464, 1000, 70.4, { offset: [26, 60], line: 8 }))?.firstLine).toEqual({ x: 26, y: 60 });
  });

  it('is found where the lines are lighter than the ground', async () => {
    expect((await detect(1464, 845, 70.4, { offset: [26, 9], contrast: -30 }))?.firstLine).toEqual({ x: 26, y: 9 });
  });

  it('is found under a rough ground and faint lines', async () => {
    const firstLine = (await detect(1408, 1056, 70.4, { offset: [26, 9], contrast: 25, noise: 40 }))?.firstLine;
    expect(Math.abs((firstLine?.x ?? NaN) - 26)).toBeLessThanOrEqual(1);
    expect(Math.abs((firstLine?.y ?? NaN) - 9)).toBeLessThanOrEqual(1);
  });

  it('is found where one direction shows only every second line', async () => {
    expect((await detect(1000, 1000, [50, 100], { offset: [20, 60] }))?.firstLine).toEqual({ x: 20, y: 10 });
  });

  it('is found where the picture has a margin with no lines', async () => {
    expect((await detect(1464, 1000, 70.4, { offset: [26, 9], shown: [0.06, 0.94] }))?.firstLine).toEqual({ x: 26, y: 9 });
  });

  // One size cannot fit both directions there: the lines are further from its squares with each one.
  it.each<[number, number, number, number]>([
    [1400, 1412, 20, 20],
    [1400, 1408, 20, 20],
    [2800, 2814, 40, 40],
    [2800, 2109, 40, 30],
    [2109, 2800, 30, 40],
    [4000, 4012, 40, 40],
  ])('is not said where the squares are taller than they are wide, or wider, and the size still is, %i by %i with %i by %i', async (width, height, across, down) => {
    const cell: [number, number] = [width / across, height / down];
    const found = await detect(width, height, cell);
    expect(found?.cellSize).toBeGreaterThan(Math.min(...cell));
    expect(found?.cellSize).toBeLessThan(Math.max(...cell));
    expect(found?.firstLine).toBeNull();
  });

  it('is not said where every second line of one direction is not two squares of the other', async () => {
    const found = await detect(2000, 2016, [50, 100.8]);
    expect(found?.cellSize).toBeCloseTo(50, 1);
    expect(found?.firstLine).toBeNull();
  });

  // A picture made smaller is cut to whole pixels, and its squares are a hair out of square.
  it.each<[number, number, number, number]>([
    [1000, 773, 22, 17],
    [1024, 1366, 30, 40],
  ])('is still said where they are the same to a pixel of the whole picture, %i by %i with %i by %i', async (width, height, across, down) => {
    expect((await detect(width, height, [width / across, height / down]))?.firstLine).toEqual({ x: 0, y: 0 });
  });

  // Walls repeat at a square's distance too, on whichever part of the square they stand.
  it.each([0.45, 0.6, 0.7])('is not said where the pattern starts %d of the way into the picture, and the size still is', async (from) => {
    const found = await detect(2928, 2000, 70.4, { offset: [26, 9], shown: [from, 1], noise: 20 });
    expect(found?.cellSize).toBeCloseTo(70.4, 1);
    expect(found?.firstLine).toBeNull();
  });

  it.each<[string, [number | null, number | null]]>([
    ['both directions', [0.35, 0.35]],
    ['the direction across', [0.35, null]],
    ['the direction down', [null, 0.35]],
  ])('is not said where %s could have it in two places, and the size still is', async (_where, second) => {
    const found = await detect(1464, 845, 70.4, { offset: [26, 9], second });
    expect(found?.cellSize).toBeCloseTo(70.4, 1);
    expect(found?.firstLine).toBeNull();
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
