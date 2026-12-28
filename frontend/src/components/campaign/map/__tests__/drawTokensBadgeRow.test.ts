/**
 * A token's row of condition badges is in the lower half of the token, no
 * wider than it, at any zoom and on every kind of map, so it covers nothing of
 * the tokens around it. As many codes show as fit at the smallest size they
 * can be read at, and the rest are counted in the last badge; where not one
 * badge can be read there is none.
 */

import { describe, it, expect } from 'vitest';
import { clearInstalledSystems, holdDefinition } from '@/game-systems/installedSystems';
import { systemEntry, type SystemEntry } from '@/game-systems/registry';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage } from '@/test/examplePackage';
import { recordingContext } from '@/test/recordingCanvas';
import type { Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';
import { LINE_APART } from '@/utils/rules/hexPlaces';
import { drawTokens } from '../layers/drawTokens';
import { tokenRectPx } from '../coords';
import { viewportGrid, type Viewport } from '../layers/types';

const CELL = 50;
const CODES = ['BL', 'CH', 'DF', 'FR', 'GR', 'IN', 'PA', 'PR'];
const CONDITIONS = ['BLINDED', 'CHARMED', 'DEAFENED', 'FRIGHTENED', 'GRAPPLED', 'INCAPACITATED', 'PARALYZED', 'PRONE'];

const token = (conditions: string[], more: Partial<Token> = {}): Token => ({
  id: 't1', name: 'Wolf', characterId: null, imageUrl: null, position: { x: 2, y: 2 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions, metadata: {},
  type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null, ...more,
} as Token);

interface Badge { label: string; left: number; right: number; top: number; bottom: number; height: number }

const mapAt = (zoom: number, gridType: Viewport['gridType'] = 'none'): Viewport => ({ zoom, panOffset: { x: 0, y: 0 }, gridSize: CELL, mapWidth: 20, mapHeight: 20, gridType });

/** The badges drawn over a token, in map pixels, their outlines included. */
function badges(one: Token, zoom: number, conditionSystem?: SystemEntry, gridType?: Viewport['gridType'], tokenImages: ReadonlyMap<string, HTMLImageElement> = new Map()): Badge[] {
  const { ctx, calls } = recordingContext(document.createElement('canvas'));
  ctx.measureText = (text: string) => ({ width: text.length * 6 / Math.min(zoom, 1) }) as TextMetrics;
  drawTokens(ctx, {
    tokens: [one], tokenImages, animatingTokens: new Map(), heldAt: {}, now: 0, draggedToken: null, heldDrawnAt: null,
    hoverTokenId: null, revealedCells: null, isGM: false, gmShowSpiritTokens: false, gmViewBothPlanes: false, spiritAccentColor: '#000',
    characterHpCache: {}, isOwnToken: () => false, currentTurnTokenId: null, pulsePhase: 0.5, peekTokenId: null, selectedTokenId: null, conditionSystem,
  }, mapAt(zoom, gridType));
  const outline = Number(ctx.lineWidth) / 2;
  // A picture is cut to its own rounded corners; a token without one writes its letter.
  const pills = calls.filter(({ method }) => method === 'roundRect').slice(tokenImages.size).map(({ args }) => args.map(Number));
  const labels = calls.filter(({ method }) => method === 'fillText').slice(1 - tokenImages.size).map(({ args }) => String(args[0]));
  expect(labels).toHaveLength(pills.length);
  return pills.map(([x, y, width, height], i) => ({ label: labels[i], left: x - outline, right: x + width + outline, top: y - outline, bottom: y + height + outline, height }));
}
const said = (row: Badge[]) => row.map(({ label }) => label);

describe("a token's row of condition badges", () => {
  it.each([0.1, 0.3, 0.5, 0.75, 1, 1.5, 2, 4])('is within the lower half of the token at %s zoom, whatever its size and however many conditions it has', (zoom) => {
    for (const [width, height, displayMode] of [[1, 1, 'pog'], [2, 2, 'pog'], [3, 1, 'full-art'], [3, 1, 'top-down'], [0.5, 0.5, 'pog']] as const) {
      const across = (displayMode === 'full-art' ? width : Math.min(width, height)) * CELL;
      const middle = (2 + width / 2) * CELL;
      const foot = 18 * CELL - (displayMode === 'full-art' ? 0 : height * CELL / 2 - across / 2);
      for (let count = 1; count <= CONDITIONS.length; count += 1) {
        const row = badges(token(CONDITIONS.slice(0, count), { size: { width, height }, displayMode }), zoom);
        const what = `${count} on ${width} by ${height}, ${displayMode}`;
        // One badge at eight tenths of its size, its outline on it, is 11.2 screen pixels: half of 22.4.
        if (Math.min(width, height) * CELL * zoom < 22.4) {
          expect(row, what).toEqual([]);
          continue;
        }
        expect(row[0].left, what).toBeGreaterThanOrEqual(middle - across / 2 - 1e-6);
        expect(row[row.length - 1].right, what).toBeLessThanOrEqual(middle + across / 2 + 1e-6);
        expect(row[0].bottom, what).toBeLessThanOrEqual(foot + 1e-6);
        expect(row[0].top, what).toBeGreaterThanOrEqual(foot - Math.min(width, height) * CELL / 2 - 1e-6);
        // Every condition is shown or counted.
        const codes = said(row).filter((label) => !label.startsWith('+'));
        expect(codes, what).toEqual(CODES.slice(0, codes.length));
        const counted = said(row).filter((label) => label.startsWith('+'));
        expect(counted, what).toEqual(codes.length === count ? [] : [`+${count - codes.length}`]);
        // Badges side by side are never smaller than nine tenths of 13 screen pixels high, nor one alone than eight.
        expect(row[0].height * zoom, what).toBeGreaterThanOrEqual((row.length > 1 ? 11.7 : 10.4) - 1e-6);
      }
    }
  });

  it.each([
    [0.3, 1, []],
    [0.3, 5, []],
    [0.44, 1, []],
    [0.5, 1, ['BL']],
    [0.5, 5, ['+5']],
    [0.6, 2, ['+2']],
    [0.75, 2, ['BL', 'CH']],
    [0.75, 3, ['BL', '+2']],
    [1, 3, ['BL', '+2']],
    [1, 2, ['BL', 'CH']],
    [1, 5, ['BL', '+4']],
    [1.5, 5, ['BL', 'CH', 'DF', '+2']],
    [2, 4, ['BL', 'CH', 'DF', 'FR']],
    [2.2, 5, ['BL', 'CH', 'DF', 'FR', '+1']],
  ])('at %s zoom shows, of %s on a square of 50 pixels, %j', (zoom, count, row) => {
    expect(said(badges(token(CONDITIONS.slice(0, count)), zoom))).toEqual(row);
  });

  it('squeezes a wide code of a package into the token too, and counts it where a badge beside it leaves no room', () => {
    const definition = examplePackage();
    definition.table = { ...definition.table, conditions: [{ name: 'Storm-tossed', abbreviation: 'STRM' }, { name: 'Soaked', abbreviation: 'SK' }] };
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
    const entry = systemEntry(EXAMPLE_ID);
    for (const zoom of [1, 2]) {
      const [only, ...others] = badges(token(['Storm-tossed']), zoom, entry);
      expect(others).toEqual([]);
      expect(only.label).toBe('STRM');
      expect(only.left).toBeGreaterThanOrEqual(2 * CELL - 1e-6);
      expect(only.right).toBeLessThanOrEqual(3 * CELL + 1e-6);
    }
    // Alone too, where there is room to read a count and none to read the code.
    expect(said(badges(token(['Storm-tossed']), 0.5, entry))).toEqual(['+1']);
    expect(said(badges(token(['Storm-tossed', 'Soaked']), 0.75, entry))).toEqual(['+2']);
    expect(said(badges(token(['Storm-tossed', 'Soaked']), 1, entry))).toEqual(['STRM', 'SK']);
    expect(said(badges(token(['Storm-tossed', 'Soaked']), 2, entry))).toEqual(['STRM', 'SK']);
    clearInstalledSystems();
  });

  it.each([1, 1.5, 2, 4])('has each badge at its full size at %s zoom where the token has room for them', (zoom) => {
    const row = badges(token(CONDITIONS.slice(0, 5), { size: { width: 3, height: 3 } }), zoom);
    expect(said(row)).toEqual(['BL', 'CH', 'DF', 'FR', '+1']);
    expect(row.map(({ left, right, height }) => [right - left - 1, height])).toEqual(Array(5).fill([19, 13]));
    // Two of them have room on one square.
    expect(badges(token(CONDITIONS.slice(0, 2)), zoom).map(({ height }) => height)).toEqual([13, 13]);
  });
});

/** Whether two rows are over any of the same map. */
const meet = (a: Badge[], b: Badge[]): boolean => a.some((one) => b.some((other) =>
  one.left < other.right - 1e-6 && other.left < one.right - 1e-6 && one.top < other.bottom - 1e-6 && other.top < one.bottom - 1e-6));

// How far across and up from a token the ones on the cells that touch its own are.
const AROUND: [NonNullable<Viewport['gridType']>, [number, number][]][] = [
  ['square', [[1, 0], [0, 1], [1, 1], [-1, 1]]],
  ['hex-rows', [[1, 0], [0.5, LINE_APART], [-0.5, LINE_APART]]],
  ['hex-columns', [[0, 1], [LINE_APART, 0.5], [LINE_APART, -0.5]]],
  ['none', [[1, 0], [0, 1], [1, 0.5], [0.5, 1]]],
];

describe('the badge rows of tokens side by side', () => {
  it.each(AROUND)('stay on their own tokens and apart on %s', (gridType, around) => {
    for (const zoom of [0.5, 0.6, 0.75, 1, 1.5, 2]) {
      for (const count of [1, 2, 3, 5]) {
        const at = (x: number, y: number) => badges(token(CONDITIONS.slice(0, count), { position: { x, y } }), zoom, undefined, gridType);
        const row = at(4, 6);
        const { x, y, w, h } = tokenRectPx(viewportGrid(mapAt(zoom, gridType)), { x: 4, y: 6 }, { width: 1, height: 1 });
        const what = `${count} at ${zoom}`;
        for (const { left, right, top, bottom } of row) {
          expect(left, what).toBeGreaterThanOrEqual(x);
          expect(right, what).toBeLessThanOrEqual(x + w);
          expect(top, what).toBeGreaterThanOrEqual(y + h / 2 - 1e-6);
          expect(bottom, what).toBeLessThanOrEqual(y + h + 1e-6);
        }
        for (const [across, up] of around) expect(meet(row, at(4 + across, 6 + up)), `${what}, one ${across} across and ${up} up`).toBe(false);
      }
    }
  });

  // At 75% the last badge of one row was as near to the next token's first as to its own.
  it('are farther from each other than the badges in one of them', () => {
    for (const zoom of [0.6, 0.75, 1, 2]) {
      const [left, right] = [2, 3].map((x) => badges(token(CONDITIONS.slice(0, 2), { position: { x, y: 2 } }), zoom, undefined, 'square'));
      const between = (right[0].left - left[left.length - 1].right) * zoom;
      expect(between, `${zoom}`).toBeGreaterThanOrEqual(3.5);
      if (left.length > 1) expect(between, `${zoom}`).toBeGreaterThanOrEqual(2 * (left[1].left - left[0].right) * zoom);
    }
  });

  it('keep to a large token just below the ones whose feet reach into it', () => {
    for (const zoom of [0.3, 0.6, 0.75]) {
      const large = badges(token(CONDITIONS.slice(0, 5), { position: { x: 4, y: 4 }, size: { width: 2, height: 2 } }), zoom, undefined, 'hex-rows');
      for (const x of [4, 5]) expect(meet(large, badges(token(CONDITIONS.slice(0, 2), { position: { x, y: 5 + LINE_APART } }), zoom, undefined, 'hex-rows'))).toBe(false);
    }
  });

  // Its own box lies beside the picture once it is turned.
  it('keep to the middle of a long picture that is turned, over the picture whichever way it faces', () => {
    const images = new Map([['t1', document.createElement('img')]]);
    const long = (rotation: number) => badges(token(CONDITIONS.slice(0, 5), { size: { width: 5, height: 1 }, position: { x: 4, y: 6 }, displayMode: 'full-art', imageUrl: '/a.png', rotation }), 1, undefined, 'square', images);
    expect(said(long(0))).toEqual(['BL', 'CH', 'DF', 'FR', '+1']);
    for (const rotation of [90, 270]) {
      const row = long(rotation);
      expect(said(row)).toEqual(['BL', '+4']);
      expect(row[0].left).toBeGreaterThanOrEqual(6 * CELL);
      expect(row[row.length - 1].right).toBeLessThanOrEqual(7 * CELL);
    }
  });
});
