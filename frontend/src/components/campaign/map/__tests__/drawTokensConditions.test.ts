/**
 * A token's condition badges in a campaign of an installed game system show
 * the abbreviation the package gives each condition, up to four characters
 * in a badge wide enough for them. A condition the package does not list
 * shows its first two letters. Without the campaign's system, and for the
 * built-in systems, the badges are as they were.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { drawTokens, type TokenDrawState } from '../layers/drawTokens';
import type { Viewport } from '../layers/types';
import type { Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';
import { clearInstalledSystems, holdDefinition } from '@/game-systems/installedSystems';
import { NO_SYSTEM, systemEntry, type SystemEntry } from '@/game-systems/registry';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage } from '@/test/examplePackage';

interface Call { method: string; args: unknown[] }

/** How wide the recording context measures a character: a W 14 pixels, an emoji 12, any other 6. */
const charWidth = (char: string) => (char === 'W' ? 14 : /\p{Extended_Pictographic}/u.test(char) ? 12 : 6);

/** A context that records each call, and measures text by charWidth. */
function recordingContext() {
  const calls: Call[] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop === 'measureText') return (text: string) => ({ width: [...text].reduce((sum, char) => sum + charWidth(char), 0) });
      return (...args: unknown[]) => { calls.push({ method: prop, args }); };
    },
    set(target, prop: string, value) { target[prop] = value; return true; },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

