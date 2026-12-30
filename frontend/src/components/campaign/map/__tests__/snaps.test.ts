/**
 * Every snap the map's tools make, pinned side by side: on a square map the
 * spell area's (aoeGeometry), Draw's and Mapmaker's (drawingGeometry), the
 * wall tool's, a room's corners (paintRoom) and a stamp's middle
 * (paintStamps); on a map of hexes those that go by its hexes, and Mapmaker's,
 * which keeps its squares. All work in map pixels from the top left.
 */

import { describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useMapControls } from '@/hooks/useMapControls';
import type { CampaignMap } from '@/types';
import { cubeRect, snapSpanCentre, snapToGridLine, snapToSquareCentre } from '../aoeGeometry';
import { cornersApartPx, snapPx, type MapGrid } from '../coords';
import { snapToGrid, snapToSquares } from '../drawingGeometry';
import { gridCorner, roomBox } from '../paint/paintRoom';
import { stampCentre } from '../paint/paintStamps';
import { useWallTool } from '../tools/useWallTool';

describe('the nearest grid line', () => {
  it.each([
    [0, 0], [24.9, 0], [25, 50], [50, 50], [74.9, 50], [75, 100], [-24.9, -0], [-25, -0], [-25.1, -50],
  ])('to %d on squares of 50 is %d', (value, line) => {
    expect(snapToGridLine(value, 50)).toBe(line);
  });

  it('is halfway at half a pixel on odd squares', () => {
    expect(snapToGridLine(28, 57)).toBe(0);
    expect(snapToGridLine(28.5, 57)).toBe(57);
  });
});

describe('the middle of the square a point is in', () => {
  it.each([
    [0, 25], [49.9, 25], [50, 75], [99.9, 75], [100, 125], [-0.1, -25],
  ])('for %d on squares of 50 is %d', (value, middle) => {
    expect(snapToSquareCentre(value, 50)).toBe(middle);
  });

  it('is half a pixel on odd squares', () => {
    expect(snapToSquareCentre(60, 57)).toBe(85.5);
  });
});

describe('the middle of a span of squares', () => {
  it.each([
    [1, 75], [2, 50], [3, 75], [4, 50], [1.5, 75], [0, 50],
  ])('of %d squares near 60 is %d', (squares, middle) => {
    expect(snapSpanCentre(60, 50, squares)).toBe(middle);
  });

  it('puts a cube over whole squares, by its top left corner', () => {
    expect(cubeRect({ x: 130, y: 260 }, 50, 1)).toEqual({ x: 100, y: 250, size: 50 });
    expect(cubeRect({ x: 130, y: 260 }, 50, 2)).toEqual({ x: 100, y: 200, size: 100 });
    expect(cubeRect({ x: 130, y: 260 }, 50, 3)).toEqual({ x: 50, y: 200, size: 150 });
  });
});

describe('the nearer of a corner and a middle, for Draw and Mapmaker', () => {
  const squares: Pick<MapGrid, 'type' | 'cellPx'> = { type: 'square', cellPx: 50 };

  it.each([
    [[0, 0], [0, 0]],
    [[12.5, 12.5], [0, 0]],
    [[12.6, 12.5], [25, 25]],
    [[25, 0], [50, 0]],
    [[24.9, 0], [0, 0]],
    [[50, 50], [50, 50]],
    [[49.9, 25], [25, 25]],
    [[49.9, 26], [50, 50]],
    [[-10, -10], [0, 0]],
    [[-20, -20], [-25, -25]],
  ] as const)('puts %j at %j on squares of 50', (point, snapped) => {
    expect(snapToGrid(point, squares)).toEqual(snapped);
    expect(snapToSquares(point, 50)).toEqual(snapped);
  });

  it('is a whole pixel on odd squares, the half going up', () => {
    expect(snapToSquares([28, 29], 57)).toEqual([29, 29]);
    expect(snapToSquares([85, 85], 57)).toEqual([86, 86]);
    expect(snapToSquares([113, 58], 57)).toEqual([114, 57]);
  });
});

