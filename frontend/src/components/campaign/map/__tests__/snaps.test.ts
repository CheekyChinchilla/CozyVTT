/**
 * Every snap the map's tools make, pinned side by side on a square map: the
 * spell area's (aoeGeometry), Draw and Paint's (drawingGeometry), the wall
 * tool's, a room's corners (paintRoom) and a stamp's middle (paintStamps).
 * All work in map pixels from the top left.
 */

import { describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useMapControls } from '@/hooks/useMapControls';
import type { CampaignMap } from '@/types';
import { cubeRect, snapSpanCentre, snapToGridLine, snapToSquareCentre } from '../aoeGeometry';
import { snapToGrid } from '../drawingGeometry';
import { createOwnEdits } from '../ownEdits';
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

describe('the nearer of a corner and a middle, for Draw and Paint', () => {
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
    expect(snapToGrid(point, 50)).toEqual(snapped);
  });

  it('is a whole pixel on odd squares, the half going up', () => {
    expect(snapToGrid([28, 29], 57)).toEqual([29, 29]);
    expect(snapToGrid([85, 85], 57)).toEqual([86, 86]);
    expect(snapToGrid([113, 58], 57)).toEqual([114, 57]);
  });
});

describe("the wall tool's snap", () => {
  const map: CampaignMap = {
    id: 'map-a', campaignId: 'campaign-1', name: 'Mill', imageUrl: '', baseLayerUrl: '', spiritLayerUrl: null,
    width: 20, height: 15, gridSize: 50, imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0, gridType: 'square', distanceUnit: 'ft', distancePerCell: null,
    feetPerSquare: 5, diagonalRule: 'flat', drawnBackground: null,
    tokens: [], annotations: [], createdAt: '', updatedAt: '',
  };

  function tool() {
    const nothing = () => undefined;
    return renderHook(() => useWallTool({
      isGM: true, currentMap: map, wallMode: 'wall-draw', setWallMode: nothing, wallSegments: [],
      pushWallHistory: nothing, replaceWallHistory: nothing, carryWallHistory: nothing, undoWalls: () => null, redoWalls: () => null,
      wallHistoryIndex: 0, stepWallHistoryBack: nothing, canUndoWalls: false, canRedoWalls: false,
      socket: null, ownEdits: createOwnEdits(), mapControls: useMapControls({ gridSize: 50, mapWidth: 20, mapHeight: 15, gridType: 'square' }),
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
