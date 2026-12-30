/**
 * A token's hit point bar and badges lie over the pictures of the tokens
 * beside it, whichever was put on the map first. A token stood on another
 * covers what is under it, marks and all. Whom a picture hides it from
 * altogether is in coveredTokens.test.ts.
 */

import { describe, it, expect, vi } from 'vitest';
import type { Token } from '@/types';
import { TokenDisposition, TokenLayer, TokenType } from '@/types';
import { recordingContext, type Call } from '@/test/recordingCanvas';
import { drawTokens, type TokenDrawState } from '../layers/drawTokens';
import type { Viewport } from '../layers/types';

const viewport: Viewport = { zoom: 1, panOffset: { x: 0, y: 0 }, gridSize: 50, mapWidth: 20, mapHeight: 20, gridType: 'hex-rows' };

/** A creature of `side` cells whose letter is its id, with a bar and one condition. */
function token(id: string, x: number, y: number, side = 4, more: Partial<Token> = {}): Token {
  return {
    id, characterId: null, name: id, imageUrl: null, position: { x, y }, size: { width: side, height: side },
    layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: ['POISONED'], metadata: {},
    type: TokenType.NPC, disposition: TokenDisposition.HOSTILE, hp: { current: 3, max: 10, temp: 0 }, showHpBar: true, ...more,
  } as Token;
}

function draw(tokens: Token[], more: Partial<TokenDrawState> = {}, gridType: Viewport['gridType'] = viewport.gridType): Call[] {
  const { ctx, calls } = recordingContext(document.createElement('canvas'));
  drawTokens(ctx, {
    tokens, tokenImages: new Map(), animatingTokens: new Map(), heldAt: {}, now: 1000,
    draggedToken: null, heldDrawnAt: null, hoverTokenId: null, revealedCells: null, isGM: false,
    gmShowSpiritTokens: false, gmViewBothPlanes: false, spiritAccentColor: '#9370DB', characterHpCache: {},
    isOwnToken: () => false, currentTurnTokenId: null, pulsePhase: 0.5, peekTokenId: null, selectedTokenId: null,
    ...more,
  }, { ...viewport, gridType });
  return calls;
}

/** Where in the calls each letter and each badge was written, in order. */
const written = (calls: Call[]) => calls.filter(({ method }) => method === 'fillText').map(({ args }) => args[0]);
/** The left edge of each hit point bar and badge, in the order drawn, with the letters between them. */
const inOrder = (calls: Call[]) => calls.flatMap(({ method, args }) => {
  if (method === 'fillText' && args[0] !== 'PO') return [String(args[0])];
  // A bar's track is 5 pixels high and as wide as its token, or as the room beside it on hexes; what fills it here is no quarter of a cell.
  return method === 'roundRect' && args[3] === 5 && Number(args[2]) % 25 === 0 ? [`bar at ${String(args[0])}`] : [];
});

