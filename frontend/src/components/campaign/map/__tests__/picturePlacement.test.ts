/**
 * Where a map's picture is drawn: stretched over the whole map, or at its own
 * shape with its printed squares on the grid, and cut at the map's edge
 * either way. The backend's keepInStep.test.ts holds this to where the server
 * says the picture lies.
 */

import { describe, it, expect } from 'vitest';
import { recordingContext } from '@/test/recordingCanvas';
import type { GridType } from '@/utils/rules/mapGrid';
import { drawPictureOver, movedASquare, partWithin, pictureArea, placementOf, STRETCHED, type StoredPlacement } from '../picturePlacement';
import type { PxRect } from '../coords';

const map = (width: number, height: number, gridSize: number, placed: StoredPlacement = {}, gridType: GridType = 'square') =>
  ({ width, height, gridSize, ...placed, gridType });
const lined = (imageCellSize: number, imageOffsetX = 0, imageOffsetY = 0) => ({ imageCellSize, imageOffsetX, imageOffsetY });
const rounded = ({ x, y, w, h }: PxRect) => [x, y, w, h].map((n) => Math.round(n * 1000) / 1000);

describe('where a picture lies on its map', () => {
  it.each<[string, ReturnType<typeof map>, [number, number], number[]]>([
    ['stretched over the whole map', map(20, 10, 70), [1408, 704], [0, 0, 1400, 700]],
    ['at its own shape, from the corner', map(20, 10, 70, lined(70.4)), [1408, 704], [0, 0, 1400, 700]],
    ['after the part of a square before its first whole one', map(36, 25, 112, lined(112, 26)), [3874, 2700], [86, 0, 3874, 2700]],
    ['the same at half the size', map(36, 25, 56, lined(112, 26)), [3874, 2700], [43, 0, 1937, 1350]],
    ['with a square that is not a whole number of pixels', map(22, 12, 70, lined(70.4, 26)), [1464, 845], [44.148, 0, 1455.682, 840.199]],
    ['with an offset down as well', map(6, 4, 100, lined(50, 20, 10)), [260, 170], [60, 80, 520, 340]],
    // Hexes repeat every √3 cells from line to line: 173.205 of the map's pixels at 100 a cell.
    ['with its first whole row of hexes further down than a cell', map(6, 4, 100, lined(50, 20, 75), 'hex-rows'), [260, 170], [60, 23.205, 520, 340]],
    ['with its first whole column of hexes further in than a cell', map(6, 4, 100, lined(50, 75, 10), 'hex-columns'), [260, 170], [23.205, 80, 520, 340]],
    ['with hexes from its corner', map(6, 4, 100, lined(50), 'hex-rows'), [260, 170], [0, 0, 520, 340]],
  ])('%s', (_what, onMap, [width, height], area) => {
    expect(rounded(pictureArea(onMap, placementOf(onMap), { width, height }))).toEqual(area);
  });

  it('puts each printed line on a line of the grid', () => {
    const onMap = map(22, 12, 70, lined(70.4, 26, 13.7));
    const area = pictureArea(onMap, placementOf(onMap), { width: 1464, height: 845 });
    for (const square of [0, 1, 7, 19]) {
      expect((area.x + ((26 + square * 70.4) / 1464) * area.w) / 70).toBeCloseTo(1 + square, 9);
      expect((area.y + ((13.7 + square * 70.4) / 845) * area.h) / 70).toBeCloseTo(1 + square, 9);
    }
  });

  it.each([[{ width: 0, height: 0 }], [{ width: 1408, height: 0 }], [{ width: NaN, height: 704 }]])('covers the whole map for a picture of no size: %o', (size) => {
    const onMap = map(20, 10, 70, lined(70.4, 26));
    expect(rounded(pictureArea(onMap, placementOf(onMap), size))).toEqual([0, 0, 1400, 700]);
  });
});

describe('the stored placement', () => {
  it('is read as it is where it makes sense', () => {
    expect(placementOf(lined(70.4, 26, 0))).toEqual({ cellSize: 70.4, offsetX: 26, offsetY: 0 });
    expect(placementOf(lined(4))).toEqual({ cellSize: 4, offsetX: 0, offsetY: 0 });
    expect(placementOf(lined(2000, 1999.99))).toEqual({ cellSize: 2000, offsetX: 1999.99, offsetY: 0 });
  });

  it('may start a repeat of the hexes in, on the side that is longer than a cell', () => {
    expect(placementOf({ ...lined(70, 26, 121.24), gridType: 'hex-rows' })).toEqual({ cellSize: 70, offsetX: 26, offsetY: 121.24 });
    expect(placementOf({ ...lined(70, 121.24, 26), gridType: 'hex-columns' })).toEqual({ cellSize: 70, offsetX: 121.24, offsetY: 26 });
  });

  // A newer or older server, or a script, may have stored any of these.
  it.each<StoredPlacement>([
    {},
    { imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0 },
    { imageCellSize: 70 },
    { imageCellSize: '70.4', imageOffsetX: 0, imageOffsetY: 0 },
    { imageCellSize: { valueOf: () => 70 }, imageOffsetX: 0, imageOffsetY: 0 },
    lined(0), lined(-70), lined(3.99), lined(2000.01), lined(NaN), lined(Infinity), lined(1e-300), lined(1e308),
    lined(70, -1), lined(70, 70), lined(70, 0, 71), lined(70, NaN), lined(70, 0, Infinity),
    { imageCellSize: 70, imageOffsetX: '26', imageOffsetY: 0 },
    { imageCellSize: 70, imageOffsetX: 0, imageOffsetY: null },
    { ...lined(70, 0, 121), gridType: 'square' }, { ...lined(70, 0, 121), gridType: 'none' }, { ...lined(70, 0, 121), gridType: 'hex-columns' },
    { ...lined(70, 121, 0), gridType: 'hex-rows' }, { ...lined(70, 0, 121.25), gridType: 'hex-rows' }, { ...lined(70, 0, 121), gridType: 'triangles' },
  ])('is a stretched picture where it does not: %o', (stored) => {
    expect(placementOf(stored)).toBe(STRETCHED);
  });

  it('is a stretched picture for no map', () => {
    expect(placementOf(null)).toBe(STRETCHED);
    expect(placementOf(undefined)).toBe(STRETCHED);
  });
});