describe('on a map of hexes', () => {
  // In rows 50 apart from middle to middle: row 1 has a middle at (100, 72.2) and a point under it at (100, 101.0).
  const rows: Pick<MapGrid, 'type' | 'cellPx'> = { type: 'hex-rows', cellPx: 50 };
  const columns: Pick<MapGrid, 'type' | 'cellPx'> = { type: 'hex-columns', cellPx: 50 };
  const near = (point: { x: number; y: number }, x: number, y: number) => {
    expect(point.x).toBeCloseTo(x, 3);
    expect(point.y).toBeCloseTo(y, 3);
  };

  it('a line is the nearest corner of a hex', () => {
    near(snapPx(rows, { x: 102, y: 98 }, 'line'), 100, 101.036);
    near(snapPx(rows, { x: 110, y: 82 }, 'line'), 125, 86.603);
    near(snapPx(columns, { x: 98, y: 102 }, 'line'), 101.036, 100);
    near(snapPx(columns, { x: 82, y: 110 }, 'line'), 86.603, 125);
  });

  it('a middle is that of the hex the point is in', () => {
    near(snapPx(rows, { x: 102, y: 98 }, 'centre'), 100, 72.169);
    near(snapPx(columns, { x: 98, y: 102 }, 'centre'), 72.169, 100);
  });

  it('the nearer is a corner by a corner and the middle by the middle, off the map too', () => {
    near(snapPx(rows, { x: 102, y: 98 }, 'nearer'), 100, 101.036);
    near(snapPx(rows, { x: 110, y: 82 }, 'nearer'), 100, 72.169);
    near(snapPx(rows, { x: 24, y: -3 }, 'nearer'), 25, 0);
    near(snapPx(rows, { x: -2, y: 70 }, 'nearer'), 0, 72.169);
  });

  it('Draw puts a point on the nearer in whole pixels, and Mapmaker on its squares', () => {
    expect(snapToGrid([102, 98], rows)).toEqual([100, 101]);
    expect(snapToGrid([110, 82], rows)).toEqual([100, 72]);
    expect(snapToGrid([98, 102], columns)).toEqual([101, 100]);
    expect(snapToGrid([24, -3], rows)).toEqual([25, 0]);
    expect(snapToSquares([102, 98], 50)).toEqual([100, 100]);
    expect(snapToSquares([110, 82], 50)).toEqual([125, 75]);
  });

  it('two corners side by side are as far apart as a side is long', () => {
    expect(cornersApartPx({ type: 'square', cellPx: 50 })).toBe(50);
    expect(cornersApartPx(rows)).toBeCloseTo(28.868, 3);
    expect(cornersApartPx(columns)).toBeCloseTo(28.868, 3);
  });
});