/** A token 4 squares wide, with room for every badge (what a narrower one shows: drawTokensBadgeRow.test.ts). */
const token = (conditions: string[]): Token => ({
  id: 't1', name: 'Wolf', characterId: null, imageUrl: '', position: { x: 2, y: 2 }, size: { width: 4, height: 4 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions, metadata: {},
  type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null,
} as Token);

const viewport: Viewport = { zoom: 1, panOffset: { x: 0, y: 0 }, gridSize: 50, mapWidth: 10, mapHeight: 10, gridType: 'square' };

const state = (t: Token, conditionSystem?: SystemEntry): TokenDrawState => ({
  tokens: [t], tokenImages: new Map(), animatingTokens: new Map(), heldAt: {}, now: 0,
  draggedToken: null, heldDrawnAt: null, hoverTokenId: null, revealedCells: null,
  isGM: true, gmShowSpiritTokens: true, gmViewBothPlanes: false, spiritAccentColor: '#000',
  characterHpCache: {}, isOwnToken: () => false, currentTurnTokenId: null, pulsePhase: 0.5, peekTokenId: null, selectedTokenId: null,
  ...(conditionSystem ? { conditionSystem } : {}),
});

/** The badges' texts, after the token's own letter. */
function badges(t: Token, conditionSystem?: SystemEntry): unknown[] {
  const { ctx, calls } = recordingContext();
  drawTokens(ctx, state(t, conditionSystem), viewport);
  return calls.filter((c) => c.method === 'fillText').slice(1).map((c) => c.args[0]);
}

/** The badges' fillText calls, after the token's own letter. */
function badgeTextCalls(t: Token, conditionSystem?: SystemEntry): unknown[][] {
  const { ctx, calls } = recordingContext();
  drawTokens(ctx, state(t, conditionSystem), viewport);
  return calls.filter((c) => c.method === 'fillText').slice(1).map((c) => c.args);
}

/** The example package with its conditions replaced, held. */
function holdConditions(conditions: { name: string; abbreviation: string }[]): SystemEntry {
  const definition = examplePackage();
  definition.table = { ...definition.table, conditions };
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
  return systemEntry(EXAMPLE_ID);
}

/** The widths of the badges' pills, in order. */
function badgeWidths(t: Token, conditionSystem?: SystemEntry): number[] {
  const { ctx, calls } = recordingContext();
  drawTokens(ctx, state(t, conditionSystem), viewport);
  return calls.filter((c) => c.method === 'roundRect').map((c) => Number(c.args[2]));
}

beforeEach(() => clearInstalledSystems());

describe("a package campaign's condition badges", () => {
  it("show the package's abbreviations, and the first two letters for a condition it does not list", () => {
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
    expect(badges(token(['Soaked', 'rattled', 'Invisible', 'Old Mark']), systemEntry(EXAMPLE_ID))).toEqual(['SK', 'RT', 'IN', 'OL']);
  });

  it("are as for no system while the package's definition is not held", () => {
    const t = token(['Soaked', 'Invisible']);
    expect(badges(t, systemEntry(EXAMPLE_ID))).toEqual(['SO', 'IV']);
    expect(badges(t, systemEntry(EXAMPLE_ID))).toEqual(badges(t, NO_SYSTEM));
  });

  it('draw an abbreviation of up to four characters whole, in a badge wide enough for it', () => {
    const definition = examplePackage();
    definition.table = { ...definition.table, conditions: [{ name: 'Storm-tossed', abbreviation: 'STRM' }, { name: 'Soaked', abbreviation: 'SK' }] };
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition);
    const t = token(['Storm-tossed', 'Soaked']);
    expect(badges(t, systemEntry(EXAMPLE_ID))).toEqual(['STRM', 'SK']);
    const [wide, narrow] = badgeWidths(t, systemEntry(EXAMPLE_ID));
    expect(wide).toBeGreaterThanOrEqual(4 * 6);
    expect(narrow).toBe(19);
  });

  it('widen a badge at most to twice the fixed width, and squeeze its text inside', () => {
    const entry = holdConditions([{ name: 'Wavewrecked', abbreviation: 'WWWW' }]);
    const t = token(['Wavewrecked']);
    const [width] = badgeWidths(t, entry);
    expect(width).toBeGreaterThan(19);
    expect(width).toBeLessThanOrEqual(2 * 19);
    const [[text, , , maxWidth]] = badgeTextCalls(t, entry);
    expect(text).toBe('WWWW');
    expect(typeof maxWidth).toBe('number');
    expect(Number(maxWidth)).toBeLessThan(width);
  });

  it('widen a code of two characters that does not fit, such as two emoji', () => {
    const entry = holdConditions([{ name: 'Ablaze', abbreviation: '\u{1f525}\u{1f525}' }]);
    const [width] = badgeWidths(token(['Ablaze']), entry);
    expect(width).toBeGreaterThanOrEqual(2 * 12);
    expect(width).toBeLessThanOrEqual(2 * 19);
  });

  it('place each badge after the one before it, wide or not', () => {
    const entry = holdConditions([{ name: 'Storm-tossed', abbreviation: 'STRM' }, { name: 'Soaked', abbreviation: 'SK' }]);
    const { ctx, calls } = recordingContext();
    drawTokens(ctx, state(token(['Storm-tossed', 'Soaked', 'Storm-tossed', 'Soaked']), entry), viewport);
    const pills = calls.filter((c) => c.method === 'roundRect').map((c) => [Number(c.args[0]), Number(c.args[2])]);
    for (let i = 1; i < pills.length; i += 1) expect(pills[i][0]).toBeCloseTo(pills[i - 1][0] + pills[i - 1][1] + 2.5);
  });

  it('leave the built-in systems\' badges, and their widths, as they were', () => {
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
    const t = token(['Prone', 'Hunter’s Mark', 'Major Wound', 'Soaked', 'Cursed']);
    for (const system of ['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100', null]) {
      expect(badges(t, systemEntry(system))).toEqual(['PR', 'HM', 'MW', 'SO', '+1']);
      expect(badgeWidths(t, systemEntry(system))).toEqual([19, 19, 19, 19, 19]);
      // Drawn with no maximum width, as they always were.
      expect(badgeTextCalls(t, systemEntry(system)).map((args) => args.length)).toEqual([3, 3, 3, 3, 3]);
    }
    expect(badges(t)).toEqual(['PR', 'HM', 'MW', 'SO', '+1']);
  });
});

describe('the colour of a condition badge', () => {
  /** The colour each badge's pill is filled with, after the token's own drawing, in order. */
  function pillColours(t: Token, conditionSystem?: SystemEntry): string[] {
    const fills: string[] = [];
    const recorded = recordingContext();
    const ctx = new Proxy(recorded.ctx as unknown as Record<string, unknown>, {
      get(target, prop: string) {
        if (prop === 'fill') return () => { fills.push(String(target.fillStyle)); };
        return target[prop];
      },
    });
    drawTokens(ctx as unknown as CanvasRenderingContext2D, state(t, conditionSystem), viewport);
    return fills.slice(-Math.min(t.conditions.length, 5));
  }

  it('is amber for every condition, a package code that starts with "+" included, and grey for the count of those not shown', () => {
    const entry = holdConditions([{ name: 'Braced', abbreviation: '+2AC' }]);
    const amber = 'rgba(245, 158, 11, 0.96)';
    const grey = 'rgba(120, 113, 108, 0.95)';
    expect(pillColours(token(['Braced', 'Soaked']), entry)).toEqual([amber, amber]);
    expect(pillColours(token(['+2 AC', 'a', 'b', 'c', 'd', 'e']))).toEqual([amber, amber, amber, amber, grey]);
  });
});