describe('the part of a picture inside a window', () => {
  const window = { x: 0, y: 0, w: 100, h: 50 };

  it('is the whole of one that lies inside it', () => {
    expect(partWithin({ x: 0, y: 0, w: 100, h: 50 }, window)).toEqual({ to: window, from: { x: 0, y: 0, w: 1, h: 1 } });
    expect(partWithin({ x: 10, y: 5, w: 20, h: 10 }, window)).toEqual({ to: { x: 10, y: 5, w: 20, h: 10 }, from: { x: 0, y: 0, w: 1, h: 1 } });
  });

  it('is cut at the window, with the same part of the picture', () => {
    expect(partWithin({ x: 50, y: 0, w: 100, h: 100 }, window)).toEqual({ to: { x: 50, y: 0, w: 50, h: 50 }, from: { x: 0, y: 0, w: 0.5, h: 0.5 } });
    expect(partWithin({ x: -100, y: -50, w: 400, h: 200 }, window)).toEqual({ to: window, from: { x: 0.25, y: 0.25, w: 0.25, h: 0.25 } });
  });

  it('is nothing where they do not meet, or where the picture has no size', () => {
    expect(partWithin({ x: 100, y: 0, w: 10, h: 10 }, window)).toBeNull();
    expect(partWithin({ x: 0, y: -10, w: 10, h: 10 }, window)).toBeNull();
    expect(partWithin({ x: 10, y: 10, w: 0, h: 10 }, window)).toBeNull();
    expect(partWithin({ x: NaN, y: 10, w: 10, h: 10 }, window)).toBeNull();
  });
});

describe('drawing it', () => {
  const window = { x: 0, y: 0, w: 1400, h: 700 };
  const picture = (naturalWidth: number, naturalHeight: number) => {
    const image = document.createElement('img');
    Object.defineProperties(image, { naturalWidth: { value: naturalWidth }, naturalHeight: { value: naturalHeight } });
    return image;
  };
  const drawn = (image: CanvasImageSource, area: PxRect) => {
    const { ctx, calls } = recordingContext(document.createElement('canvas'));
    drawPictureOver(ctx, image, area, window);
    return calls.map(({ method, args }) => ({ method, args: args.slice(1) }));
  };

  it('stretches a whole picture as every map before did', () => {
    expect(drawn(picture(1408, 704), window)).toEqual([{ method: 'drawImage', args: [0, 0, 1400, 700] }]);
  });

  it('draws only the part of one that reaches past the edge', () => {
    expect(drawn(picture(2000, 1000), { x: 400, y: 0, w: 2000, h: 1000 })).toEqual([
      { method: 'drawImage', args: [0, 0, 1000, 700, 400, 0, 1000, 700] },
    ]);
  });

  it('takes a canvas by the size it has', () => {
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 100;
    expect(drawn(canvas, { x: 0, y: 0, w: 2800, h: 1400 })).toEqual([{ method: 'drawImage', args: [0, 0, 100, 50, 0, 0, 1400, 700] }]);
  });

  it('draws nothing outside the map, nor a picture of no size that would have to be cut', () => {
    expect(drawn(picture(100, 100), { x: 1400, y: 0, w: 100, h: 100 })).toEqual([]);
    expect(drawn(picture(0, 0), { x: 1300, y: 0, w: 200, h: 100 })).toEqual([]);
  });
});

// Every case where the page and the server could differ is in keepInStep.test.ts.
describe('whether it moves by a square or more', () => {
  const lying = (width: number, height: number, stored: StoredPlacement = {}, gridType: GridType = 'square') => ({ width, height, gridType, placement: placementOf({ ...stored, gridType }) });
  const picture = { width: 1400, height: 700 };

  it.each<[string, ReturnType<typeof lying>, ReturnType<typeof lying>, boolean]>([
    ['nothing changed', lying(20, 10, lined(70)), lying(20, 10, lined(70)), false],
    ['an offset', lying(20, 10, lined(70)), lying(20, 10, lined(70, 0.01, 69.99)), false],
    ['a far edge by just under one', lying(20, 10, lined(70)), lying(20, 10, lined(66.67)), false],
    ['a far edge by just over one', lying(20, 10, lined(70)), lying(20, 10, lined(66.66)), true],
    ['stretched over a larger map than it needs', lying(40, 30, lined(70)), lying(40, 30), true],
    ['stretched where it already was', lying(20, 10, lined(70)), lying(20, 10), false],
    ['another kind of grid alone', lying(20, 10, lined(70, 26, 26)), lying(20, 10, lined(70, 26, 26), 'hex-rows'), false],
    ['an offset a cell and more longer, on hexes', lying(20, 10, lined(70, 26, 10), 'hex-rows'), lying(20, 10, lined(70, 26, 80), 'hex-rows'), true],
  ])('%s', (_what, before, after, moved) => {
    expect(movedASquare(before, after, picture)).toBe(moved);
  });

  it('is said to where its size is not known and that decides it', () => {
    expect(movedASquare(lying(20, 10, lined(70)), lying(20, 10), null)).toBe(true);
    expect(movedASquare(lying(20, 10, lined(70)), lying(20, 10, lined(70, 26)), null)).toBe(false);
  });
});