describe("the wall tool's snap", () => {
  const map: CampaignMap = {
    id: 'map-a', campaignId: 'campaign-1', name: 'Mill', imageUrl: '', baseLayerUrl: '', spiritLayerUrl: null,
    width: 20, height: 15, gridSize: 50, imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0, gridType: 'square', distanceUnit: 'ft', distancePerCell: null,
    feetPerSquare: 5, diagonalRule: 'flat', drawnBackground: null,
    tokens: [], annotations: [], createdAt: '', updatedAt: '',
  };

  function tool(currentMap: CampaignMap = map) {
    const nothing = () => undefined;
    return renderHook(() => useWallTool({
      isGM: true, currentMap, wallMode: 'wall-draw', setWallMode: nothing, wallSegments: [],
      pushWallHistory: nothing, replaceWallHistory: nothing, carryWallHistory: nothing, undoWalls: () => null, redoWalls: () => null,
      wallHistoryIndex: 0, stepWallHistoryBack: nothing, canUndoWalls: false, canRedoWalls: false,
      socket: null, edits: { send: nothing, heard: nothing, tookWhole: nothing, canSend: () => true, signInEnded: nothing }, mapControls: useMapControls({ gridSize: 50, mapWidth: 20, mapHeight: 15, gridType: 'square' }),
      rightPanActiveRef: { current: false }, mapImage: null, picturePlacement: null, markDirty: vi.fn(), refuse: vi.fn(),
    })).result;
  }

  it.each([
    [{ x: 24.9, y: 25 }, { x: 0, y: 50 }],
    [{ x: 102, y: 98 }, { x: 100, y: 100 }],
    [{ x: 175, y: 174 }, { x: 200, y: 150 }],
    [{ x: 1040, y: 760 }, { x: 1050, y: 750 }],
    [{ x: -30, y: 10 }, { x: -50, y: 0 }],
  ])('puts %j on the corner of the grid at %j, off the map too', (point, corner) => {
    expect(tool().current.snapPoint(point)).toEqual(corner);
  });

  // A wall's ends are compared in whole pixels, and a brushed wall's are stored so.
  it.each([
    ['hex-rows', { x: 102, y: 98 }, { x: 100, y: 101 }],
    ['hex-rows', { x: 24, y: -3 }, { x: 25, y: 0 }],
    ['hex-columns', { x: 98, y: 102 }, { x: 101, y: 100 }],
  ] as const)('on a map in %s puts %j on the corner of a hex at %j, in whole pixels', (gridType, point, corner) => {
    expect(tool({ ...map, gridType }).current.snapPoint(point)).toEqual(corner);
  });

  it('leaves a point where it is with Snap to grid off', () => {
    const result = tool();
    act(() => { result.current.panel.onSnapToGridChange(false); });
    expect(result.current.snapPoint({ x: 102, y: 98 })).toEqual({ x: 102, y: 98 });
  });
});

describe("a room's corners", () => {
  it.each([
    [[24.9, 25], [0, 50]],
    [[130, 260], [150, 250]],
    [[-40, 10], [0, 0]],
    [[1200, 900], [1000, 750]],
  ] as const)('puts %j on the corner of the grid at %j, kept on the map', (point, corner) => {
    expect(gridCorner(point, 50, 1000, 750)).toEqual(corner);
  });

  it('are the top left and bottom right of the room dragged', () => {
    expect(roomBox([130, 260], [24, 26], 50, 1000, 750)).toEqual({ x0: 0, y0: 50, x1: 150, y1: 250 });
  });
});

describe("a stamp's middle", () => {
  const at = (point: readonly [number, number], size = 1, kind: 'chest' | 'door' | 'double-door' = 'chest', turn: 0 | 1 = 0) =>
    stampCentre(kind, turn, [point[0], point[1]], 50, 1000, 750, true, size);

  it.each([
    [[0, 0], 1, [25, 25]],
    [[50, 49.9], 1, [75, 25]],
    [[-10, 900], 1, [25, 725]],
    [[1000, 750], 1, [975, 725]],
    [[130, 260], 0.5, [125, 275]],
    [[130, 260], 1.5, [150, 250]],
    [[130, 260], 2, [150, 250]],
    [[130, 260], 2.5, [125, 275]],
    [[1200, -5], 2, [1000, 0]],
  ] as const)('for a stamp clicked at %j, %d squares across, is %j', (point, size, middle) => {
    expect(at(point, size)).toEqual(middle);
  });

  it('is on a grid line across the way a door runs, and in the middle of its square along it', () => {
    expect(at([130, 260], 1, 'door', 0)).toEqual([125, 250]);
    expect(at([130, 260], 1, 'door', 1)).toEqual([150, 275]);
    expect(at([1200, 900], 1, 'door', 0)).toEqual([975, 750]);
    expect(at([130, 260], 1, 'double-door', 0)).toEqual([150, 250]);
  });

  it('is on the last square on a map whose edge cuts one', () => {
    expect(stampCentre('chest', 0, [1010, 740], 50, 1020, 730, true)).toEqual([1025, 725]);
  });
});
