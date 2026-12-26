/**
 * The ruler and a carried token's readout measure by one function,
 * gridMeasure in utils/geometry.ts, so the two never disagree about a
 * distance: the same squares, on the same map, come to the same words.
 */

import { it, expect, vi } from 'vitest';
import { GRID_TYPES } from '@/utils/rules/mapGrid';
import type { Viewport } from '../layers/types';

vi.mock('@/utils/geometry', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/utils/geometry')>();
  return { ...real, gridMeasure: vi.fn(real.gridMeasure) };
});

import { gridDistanceLabel, gridMeasure } from '@/utils/geometry';
import { drawRuler } from '../layers/drawOverlays';
import { carriedDistance } from '../tokenHold';
import { recordingContext } from '@/test/recordingCanvas';

const map = (extra: Partial<Parameters<typeof carriedDistance>[2]> = {}): Parameters<typeof carriedDistance>[2] =>
  ({ width: 10, height: 8, gridType: 'square', feetPerSquare: 2, distancePerCell: 1.5, distanceUnit: 'm', diagonalRule: 'flat', ...extra });
const viewport: Viewport = { zoom: 1, panOffset: { x: 0, y: 0 }, gridSize: 50, mapWidth: 10, mapHeight: 8, gridType: 'square' };

const WHOLE = [{ x: 3, y: 4 }, { x: 6, y: 1 }] as const;
const POINTS = { square: WHOLE, none: [{ x: 3.337, y: 4.241 }, { x: 6.5, y: 1.125 }], 'hex-rows': [{ x: 3, y: 5.191 }, { x: 5.5, y: 2.593 }], 'hex-columns': [{ x: 2.675, y: 4.5 }, { x: 6.14, y: 2.5 }] } as const;

it.each(GRID_TYPES.flatMap((gridType) => (['flat', 'alternating'] as const).map((diagonalRule) => [gridType, diagonalRule] as const)))('measures the ruler and a carried token by the same function, on a map of kind %s with %s diagonals', (gridType, diagonalRule) => {
  const [from, to] = POINTS[gridType];
  const on = map({ gridType, diagonalRule });
  const { ctx, calls } = recordingContext(document.createElement('canvas'));
  vi.mocked(gridMeasure).mockClear();

  drawRuler(ctx, { origin: from, target: to, color: 'amber', map: on }, { ...viewport, gridType });
  expect(gridMeasure).toHaveBeenCalledExactlyOnceWith(from, to, on);
  const rulerSays = calls.find((c) => c.method === 'fillText')?.args[0];

  vi.mocked(gridMeasure).mockClear();
  const carried = carriedDistance(
    { position: from, size: { width: 1, height: 1 } },
    { square: to, offset: { x: 0, y: 0 } },
    on,
  );
  expect(gridMeasure).toHaveBeenCalledExactlyOnceWith(from, to, on);
  expect(gridDistanceLabel(carried)).toBe(rulerSays);
});
