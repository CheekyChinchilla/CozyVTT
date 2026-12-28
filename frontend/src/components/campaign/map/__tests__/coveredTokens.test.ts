/**
 * A token under a whole picture (Full Art) is not drawn for a player: its ring,
 * bar, badges or rim, reaching out from under the picture, said that a creature
 * was there. The GM is shown it as before.
 */

import { describe, it, expect } from 'vitest';
import type { Token } from '@/types';
import { TokenDisposition, TokenLayer, TokenType } from '@/types';
import { recordDrawing, recordingContext, type Call } from '@/test/recordingCanvas';
import { tokenSentTo } from '@/utils/tokenMask';
import { tokensShown } from '../tokenHitTest';
import { drawTokens, type TokenDrawState } from '../layers/drawTokens';
import { drawTokensOverFog } from '../layers/drawTokensOverFog';
import type { Viewport } from '../layers/types';

const drawing = recordDrawing();

const COLS = 12;
const ROWS = 12;
const viewport: Viewport = { zoom: 1, panOffset: { x: 0, y: 0 }, gridSize: 50, mapWidth: COLS, mapHeight: ROWS, gridType: 'square' };

/** A hostile creature of 3 squares by 3 whose letter is its id, with everything a token can have drawn. */
const creature = (id: string, x: number, y: number, more: Partial<Token> = {}): Token => ({
  id, characterId: null, name: id, imageUrl: null, position: { x, y }, size: { width: 3, height: 3 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: ['POISONED'], metadata: {},
  type: TokenType.NPC, disposition: TokenDisposition.HOSTILE, hp: { current: 3, max: 10, temp: 0 }, showHpBar: true, ...more,
} as Token);

/** A token drawn as its whole picture, with nothing else drawn on it. */
const picture = (id: string, x: number, y: number, more: Partial<Token> = {}): Token =>
  creature(id, x, y, { displayMode: 'full-art', imageUrl: `/${id}.png`, conditions: [], disposition: null, hp: null, ...more });

const stateOf = (tokens: Token[], more: Partial<TokenDrawState> = {}): TokenDrawState => ({
  tokens, tokenImages: new Map(tokens.filter(({ imageUrl }) => imageUrl).map(({ id }) => [id, document.createElement('img')])),
  animatingTokens: new Map(), heldAt: {}, now: 1000, draggedToken: null, heldDrawnAt: null, hoverTokenId: null, revealedCells: null, isGM: false,
  gmShowSpiritTokens: false, gmViewBothPlanes: false, spiritAccentColor: '#9370DB', characterHpCache: {},
  isOwnToken: () => false, currentTurnTokenId: null, pulsePhase: 0.5, peekTokenId: null, selectedTokenId: null, ...more,
});

function draw(tokens: Token[], more: Partial<TokenDrawState> = {}): Call[] {
  const { ctx, calls } = recordingContext(document.createElement('canvas'));
  drawTokens(ctx, stateOf(tokens, more), viewport);
  return calls;
}
const letters = (calls: Call[]) => calls.filter(({ method }) => method === 'fillText').map(({ args }) => args[0]);
/** The ids a pointer can find, as the map picks them. */
const found = (tokens: Token[], more: Partial<TokenDrawState> = {}) => {
  const state = stateOf(tokens, more);
  return tokensShown(tokens, { ...state, mapWidth: COLS, mapHeight: ROWS }, state.tokenImages).map(({ id }) => id);
};

/** One square off the picture, so a column of the creature is beside it. */
const under = creature('A', 5, 4);
const over = picture('B', 4, 4);
/** Everything that marks a token besides what it is. */
const marked = { hoverTokenId: 'A', currentTurnTokenId: 'A', peekTokenId: 'A', selectedTokenId: 'A' };

describe('a creature whose middle is under a Full Art picture', () => {
  it('leaves nothing on a player\'s map, whatever is drawn on it, and cannot be pointed at', () => {
    expect(draw([under, over], marked)).toEqual(draw([over]));
    expect(found([under, over])).toEqual(['B']);
  });

  it('is drawn for the GM with all it has', () => {
    const calls = draw([under, over], { ...marked, isGM: true });
    expect(letters(calls)).toEqual(['A', 'PO']);
    expect(calls.length).toBeGreaterThan(draw([over], { isGM: true }).length + 20);
    expect(found([under, over], { isGM: true })).toEqual(['A', 'B']);
  });

  it('is drawn for the player whose own it is', () => {
    const own = { isOwnToken: ({ id }: Token) => id === 'A' };
    expect(letters(draw([under, over], own))).toEqual(['A', 'PO']);
    expect(found([under, over], own)).toEqual(['A', 'B']);
  });

  it('is drawn where it is larger than the picture, as a mount under its rider is', () => {
    const rider = picture('B', 5, 5, { size: { width: 2, height: 2 } });
    expect(letters(draw([creature('A', 4, 4), rider]))).toEqual(['A', 'PO']);
    expect(found([creature('A', 4, 4), rider])).toEqual(['A', 'B']);
  });

  it.each([
    ['whose picture has not loaded, so a letter in a circle is there', over, { tokenImages: new Map() }],
    ['in a circle', { ...over, displayMode: 'pog' as const }, {}],
    ['at zero hit points, which is faded: it may stand on that body', { ...over, hp: { current: 0, max: 9, temp: 0 } }, {}],
    ['carried off its square', over, { draggedToken: over, heldDrawnAt: { x: 9, y: 9 } }],
    ['someone else is carrying off it', over, { heldAt: { B: { x: 9, y: 9 } } }],
  ])('is drawn under a token %s', (_what, other, more) => {
    expect(letters(draw([under, other], more))).toEqual(expect.arrayContaining(['A', 'PO']));
  });

  // The GM's page has the picture at zero and faded. The player's is not sent
  // the hit points, and a picture that hid nobody would say what they are.
  it('is hidden by a fallen picture whose hit points the player is not sent, as by one that stands', () => {
    const fallen = tokenSentTo({ ...over, hp: { current: 0, max: 9, temp: 0 }, showHpBar: false }, false);
    expect(fallen.hp).toBeUndefined();
    expect(draw([under, fallen])).toEqual(draw([over]));
    expect(found([under, fallen])).toEqual(['B']);
  });

  it.each(['{"x":null,"y":4}', '{}', 'null'])('is not one with no place on the map, which stays among those shown (%s)', (position) => {
    const lost = { ...under, position: JSON.parse(position) };
    expect(found([lost, over])).toEqual(['A', 'B']);
    expect(found([over, lost], { isGM: true })).toEqual(['B', 'A']);
  });

  it('is drawn over a picture put on the map before it, and beside one', () => {
    expect(letters(draw([over, under]))).toEqual(['A', 'PO']);
    expect(letters(draw([creature('A', 7, 4), over]))).toEqual(['A', 'PO']);
  });

  it('is found by the turn of the picture: on end, a long one covers other squares', () => {
    const long = (rotation: number) => picture('B', 3, 5, { size: { width: 5, height: 1 }, rotation });
    const small = creature('A', 5, 7, { size: { width: 1, height: 1 } });
    expect(letters(draw([small, long(0)]))).toEqual(['A', 'PO']);
    expect(draw([small, long(90)])).toEqual(draw([long(90)]));
    expect(found([small, long(90)])).toEqual(['B']);
  });

  // The picture between them is hidden itself, and leaves the ground clear.
  it('is drawn where the picture over it is under another that does not reach it', () => {
    const [middle, top] = [picture('B', 4, 4), picture('C', 2.5, 4)];
    expect(found([creature('A', 5.5, 4), middle])).toEqual(['B']);
    expect(found([creature('A', 5.5, 4), middle, top])).toEqual(['A', 'C']);
  });

  it('is not one the player\'s fog hides: a picture not shown covers nothing', () => {
    const cell = (x: number, y: number) => (ROWS - 1 - y) * COLS + x;
    // The middle of the creature is in the square at 6, 5, and the picture's at 5, 5.
    expect(letters(draw([under, over], { revealedCells: new Set([cell(6, 5)]) }))).toEqual(['A', 'PO']);
  });
});

describe('over a player\'s fog', () => {
  const cell = (x: number, y: number) => (ROWS - 1 - y) * COLS + x;

  // The picture is on clear ground whole, so this layer does not draw it.
  it('a covered creature that reaches into the fog is not drawn, though the picture is not drawn there either', () => {
    const revealed = new Set([4, 5, 6].flatMap((x) => [4, 5, 6].map((y) => cell(x, y))));
    const canvas = document.createElement('canvas');
    const overFog = (tokens: Token[], more: Partial<TokenDrawState> = {}) => {
      const scratch = { current: null as HTMLCanvasElement | null };
      const ids = drawTokensOverFog(canvas.getContext('2d')!, {
        tokens: stateOf(tokens, { revealedCells: revealed, ...more }), exemptCells: new Set(), revealOpacity: new Map(), coverage: null, scratch, dpr: 1,
      }, viewport);
      return { ids: [...ids], letters: scratch.current ? letters(drawing.take(scratch.current)) : [] };
    };
    expect(overFog([under])).toEqual({ ids: ['A'], letters: ['A', 'PO'] });
    expect(overFog([under, over])).toEqual({ ids: [], letters: [] });
    expect(overFog([under, over], { isOwnToken: ({ id }) => id === 'A' })).toEqual({ ids: ['A'], letters: ['A', 'PO'] });
  });
});