describe("a token's bar and badges", () => {
  it.each([
    ['beside it on hexes, its picture over the rim', [token('A', 4, 8), token('B', 7.5, 8)], ['bar at 212.5', 'bar at 387.5']],
    ['right below it, where its bar is', [token('A', 4, 8, 1), token('B', 4, 7, 1)], ['bar at 200', 'bar at 200']],
    ['in the notch of a wider one', [token('A', 4, 8, 2), token('B', 5.75, 7.5, 1)], ['bar at 212.5', 'bar at 287.5']],
  ])('lie over the picture of a token %s', (_where, tokens, bars) => {
    const calls = draw(tokens);
    expect(inOrder(calls)).toEqual(['A', 'B', ...bars]);
    expect(written(calls)).toEqual(['A', 'B', 'PO', 'PO']);
  });

  it('lie over it for the GM too, with what tells the GM a token is hidden or obscured', () => {
    const calls = draw([token('A', 4, 8, 4, { visible: false, obscured: true }), token('B', 7.5, 8)], { isGM: true });
    expect(written(calls)).toEqual(['A', 'B', '?', 'PO', 'PO']);
    const dot = calls.findIndex(({ method, args }) => method === 'arc' && args[2] === 4);
    expect(dot).toBeGreaterThan(calls.findIndex(({ method, args }) => method === 'fillText' && args[0] === 'B'));
  });

  // A rider on a mount, a body one stands on: what is under a picture stays there.
  it.each([
    ['a small one under the middle of a large one', [token('A', 5, 9, 1), token('B', 4, 8)]],
    ['one under another of its size', [token('A', 4, 8), token('B', 4, 8)]],
    ['one under a square picture that reaches its middle', [token('A', 4, 8, 1), token('B', 4.4, 7.6, 2, { displayMode: 'full-art' })]],
  ])('stay under the picture of a token stood on it: %s', (_which, tokens) => {
    const calls = draw(tokens);
    expect(written(calls)).toEqual(['A', 'PO', 'B', 'PO']);
  });

  // The picture of a Full Art token is a rectangle that turns with it, and is
  // what covers: a long one stood on end is over other squares than its own.
  const long = (rotation: number, x: number, y: number) =>
    token('B', x, y, 5, { displayMode: 'full-art', imageUrl: '/b.png', rotation, size: { width: 5, height: 1 }, hp: null, conditions: [] });
  const images = new Map([['B', document.createElement('img')]]);
  /** The letter, bar and badge of A and the picture of B, in the order drawn. */
  const aAndB = (calls: Call[]) => calls.flatMap(({ method, args }) => {
    if (method === 'drawImage') return ['picture'];
    if (method === 'fillText') return [String(args[0])];
    return method === 'roundRect' && args[3] === 5 && args[2] === 50 ? ['bar'] : [];
  });

  it.each([
    ['on end, over its top square', 90, [4, 5], [6, 7]],
    ['on end, over its bottom square', 90, [4, 5], [6, 3]],
    ['on end the other way', 270, [4, 5], [6, 7]],
    ['aslant, over a square down its length', 45, [4, 5], [7.2, 3.8]],
    ['aslant the other way', 315, [4, 5], [7.2, 6.2]],
    ['level, over its last square', 0, [4, 5], [8, 5]],
    ['upside down', 180, [4, 5], [8, 5]],
  ])('stay under a long picture turned %s', (_how, rotation, [bx, by], [ax, ay]) => {
    const calls = draw([token('A', ax, ay, 1), long(rotation, bx, by)], { tokenImages: images, isGM: true });
    expect(aAndB(calls)).toEqual(['A', 'PO', 'bar', 'picture']);
  });

  it.each([
    ['on end, off the squares it stands on', 90, [4, 5]],
    ['aslant, past the end of the other slant', 45, [7.2, 6.2]],
  ])('lie over one beside a long picture turned %s', (_how, rotation, [ax, ay]) => {
    const calls = draw([token('A', ax, ay, 1), long(rotation, 4, 5)], { tokenImages: images });
    expect(aAndB(calls)).toEqual(['A', 'picture', 'PO', 'bar']);
  });

  // Asked of every token under every picture drawn after it, in every frame.
  it('have the way each picture is turned worked out once in a frame, however many are on the map', () => {
    const pictures = Array.from({ length: 30 }, (_, i) => ({ ...long(45, 4, 1 + (i % 9)), id: `B${i}` }));
    const loaded = new Map(pictures.map(({ id }) => [id, document.createElement('img')]));
    const cos = vi.spyOn(Math, 'cos');
    draw([token('A', 18, 18, 1), ...pictures], { tokenImages: loaded });
    const worked = cos.mock.calls.length;
    cos.mockRestore();
    expect(worked).toBeGreaterThan(0);
    expect(worked).toBeLessThanOrEqual(pictures.length);
  });

  it('lie over a long token with no picture, whose letter in a circle is all there is of it', () => {
    const calls = draw([token('A', 8, 5, 1), long(0, 4, 5)]);
    expect(aAndB(calls)).toEqual(['A', 'B', 'PO', 'bar']);
  });

  it('stay under two pictures edge to edge over it, neither past its middle', () => {
    const half = (id: string, x: number) => token(id, x, 8, 1, { displayMode: 'full-art', imageUrl: '/b.png', hp: null, conditions: [] });
    const calls = draw([token('A', 5.5, 8, 1), half('B', 5), half('C', 6)], { tokenImages: new Map([['B', document.createElement('img')], ['C', document.createElement('img')]]), isGM: true });
    expect(aAndB(calls)).toEqual(['A', 'PO', 'bar', 'picture', 'picture']);
  });

  it('leave a ring where its token is, under the pictures drawn later', () => {
    const calls = draw([token('A', 4, 8), token('B', 7.5, 8)], { currentTurnTokenId: 'A', selectedTokenId: 'A' });
    const letterB = calls.findIndex(({ method, args }) => method === 'fillText' && args[0] === 'B');
    const rings = calls.flatMap(({ method, args }, i) => (method === 'arc' && args[0] === 300 && Number(args[2]) > 100 ? [i] : []));
    expect(rings).toHaveLength(5);
    expect(Math.max(...rings)).toBeLessThan(letterB);
  });

  // On hexes the bar of one reaches into the box of the one below, where its badges may be.
  it('have every bar over the badges of the tokens beside it', () => {
    const calls = draw([token('A', 4, 8), token('B', 4, 4.2)]);
    const badges = calls.flatMap(({ method, args }, i) => (method === 'fillText' && args[0] === 'PO' ? [i] : []));
    const bars = calls.flatMap(({ method, args }, i) => (method === 'roundRect' && args[3] === 5 && args[2] === 200 ? [i] : []));
    expect(badges).toHaveLength(2);
    expect(bars).toHaveLength(2);
    expect(Math.min(...bars)).toBeGreaterThan(Math.max(...badges));
  });

  // The order alone: a player is shown the bars, badges and tokens there were.
  it('are the same ones on squares as with each token drawn alone', () => {
    const tokens = [
      token('A', 4, 8), token('B', 7.5, 8), token('C', 5, 9, 1), token('D', 9, 4, 2, { showHpBar: false }),
      token('E', 10, 5, 2, { visible: false }), token('F', 11, 5, 2, { conditions: [] }),
    ];
    const sorted = (calls: Call[]) => calls.map((call) => JSON.stringify(call)).sort();
    expect(sorted(draw(tokens, {}, 'square'))).toEqual(sorted(tokens.flatMap((one) => draw([one], {}, 'square'))));
    expect(written(draw(tokens))).not.toContain('E');
    expect(inOrder(draw(tokens)).filter((what) => what.startsWith('bar'))).toHaveLength(4);
  });
});
