// ============================================
// Grid overlay layer.
// Pure: no React, no component closures.
// ============================================

import { gridSquaresToPx, hasGridLines, isHex, type PxRect } from '../coords';
import { drawHexGrid, HEX_GRID_LIMITS, type KeptHexLines } from './drawHexGrid';
import { mapSizePx, viewportGrid, type Viewport } from './types';

export interface GridDrawState {
  gridColor: 'black' | 'white';
  /** The part of the map on screen, in map pixels, which hexes are drawn for; null while the screen's size is not known. */
  view: PxRect | null;
  /** Where the lines of many hexes are kept while only the pan changes, and the canvas's pixels to a CSS pixel; without it they are stroked each time. */
  kept?: Pick<KeptHexLines, 'cache' | 'dpr'>;
}

export function drawGrid(
  ctx: CanvasRenderingContext2D,
  state: GridDrawState,
  viewport: Viewport
): void {
  if (!hasGridLines(viewport.gridType)) return;
  // Closer than this the lines of squares run together too, as they do on a very large map shown whole.
  if (gridSquaresToPx(viewport.zoom, viewport.gridSize) < HEX_GRID_LIMITS.leastAcrossPx) return;
  const { w: mapWidthPx, h: mapHeightPx } = mapSizePx(viewport);

  ctx.strokeStyle = state.gridColor === 'black' ? 'rgba(0, 0, 0, 0.4)' : 'rgba(255, 255, 255, 0.6)';
  ctx.lineWidth = 2 / viewport.zoom; // constant on-screen width regardless of zoom

  const { type, ...cells } = viewportGrid(viewport);
  if (isHex(type)) {
    const view = state.view ?? { x: 0, y: 0, w: mapWidthPx, h: mapHeightPx };
    drawHexGrid(ctx, { type, ...cells }, view, viewport.zoom, state.kept && { ...state.kept, pan: viewport.panOffset });
    return;
  }

  // Vertical lines
  for (let x = 0; x <= viewport.mapWidth; x++) {
    const xPos = gridSquaresToPx(x, viewport.gridSize);
    ctx.beginPath();
    ctx.moveTo(xPos, 0);
    ctx.lineTo(xPos, mapHeightPx);
    ctx.stroke();
  }

  // Horizontal lines
  for (let y = 0; y <= viewport.mapHeight; y++) {
    const yPos = gridSquaresToPx(y, viewport.gridSize);
    ctx.beginPath();
    ctx.moveTo(0, yPos);
    ctx.lineTo(mapWidthPx, yPos);
    ctx.stroke();
  }
}
