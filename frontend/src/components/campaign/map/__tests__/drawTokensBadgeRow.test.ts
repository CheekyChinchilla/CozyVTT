/**
 * A token's row of condition badges is never wider than the token, at any
 * zoom, so it covers nothing of the tokens to its left and right or above
 * those. As many codes show as fit at the smallest size they can be read at,
 * and the rest are counted in the last badge.
 */

import { describe, it, expect } from 'vitest';
import { clearInstalledSystems, holdDefinition } from '@/game-systems/installedSystems';
import { systemEntry, type SystemEntry } from '@/game-systems/registry';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage } from '@/test/examplePackage';
import { recordingContext } from '@/test/recordingCanvas';
import type { Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';
import { drawTokens } from '../layers/drawTokens';

const CELL = 50;
const CODES = ['BL', 'CH', 'DF', 'FR', 'GR', 'IN', 'PA', 'PR'];
const CONDITIONS = ['BLINDED', 'CHARMED', 'DEAFENED', 'FRIGHTENED', 'GRAPPLED', 'INCAPACITATED', 'PARALYZED', 'PRONE'];

const token = (conditions: string[], more: Partial<Token> = {}): Token => ({
  id: 't1', name: 'Wolf', characterId: null, imageUrl: null, position: { x: 2, y: 2 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions, metadata: {},
  type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null, ...more,
} as Token);

interface Badge { label: string; left: number; right: number; height: number }

/** The badges drawn over a token, in map pixels, their outlines included. */
function badges(one: Token, zoom: number, conditionSystem?: SystemEntry): Badge[] {
  const { ctx, calls } = recordingContext(document.createElement('canvas'));
  ctx.measureText = (text: string) => ({ width: text.length * 6 / Math.min(zoom, 1) }) as TextMetrics;
  drawTokens(ctx, {
    tokens: [one], tokenImages: new Map(), animatingTokens: new Map(), heldAt: {}, now: 0, draggedToken: null, heldDrawnAt: null,
    hoverTokenId: null, revealedCells: null, isGM: false, gmShowSpiritTokens: false, gmViewBothPlanes: false, spiritAccentColor: '#000',
    characterHpCache: {}, isOwnToken: () => false, currentTurnTokenId: null, pulsePhase: 0.5, peekTokenId: null, selectedTokenId: null, conditionSystem,
  }, { zoom, panOffset: { x: 0, y: 0 }, gridSize: CELL, mapWidth: 20, mapHeight: 20, gridType: 'none' });
  const outline = Number(ctx.lineWidth) / 2;
  const pills = calls.filter(({ method }) => method === 'roundRect').map(({ args }) => args.map(Number));
  const labels = calls.filter(({ method }) => method === 'fillText').slice(1).map(({ args }) => String(args[0]));
  expect(labels).toHaveLength(pills.length);
  return pills.map(([x, , width, height], i) => ({ label: labels[i], left: x - outline, right: x + width + outline, height }));
}
const said = (row: Badge[]) => row.map(({ label }) => label);

describe("a token's row of condition badges", () => {
  it.each([0.1, 0.3, 0.5, 1, 1.5, 2, 4])('is within the token at %s zoom, whatever its size and however many conditions it has', (zoom) => {
    for (const [width, height, displayMode] of [[1, 1, 'pog'], [2, 2, 'pog'], [3, 1, 'full-art'], [3, 1, 'top-down'], [0.5, 0.5, 'pog']] as const) {
      const across = (displayMode === 'full-art' ? width : Math.min(width, height)) * CELL;
      const middle = (2 + width / 2) * CELL;
      for (let count = 1; count <= CONDITIONS.length; count += 1) {
        const row = badges(token(CONDITIONS.slice(0, count), { size: { width, height }, displayMode }), zoom);
        const what = `${count} on ${width} by ${height}, ${displayMode}`;
        expect(row[0].left, what).toBeGreaterThanOrEqual(middle - across / 2 - 1e-6);
        expect(row[row.length - 1].right, what).toBeLessThanOrEqual(middle + across / 2 + 1e-6);
        // Every condition is shown or counted.
        const codes = said(row).filter((label) => !label.startsWith('+'));
        expect(codes, what).toEqual(CODES.slice(0, codes.length));
        const counted = said(row).filter((label) => label.startsWith('+'));
        expect(counted, what).toEqual(codes.length === count ? [] : [`+${count - codes.length}`]);
        // Badges side by side are never smaller than nine tenths of 13 screen pixels high; one alone may be.
        if (row.length > 1) expect(row[0].height * zoom, what).toBeGreaterThanOrEqual(11.7 - 1e-6);
      }
    }
  });

  it.each([
    [0.3, 1, ['BL']],
    [0.3, 5, ['+5']],
    [0.6, 2, ['+2']],
    [0.75, 2, ['BL', 'CH']],
    [0.75, 3, ['BL', '+2']],
    [1, 3, ['BL', '+2']],
    [1, 2, ['BL', 'CH']],
    [1, 5, ['BL', '+4']],
    [1.5, 5, ['BL', 'CH', '+3']],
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
    for (const zoom of [0.3, 1, 2]) {
      const [only, ...others] = badges(token(['Storm-tossed']), zoom, entry);
      expect(others).toEqual([]);
      expect(only.label).toBe('STRM');
      expect(only.left).toBeGreaterThanOrEqual(2 * CELL - 1e-6);
      expect(only.right).toBeLessThanOrEqual(3 * CELL + 1e-6);
    }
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
