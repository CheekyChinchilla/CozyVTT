/** The grid's lines: one to each side of every square, and none on a map with no grid. Those of hexes are in drawHexGrid.test.ts. */
import { describe, it, expect } from 'vitest';
import { recordingContext } from '@/test/recordingCanvas';
import type { GridType } from '@/utils/rules/mapGrid';
import { drawGrid } from '../layers/drawGrid';

function linesOn(gridType: GridType): number {
  const { ctx, calls } = recordingContext(document.createElement('canvas'));
  drawGrid(ctx, { gridColor: 'black', view: null }, { gridSize: 50, mapWidth: 6, mapHeight: 4, gridType, zoom: 1, panOffset: { x: 0, y: 0 } });
  return calls.filter((call) => call.method === 'lineTo').length;
}

describe('drawGrid', () => {
  it('draws the lines of a map of squares', () => {
    expect(linesOn('square')).toBe(7 + 5);
  });

  it('draws nothing on a map with no grid', () => {
    expect(linesOn('none')).toBe(0);
  });
});
