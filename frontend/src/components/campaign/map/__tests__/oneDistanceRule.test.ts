/**
 * The ruler and a carried token's readout measure by one function,
 * gridMeasure in utils/geometry.ts, so the two never disagree about a
 * distance: the same squares, on the same map, come to the same words.
 */

import { describe, it, expect, vi } from 'vitest';
import type { Position } from '@/types';
import { GRID_TYPES, HEX_GRID_TYPES, type HexLayout } from '@/utils/rules/mapGrid';
import { droppedPosition, mapCells, measuredAt, measuredFrom, middleOf } from '../coords';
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

describe('on a map of hexes', () => {
  const size = (side: number) => ({ width: side, height: side });
  /** The places a token this wide has about the middle of a map, each once. */
  function places(gridType: HexLayout, side: number): Position[] {
    const cells = mapCells(map({ gridType, width: 20, height: 15 }));
    const found = new Map<string, Position>();
    for (let x = 6; x <= 14; x += 0.2) {
      for (let y = 4; y <= 11; y += 0.2) {
        const at = droppedPosition(cells, { x, y }, size(side));
        found.set(`${at.x},${at.y}`, at);
      }
    }
    return [...found.values()];
  }
  /** What the two say of a token taken from one place to another by its middle: the ruler from the hex it is counted from to the one it is counted from there. */
  function both(gridType: HexLayout, side: number, from: Position, to: Position): { ruler: number; carried: number } {
    const on = map({ gridType, width: 20, height: 15 });
    const cells = mapCells(on);
    const token = { position: from, size: size(side) };
    const [start, end] = [measuredFrom(cells, token), measuredFrom(cells, { ...token, position: to })];
    const middle = middleOf({ ...token, position: to });
    if (!start || !end || !middle) throw new Error('a token with no place');
    const ruler = gridMeasure(start, measuredAt(cells, end), on);
    const carried = carriedDistance(token, { square: middle, offset: { x: side / 2, y: side / 2 } }, on);
    return { ruler: ruler.hexes ?? NaN, carried: carried.hexes ?? NaN };
  }

  it.each(HEX_GRID_TYPES.flatMap((type) => [1, 3].map((side) => [type, side] as const)))('says the same of a token that stands on a hex: %s, %i wide', (type, side) => {
    const all = places(type, side);
    const wrong = all.flatMap((from, i) => {
      const to = all[(i * 17 + 5) % all.length];
      const { ruler, carried } = both(type, side, from, to);
      return ruler === carried ? [] : [`${JSON.stringify(from)} to ${JSON.stringify(to)}: ${ruler} and ${carried}`];
    });
    expect(all.length).toBeGreaterThan(40);
    expect(wrong).toEqual([]);
  });

  // It stands on a corner. The ruler goes from the lowest of its three hexes, as on squares from its lowest left one.
  it.each(HEX_GRID_TYPES)('may differ by one for a token two wide, and the carried one is never 0 for a move (%s)', (type) => {
    const all = places(type, 2);
    const from = droppedPosition(mapCells(map({ gridType: type, width: 20, height: 15 })), { x: 10, y: 7.5 }, size(2));
    const said = new Map<string, { carried: Set<number>; ruler: Set<number> }>();
    for (const to of all) {
      const far = Math.hypot(to.x - from.x, to.y - from.y).toFixed(2);
      if (Number(far) > 2.01) continue;
      const { ruler, carried } = both(type, 2, from, to);
      const at = said.get(far) ?? { carried: new Set(), ruler: new Set() };
      at.carried.add(carried);
      at.ruler.add(ruler);
      said.set(far, at);
    }
    const sorted = (of: Set<number>) => [...of].sort();
    expect(Object.fromEntries([...said].map(([far, { carried, ruler }]) => [far, { carried: sorted(carried), ruler: sorted(ruler) }]))).toEqual({
      '0.00': { carried: [0], ruler: [0] },
      '0.58': { carried: [1], ruler: [0, 1] },
      '1.00': { carried: [1], ruler: [1] },
      '1.15': { carried: [1], ruler: [1, 2] },
      '1.53': { carried: [2], ruler: [1, 2] },
      '1.73': { carried: [2], ruler: [2] },
      '2.00': { carried: [2], ruler: [2] },
    });
  });
});
