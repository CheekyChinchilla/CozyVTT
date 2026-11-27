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

/** A context that records each call, and measures text at 6 pixels a character. */
function recordingContext() {
  const calls: Call[] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop === 'measureText') return (text: string) => ({ width: [...text].length * 6 });
      return (...args: unknown[]) => { calls.push({ method: prop, args }); };
    },
    set(target, prop: string, value) { target[prop] = value; return true; },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

const token = (conditions: string[]): Token => ({
  id: 't1', name: 'Wolf', characterId: null, imageUrl: '', position: { x: 2, y: 2 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions, metadata: {},
  type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null,
} as Token);

const viewport: Viewport = { zoom: 1, panOffset: { x: 0, y: 0 }, gridSize: 50, mapWidth: 10, mapHeight: 10 };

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

  it('leave the built-in systems\' badges, and their widths, as they were', () => {
    holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
    const t = token(['Prone', 'Hunter’s Mark', 'Major Wound', 'Soaked', 'Cursed']);
    for (const system of ['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100', null]) {
      expect(badges(t, systemEntry(system))).toEqual(['PR', 'HM', 'MW', 'SO', '+1']);
      expect(badgeWidths(t, systemEntry(system))).toEqual([19, 19, 19, 19, 19]);
    }
    expect(badges(t)).toEqual(['PR', 'HM', 'MW', 'SO', '+1']);
  });
});
