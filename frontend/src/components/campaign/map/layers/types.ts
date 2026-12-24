// ============================================
// Map layer types — shared by the pure draw modules
//
// Layer modules follow one rule: `(ctx, state, viewport) => void`,
// no React imports, no component closures. All inputs arrive as
// explicit readonly state so the functions are unit-testable with a
// mock 2D context and reusable across the layered canvases.
// ============================================

import { gridExtentPx, mapGrid, type GridOfMap, type GridType, type MapGrid } from '../coords';

/**
 * Camera + the map's grid. Sizes are in grid CELLS; gridSize is px per cell.
 * `viewportOf` makes one from a map, and `viewportGrid` gives its grid back.
 */
export interface Viewport {
  zoom: number;
  panOffset: { x: number; y: number };
  gridSize: number;
  mapWidth: number;
  mapHeight: number;
  /** The map's kind of grid; square where it is left out. */
  gridType?: GridType;
}

/** The view of `map` at a zoom and a pan. */
export function viewportOf(map: GridOfMap, zoom: number, panOffset: Viewport['panOffset']): Viewport {
  const { type, cellPx, cols, rows } = mapGrid(map);
  return { zoom, panOffset, gridSize: cellPx, mapWidth: cols, mapHeight: rows, gridType: type };
}

/** The grid of the map a layer draws. */
export function viewportGrid(viewport: Viewport): MapGrid {
  return {
    type: viewport.gridType ?? 'square',
    cellPx: viewport.gridSize,
    cols: viewport.mapWidth,
    rows: viewport.mapHeight,
  };
}

/** Map dimensions in pixels (world space). */
export function mapSizePx(viewport: Viewport): { w: number; h: number } {
  return gridExtentPx(viewportGrid(viewport));
}

/** In-flight tween for a remotely-moved token. */
export interface TokenAnimation {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  startTime: number;
  duration: number;
}
