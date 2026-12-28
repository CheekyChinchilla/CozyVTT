/**
 * A token whose centre is on ground a player has been shown is drawn in full,
 * over the fog of the squares beside it that it reaches into. The fog there
 * stays whole: the token alone is drawn on it. A token the player is not
 * shown, and one carried or on its way through the fog, stays under it.
 */

import { describe, it, expect, vi } from 'vitest';
import type { Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';
import { recordDrawing, type Call } from '@/test/recordingCanvas';
import { drawTokensOverFog, type TokensOverFogState } from '../layers/drawTokensOverFog';
import type { TokenDrawState } from '../layers/drawTokens';
import type { Viewport } from '../layers/types';

const drawing = recordDrawing();

/** 6 squares by 4, of 50 pixels. */
const COLS = 6;
const ROWS = 4;
const viewport: Viewport = { zoom: 1, panOffset: { x: 0, y: 0 }, gridSize: 50, mapWidth: COLS, mapHeight: ROWS, gridType: 'none' };
const onSquares: Viewport = { ...viewport, gridType: 'square' };
/** The fog square at a column, and a row counted from the bottom as positions are. */
const cell = (x: number, y: number) => (ROWS - 1 - y) * COLS + x;

function token(id: string, x: number, y: number, more: Partial<Token> = {}): Token {
  return {
    id, characterId: null, name: id, imageUrl: null, position: { x, y }, size: { width: 1, height: 1 },
    layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
    type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, ...more,
  } as Token;
}

const tokensState = (more: Partial<TokenDrawState>): TokenDrawState => ({
  tokens: [], tokenImages: new Map(), animatingTokens: new Map(), heldAt: {}, now: 1000,
  draggedToken: null, heldDrawnAt: null, hoverTokenId: null, revealedCells: new Set(), isGM: false,
  gmShowSpiritTokens: false, gmViewBothPlanes: false, spiritAccentColor: '#9370DB', characterHpCache: {},
  isOwnToken: () => false, currentTurnTokenId: null, pulsePhase: 0.5, peekTokenId: null, selectedTokenId: null,
  ...more,
});

/** Draws over the fog, and gives the ids drawn and the calls on the overlay and on the scratch canvas. */
function over(tokens: Partial<TokenDrawState>, more: Partial<TokensOverFogState> = {}, view = viewport) {
  const canvas = document.createElement('canvas');
  const scratch = { current: null as HTMLCanvasElement | null };
  const drawnIds = drawTokensOverFog(canvas.getContext('2d')!, {
    tokens: tokensState(tokens), exemptCells: new Set(), revealOpacity: new Map(), coverage: null, scratch, dpr: 1, ...more,
  }, view);
  return {
    ids: [...drawnIds],
    overlay: drawing.take(canvas),
    scratch: scratch.current ? drawing.take(scratch.current) : [],
    canvas: scratch.current,
  };
}
const letters = (calls: Call[]) => calls.filter((c) => c.method === 'fillText').map((c) => c.args[0]);
const args = (calls: Call[], method: string) => calls.filter((c) => c.method === method).map((c) => c.args);
/** The squares a picture is kept to: the rectangles of its first clip. */
const keptTo = (calls: Call[]) => args(calls.slice(0, calls.findIndex((c) => c.method === 'clip')), 'rect');
/** The pictures made one after another on the scratch canvas, each from its clear on. */
function pictures(calls: Call[]): Call[][] {
  const made: Call[][] = [];
  for (const call of calls) {
    if (call.method === 'clearRect') made.push([]);
    if (made.length > 0) made[made.length - 1].push(call);
  }
  return made;
}

describe('a token whose centre is on revealed ground', () => {
  it('is drawn over the fog of the square it reaches into, and nowhere else', () => {
    // From 1.4 to 2.4 across, its centre at 1.9 in square 1; square 2 is hidden.
    const drawn = over({ tokens: [token('wolf', 1.4, 1)], revealedCells: new Set([cell(1, 1)]) });
    expect(drawn.ids).toEqual(['wolf']);
    expect(letters(drawn.scratch)).toEqual(['W']);
    // What is kept is the hidden squares about it, and never the square it
    // stands on.
    const kept = keptTo(drawn.scratch);
    expect(kept).toContainEqual([100, 100, 50, 50]);
    expect(kept).not.toContainEqual([50, 100, 50, 50]);
    // The overlay is given that picture and nothing is taken out of its fog.
    expect(args(drawn.overlay, 'drawImage')).toEqual([[drawn.canvas, 0, 0]]);
    expect(drawn.overlay.some((c) => c.method === 'clearRect')).toBe(false);
  });

  it('is left to the token layer when nothing of it is on a hidden square', () => {
    const whole = over({ tokens: [token('wolf', 1, 1)], revealedCells: new Set([cell(1, 1)]) }, {}, onSquares);
    expect(whole).toMatchObject({ ids: [], overlay: [], canvas: null });
    const between = over({ tokens: [token('wolf', 1.4, 1)], revealedCells: new Set([cell(1, 1), cell(2, 1)]) });
    expect(between).toMatchObject({ ids: [], overlay: [], canvas: null });
  });

  it('is drawn in full on a map of squares too, when it covers more than one', () => {
    const ogre = token('ogre', 1, 1, { size: { width: 2, height: 2 } });
    expect(over({ tokens: [ogre], revealedCells: new Set([cell(1, 1)]) }, {}, onSquares).ids).toEqual(['ogre']);
  });

  it('is drawn beside another one, the later one on top', () => {
    const drawn = over({
      tokens: [token('wolf', 1.4, 1), token('bear', 1.4, 1.2), token('ox', 4, 3)],
      revealedCells: new Set([cell(1, 1), cell(4, 3)]),
    });
    expect(letters(drawn.scratch)).toEqual(['W', 'B']);
  });

  // Stood on end, a picture 1 square by 3 reaches the square to its left and
  // the one to its right: the wolf wholly under it stays under it there too.
  // The player's own, which a picture over it does not hide from them.
  it.each([90, 270])('is drawn under a long picture turned %s degrees over it, marks and all', (rotation) => {
    const wolf = token('wolf', 1.4, 1, { conditions: ['POISONED'], hp: { current: 3, max: 10, temp: 0 }, showHpBar: true });
    const banner = token('banner', 1, 0, { size: { width: 1, height: 3 }, displayMode: 'full-art', imageUrl: '/banner.png', rotation });
    const drawn = over({
      tokens: [wolf, banner], tokenImages: new Map([['banner', document.createElement('img')]]),
      isOwnToken: ({ id }) => id === 'wolf',
      revealedCells: new Set([cell(1, 0), cell(1, 1), cell(1, 2)]),
    });
    expect(drawn.ids).toEqual(['wolf', 'banner']);
    const order = drawn.scratch.flatMap(({ method, args: [first, , , height] }) =>
      (method === 'drawImage' ? ['picture'] : method === 'fillText' ? [first] : method === 'roundRect' && height === 5 ? ['bar'] : []));
    expect(order).toEqual(['W', 'PO', 'bar', 'bar', 'picture']);
    // The hidden squares beside it, which its own square's box has none of.
    expect(keptTo(drawn.scratch)).toEqual(expect.arrayContaining([[0, 100, 50, 50], [100, 100, 50, 50]]));
  });

  it('reads the player’s own token by the square it stands on, revealed or not', () => {
    const mine = token('aldra', 1.4, 1);
    const own = { tokens: [mine], isOwnToken: (t: Token) => t.id === 'aldra' };
    expect(over(own, { exemptCells: new Set([cell(1, 1)]) }).ids).toEqual(['aldra']);
  });
});

describe('a token under the fog', () => {
  const near = new Set([cell(1, 1)]);

  it('stays under it when its centre is on a hidden square, whatever of it is on a revealed one', () => {
    // Its centre is at 2.1, in square 2; its left part is on square 1.
    expect(over({ tokens: [token('wolf', 1.6, 1)], revealedCells: near })).toMatchObject({ ids: [], overlay: [] });
  });

  it('is never drawn when the GM has hidden it, wherever it stands', () => {
    expect(over({ tokens: [token('wolf', 1.4, 1, { visible: false })], revealedCells: near })).toMatchObject({ ids: [], overlay: [] });
  });

  it('stays under it while someone else carries it into the fog', () => {
    const wolf = token('wolf', 1, 1);
    expect(over({ tokens: [wolf], revealedCells: near, heldAt: { wolf: { x: 3.2, y: 1 } } }).ids).toEqual([]);
    expect(over({ tokens: [wolf], revealedCells: near, heldAt: { wolf: { x: 1.4, y: 1 } } }).ids).toEqual(['wolf']);
  });

  it('stays under it on its way from the fog, until its centre is out', () => {
    const wolf = token('wolf', 1, 1);
    const from = (fromX: number, now: number) => over({
      tokens: [wolf], revealedCells: near, now,
      animatingTokens: new Map([['wolf', { fromX, fromY: 1, toX: 1, toY: 1, startTime: 1000, duration: 200 }]]),
    }).ids;
    expect(from(4, 1000)).toEqual([]);
    expect(from(1.4, 1000)).toEqual(['wolf']);
  });

  it('stays under it while the player carries their own over hidden ground', () => {
    const mine = token('aldra', 1, 1);
    const held = (x: number) => over(
      { tokens: [mine], isOwnToken: () => true, draggedToken: mine, heldDrawnAt: { x, y: 1 }, revealedCells: near },
      { exemptCells: near },
    );
    expect(held(3.2).ids).toEqual([]);
    expect(held(1.4).ids).toEqual(['aldra']);
    expect(letters(held(1.4).scratch)).toEqual(['A']);
  });

  it('is nothing to draw over where there is no fog', () => {
    expect(over({ tokens: [token('wolf', 1.4, 1)], revealedCells: null })).toMatchObject({ ids: [], overlay: [] });
  });
});

describe('a token beside a square being revealed', () => {
  const wide: Viewport = { ...viewport, mapWidth: 30, mapHeight: 20 };
  const at = (x: number, y: number) => (19 - y) * 30 + x;
  /** Columns 0 to 14, and what else is revealed. */
  const revealed = (...more: number[]) => {
    const cells = new Set(more);
    for (let x = 0; x <= 14; x++) for (let y = 0; y < 20; y++) cells.add(at(x, y));
    return cells;
  };
  const big = token('big', 13.7, 13.3, { size: { width: 2, height: 2 } });
  const just = token('just', 14.8, 16.6);

  it('keeps clear of the fog left over the other token’s square', () => {
    const drawn = over(
      { tokens: [big, just], revealedCells: revealed(at(15, 17)) },
      { revealOpacity: new Map([[at(15, 17), 0.75]]) },
      wide,
    );
    expect(drawn.ids).toEqual(['big', 'just']);
    // The fog is filled on whatever is on the canvas: the token just revealed alone.
    const shaded = pictures(drawn.scratch).filter((made) => args(made, 'fillRect').length > 0);
    expect(shaded.map(letters)).toEqual([['J']]);
    expect(pictures(drawn.scratch).map(letters)).toEqual([['B'], ['J']]);
    // Each is put on the fog before the canvas is cleared for the next.
    expect(args(drawn.overlay, 'drawImage')).toEqual([[drawn.canvas, 0, 0], [drawn.canvas, 0, 0]]);
  });

  it('is drawn in the order the tokens are in, whichever of them is fading', () => {
    const drawn = over(
      { tokens: [just, big, token('cat', 14.2, 15.4)], revealedCells: revealed(at(15, 17)) },
      { revealOpacity: new Map([[at(15, 17), 0.75]]) },
      wide,
    );
    expect(pictures(drawn.scratch).map(letters)).toEqual([['J'], ['B', 'C']]);
  });

  it('is one picture with the others once nothing is fading', () => {
    const drawn = over({ tokens: [big, just], revealedCells: revealed(at(15, 17)) }, {}, wide);
    expect(pictures(drawn.scratch).map(letters)).toEqual([['B', 'J']]);
  });

  it('is not darkened by the fog leaving a square it reaches into', () => {
    // Square (15, 14) is revealed under the large token's right side. That side
    // was over the fog before, and stays over what is left of it.
    const drawn = over(
      { tokens: [big], revealedCells: revealed(at(15, 13), at(15, 14), at(15, 15)) },
      { revealOpacity: new Map([[at(15, 14), 0.75]]) },
      wide,
    );
    expect(drawn.ids).toEqual(['big']);
    expect(keptTo(drawn.scratch)).toContainEqual([750, 250, 50, 50]);
    expect(args(drawn.scratch, 'fillRect')).toEqual([]);
  });

  it('is under no leftover fog when it stands on the player’s own square', () => {
    const drawn = over(
      { tokens: [just], revealedCells: revealed(at(15, 17)) },
      { exemptCells: new Set([at(15, 17)]), revealOpacity: new Map([[at(15, 17), 0.75]]) },
      wide,
    );
    expect(args(drawn.scratch, 'fillRect')).toEqual([]);
  });
});

describe('a token drawn over the fog', () => {
  const half = { tokens: [token('wolf', 1.4, 1)], revealedCells: new Set([cell(1, 1)]) };

  it('is as dark there as the light the player sees by leaves it, on a lit map', () => {
    const coverage = document.createElement('canvas');
    const drawn = over(half, { coverage });
    const masked = drawn.scratch.findIndex((c) => c.method === 'drawImage' && c.args[0] === coverage);
    expect(masked).toBeGreaterThan(drawn.scratch.findIndex((c) => c.method === 'fillText'));
    expect(drawn.scratch[masked].args).toEqual([coverage, 0, 0, COLS * 50, ROWS * 50]);
    expect(args(drawn.overlay, 'drawImage')).toEqual([[drawn.canvas, 0, 0]]);
  });

  it('comes out of the fog with the square its centre is in', () => {
    // The square has 0.75 of its fog left; the token there has as much on it.
    const fading = over(half, { revealOpacity: new Map([[cell(1, 1), 0.75]]) });
    const shown = over(half);
    expect(args(fading.scratch, 'fillRect').length).toBe(args(shown.scratch, 'fillRect').length + 1);
  });

  it('leaves both canvases as it found them', () => {
    const drawn = over({ ...half, tokens: [...half.tokens, token('bear', 1.4, 1.2)] }, { revealOpacity: new Map([[cell(1, 1), 0.5]]) });
    for (const calls of [drawn.overlay, drawn.scratch]) {
      expect(args(calls, 'restore').length).toBe(args(calls, 'save').length);
    }
  });

  // Where a square's edge falls inside a canvas pixel, a clip along it is
  // blurred over that pixel. Each shape of a token is blurred by it apart, so
  // the disc showed through its letter, and the track through its hit points.
  it('is kept to whole canvas pixels, those the fog covers any of', () => {
    const view = { ...viewport, zoom: 0.45, panOffset: { x: 10.3, y: 0 } };
    // The fog of square 2 is from 10.3 + 45 to 10.3 + 67.5 across, and from 45 to 67.5 down.
    expect(keptTo(over(half, {}, view).scratch)).toContainEqual([55, 45, 23, 23]);
    // At a ratio of 2, from 110.6 to 155.6 and from 90 to 135.
    expect(keptTo(over(half, { dpr: 2 }, view).scratch)).toContainEqual([110, 90, 46, 45]);
  });

  it('takes no pixel more for a sum that is a hair off a whole one', () => {
    // 0.1 + 0.2 is 0.30000000000000004: square 2 starts a hair past pixel 30.
    const view = { ...viewport, gridSize: 100 * (0.1 + 0.2), zoom: 0.5 };
    expect(keptTo(over(half, {}, view).scratch)).toContainEqual([30, 30, 15, 15]);
  });

  // A browser out of canvas memory gives a canvas no context. The page says
  // so and keeps its fog (MapCanvasLayerFault.test.tsx).
  it('touches nothing on the overlay when there is no canvas to draw it on', () => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(() => drawTokensOverFog(ctx, {
      tokens: tokensState(half), exemptCells: new Set(), revealOpacity: new Map(), coverage: null, scratch: { current: null }, dpr: 1,
    }, viewport)).toThrow('no canvas');
    expect(drawing.take(canvas)).toEqual([]);
  });

  // The rings and badges are a size on the screen, so far out they reach over
  // many squares: 56 of a 10 pixel grid at a tenth, 12,769 squares a token.
  it('looks at no more than 8 squares about a token, however far out the view is', () => {
    const far: Viewport = { ...viewport, zoom: 0.1, gridSize: 10, mapWidth: 200, mapHeight: 200 };
    // From 100.4 to 101.4 across, on squares 100 and 101 of 200, the first revealed.
    const drawn = over({ tokens: [token('wolf', 100.4, 100)], revealedCells: new Set([99 * 200 + 100]) }, {}, far);
    expect(drawn.ids).toEqual(['wolf']);
    const kept = keptTo(drawn.scratch);
    // Squares 92 to 109 across and 92 to 108 up, less the revealed one.
    expect(kept).toHaveLength(18 * 17 - 1);
  });

  it('looks as far as they reach at the usual sizes', () => {
    // 56 pixels on squares of 50 at a zoom of 1: a square and an eighth.
    const drawn = over({ tokens: [token('wolf', 2, 2, { size: { width: 2, height: 1 } })], revealedCells: new Set([cell(2, 2)]) });
    const kept = keptTo(drawn.scratch);
    expect(kept).toContainEqual([0, 50, 50, 50]);
  });
});
