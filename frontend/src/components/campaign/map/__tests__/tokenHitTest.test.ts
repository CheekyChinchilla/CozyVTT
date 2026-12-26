/**
 * Which token a click acts on, and which tokens block a square.
 *
 * Reported from a live game: a player who moved onto an NPC's square lost both
 * sight of their token and the ability to move it again. The hit test returned
 * the topmost token, the caller's permission check refused it, and the click
 * did nothing — the player's own token was underneath the whole time.
 */

import { describe, it, expect } from 'vitest';
import {
  tokenCoversCell,
  effectiveTokenHp,
  isTokenDowned,
  pickTokenAt,
  pickMovableTokenAt,
  blockingTokensAt,
  isTokenVisibleTo,
  visibleTokenHp,
  type TokenVisibility,
} from '../tokenHitTest';
import type { Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';
import { droppedPosition, mapCells } from '../coords';
import type { GridType } from '@/utils/rules/mapGrid';

function makeToken(id: string, overrides: Partial<Token> = {}): Token {
  return {
    id,
    characterId: null,
    name: `Token ${id}`,
    imageUrl: '',
    position: { x: 0, y: 0 },
    size: { width: 1, height: 1 },
    layer: TokenLayer.TOKEN,
    visible: true,
    controlledBy: null,
    rotation: 0,
    conditions: [],
    metadata: {},
    type: TokenType.NPC,
    disposition: null,
    hp: null,
    showHpBar: false,
    ...overrides,
  } as Token;
}

const alive = { current: 7, max: 7, temp: 0 };
const downed = { current: 0, max: 7, temp: 0 };

describe('tokenCoversCell', () => {
  it('covers its own cell', () => {
    expect(tokenCoversCell(makeToken('a', { position: { x: 3, y: 4 } }), 3, 4)).toBe(true);
  });

  it('covers every cell of a larger footprint', () => {
    const ogre = makeToken('o', { position: { x: 2, y: 2 }, size: { width: 2, height: 2 } });
    for (const [x, y] of [[2, 2], [3, 2], [2, 3], [3, 3]]) {
      expect(tokenCoversCell(ogre, x, y)).toBe(true);
    }
    // The footprint is exclusive at the far edge.
    expect(tokenCoversCell(ogre, 4, 2)).toBe(false);
    expect(tokenCoversCell(ogre, 2, 4)).toBe(false);
  });
});

describe('effectiveTokenHp', () => {
  it('follows the character sheet for a bound token', () => {
    const token = makeToken('a', { characterId: 'char-1', hp: { current: 1, max: 7, temp: 0 } });
    expect(effectiveTokenHp(token, { 'char-1': alive })).toEqual(alive);
  });

  it("falls back to the token's own copy when the sheet is not cached yet", () => {
    const token = makeToken('a', { characterId: 'char-1', hp: downed });
    expect(effectiveTokenHp(token, {})).toEqual(downed);
  });

  it('uses the token itself when it is bound to no character', () => {
    expect(effectiveTokenHp(makeToken('a', { hp: alive }), {})).toEqual(alive);
  });

  it('is null when nothing tracks hit points', () => {
    expect(effectiveTokenHp(makeToken('a'), {})).toBeNull();
  });
});

describe('isTokenDowned', () => {
  it('is true at zero hit points', () => {
    expect(isTokenDowned(makeToken('a', { hp: downed }), {})).toBe(true);
  });

  it('is false while hit points remain', () => {
    expect(isTokenDowned(makeToken('a', { hp: alive }), {})).toBe(false);
  });

  // Scenery and objects have no hit points; counting them as bodies would let
  // anyone stand on a closed door.
  it('is false for a token that tracks no hit points', () => {
    expect(isTokenDowned(makeToken('door'), {})).toBe(false);
  });

  it('follows the character sheet over the stale copy on the token', () => {
    const token = makeToken('a', { characterId: 'char-1', hp: alive });
    expect(isTokenDowned(token, { 'char-1': downed })).toBe(true);
  });
});

describe('isTokenVisibleTo', () => {
  // A 4x4 map. Fog rows are top-left origin, token grid Y is bottom-left, so
  // grid (0,0) is the bottom-left cell and fog index 12 in a 4-wide raster.
  const view = (over: Partial<TokenVisibility> = {}): TokenVisibility => ({
    isGM: false,
    revealedCells: null,
    isOwnToken: () => false,
    gmShowSpiritTokens: true,
    mapWidth: 4,
    mapHeight: 4,
    ...over,
  });

  it('shows everything before fog data has arrived', () => {
    expect(isTokenVisibleTo(makeToken('a'), view({ revealedCells: null }))).toBe(true);
  });

  it('hides a token standing in an unrevealed cell', () => {
    const token = makeToken('lurker', { position: { x: 0, y: 0 } });
    expect(isTokenVisibleTo(token, view({ revealedCells: new Set() }))).toBe(false);
  });

  it('shows a token standing in a revealed cell', () => {
    const token = makeToken('seen', { position: { x: 0, y: 0 } });
    expect(isTokenVisibleTo(token, view({ revealedCells: new Set([12]) }))).toBe(true);
  });

  // You always know where you are.
  it('shows your own token even in the dark', () => {
    const mine = makeToken('mine', { position: { x: 0, y: 0 } });
    expect(
      isTokenVisibleTo(mine, view({ revealedCells: new Set(), isOwnToken: (t) => t.id === 'mine' }))
    ).toBe(true);
  });

  it('hides a GM-hidden token from a player', () => {
    expect(isTokenVisibleTo(makeToken('a', { visible: false }), view())).toBe(false);
  });

  it('shows a GM-hidden token to the GM', () => {
    expect(isTokenVisibleTo(makeToken('a', { visible: false }), view({ isGM: true }))).toBe(true);
  });

  it('ignores fog entirely for the GM', () => {
    const token = makeToken('a', { position: { x: 0, y: 0 } });
    expect(isTokenVisibleTo(token, view({ isGM: true, revealedCells: new Set() }))).toBe(true);
  });

  it('respects the GM hiding spirit tokens from their own canvas', () => {
    const spirit = makeToken('s', { layer: TokenLayer.SPIRIT });
    expect(isTokenVisibleTo(spirit, view({ isGM: true, gmShowSpiritTokens: false }))).toBe(false);
    expect(isTokenVisibleTo(spirit, view({ isGM: true, gmShowSpiritTokens: true }))).toBe(true);
  });
});

describe('visibleTokenHp', () => {
  const alivePlayer = { current: 5, max: 10, temp: 0 };

  it('shows a player token from the character sheet, to anyone', () => {
    const token = makeToken('p', { characterId: 'char-1' });
    expect(visibleTokenHp(token, { 'char-1': alivePlayer }, false)).toEqual(alivePlayer);
  });

  // An NPC's hit points are the GM's to reveal.
  it('hides an NPC token from a player unless the bar is on', () => {
    const npc = makeToken('n', { hp: { current: 4, max: 7, temp: 0 }, showHpBar: false });
    expect(visibleTokenHp(npc, {}, false)).toBeNull();
  });

  it('shows an NPC token to a player once the GM turns the bar on', () => {
    const npc = makeToken('n', { hp: { current: 4, max: 7, temp: 0 }, showHpBar: true });
    expect(visibleTokenHp(npc, {}, false)).toEqual({ current: 4, max: 7, temp: 0 });
  });

  it('shows an NPC token to the GM regardless', () => {
    const npc = makeToken('n', { hp: { current: 4, max: 7, temp: 0 }, showHpBar: false });
    expect(visibleTokenHp(npc, {}, true)).toEqual({ current: 4, max: 7, temp: 0 });
  });

  it('is null when nothing tracks hit points', () => {
    expect(visibleTokenHp(makeToken('o'), {}, true)).toBeNull();
  });

  /**
   * The cache is not always warm.
   *
   * A token bound to a character that is not in the cache — the window before
   * the roster fetch returns, or a character no member holds — must still
   * respect the GM's choice. It briefly did not: the bound branch returned the
   * token's own hit points outright, so a hidden NPC's HP appeared for every
   * player until the roster arrived.
   */
  describe('when the character sheet is not cached', () => {
    const bound = (over: Partial<Token> = {}) =>
      makeToken('b', { characterId: 'char-missing', ...over });

    it('does not reveal a hidden NPC\'s hit points to a player', () => {
      const token = bound({ hp: { current: 3, max: 9, temp: 0 }, showHpBar: false });
      expect(visibleTokenHp(token, {}, false)).toBeNull();
    });

    it('shows them once the GM turns the bar on', () => {
      const token = bound({ hp: { current: 3, max: 9, temp: 0 }, showHpBar: true });
      expect(visibleTokenHp(token, {}, false)).toEqual({ current: 3, max: 9, temp: 0 });
    });

    it('shows them to the GM', () => {
      const token = bound({ hp: { current: 3, max: 9, temp: 0 }, showHpBar: false });
      expect(visibleTokenHp(token, {}, true)).toEqual({ current: 3, max: 9, temp: 0 });
    });

    // A zero maximum would divide by zero when drawing the bar.
    it('ignores a zero maximum rather than drawing a NaN bar', () => {
      const token = bound({ hp: { current: 0, max: 0, temp: 0 }, showHpBar: true });
      expect(visibleTokenHp(token, {}, true)).toBeNull();
    });
  });
});

/** 20 cells each way. */
const SQUARES = { width: 20, height: 20, gridType: 'square' } as const;
const FREE = { ...SQUARES, gridType: 'none' } as const;

describe('pickTokenAt', () => {
  it('returns the topmost token drawn on the cell', () => {
    const under = makeToken('under', { position: { x: 1, y: 1 } });
    const over = makeToken('over', { position: { x: 1, y: 1 } });
    expect(pickTokenAt([under, over], 1, 1, SQUARES)?.id).toBe('over');
  });

  it('ignores hidden tokens', () => {
    const hidden = makeToken('hidden', { position: { x: 1, y: 1 }, visible: false });
    const shown = makeToken('shown', { position: { x: 1, y: 1 } });
    expect(pickTokenAt([shown, hidden], 1, 1, SQUARES)?.id).toBe('shown');
  });

  it('returns null on an empty cell', () => {
    expect(pickTokenAt([makeToken('a')], 5, 5, SQUARES)).toBeNull();
  });
});

describe('picking by a point, on a map with no grid', () => {
  const elf = makeToken('elf', { position: { x: 3.5, y: 4.25 } });
  const ogre = makeToken('ogre', { position: { x: 4.1, y: 4.6 }, size: { width: 2, height: 2 } });

  it.each([
    ['its middle', 4, 4.75, 'elf'],
    ['just inside its left side', 3.501, 4.75, 'elf'],
    ['just past its left side, in the same square', 3.499, 4.75, undefined],
    ['just under its bottom', 4, 4.249, undefined],
    ['just past its right side', 4.501, 4.3, undefined],
  ])('finds the token under the pointer: %s', (_where, x, y, id) => {
    expect(pickTokenAt([elf], x, y, FREE)?.id).toBe(id);
  });

  it('takes the top one where two overlap, and each where only it is', () => {
    expect(pickTokenAt([elf, ogre], 4.3, 4.8, FREE)?.id).toBe('ogre');
    expect(pickTokenAt([ogre, elf], 4.3, 4.8, FREE)?.id).toBe('elf');
    expect(pickTokenAt([elf, ogre], 3.8, 4.8, FREE)?.id).toBe('elf');
    expect(pickTokenAt([ogre, elf], 5.5, 6, FREE)?.id).toBe('ogre');
  });

  it("reaches a player's own token under another's", () => {
    expect(pickMovableTokenAt([elf, ogre], 4.3, 4.8, FREE, (t) => t.id === 'elf')?.id).toBe('elf');
  });
});

describe.each(['hex-rows', 'hex-columns'] as const)('picking by a point, on a map of %s', (gridType) => {
  const map = { ...SQUARES, gridType };
  const cells = mapCells(map);
  /** A point by how far it is along the line of hexes and from line to line, from the top left. */
  const point = (along: number, across: number) => (gridType === 'hex-rows' ? { x: along, y: 20 - across } : { x: across, y: 20 - along });
  const sized = (side: number) => ({ width: side, height: side });
  const put = (id: string, at: { x: number; y: number }, side = 1, over: Partial<Token> = {}) =>
    makeToken(id, { position: droppedPosition(cells, at, sized(side)), size: sized(side), ...over });
  const pick = (tokens: Token[], at: { x: number; y: number }) => pickTokenAt(tokens, at.x, at.y, map)?.id;
  // The first hex of the first line and the first of the second, whose boxes share a strip.
  const first = put('first', point(0.5, 0.577));
  const second = put('second', point(1, 1.443));

  it('takes the token of the hex the point is in where the boxes of two overlap, whichever is drawn on top', () => {
    const strip = point(0.9, 1.05);
    expect(tokenCoversCell(first, strip.x, strip.y) && tokenCoversCell(second, strip.x, strip.y)).toBe(true);
    expect(pick([first, second], strip)).toBe('second');
    expect(pick([second, first], strip)).toBe('second');
    const other = point(0.7, 0.96);
    expect(pick([first, second], other)).toBe('first');
    expect(pick([second, first], other)).toBe('first');
  });

  it('takes it at a point of the hex outside its box too', () => {
    const tip = point(1, 0.9);
    expect(tokenCoversCell(second, tip.x, tip.y)).toBe(false);
    expect(pick([second, first], tip)).toBe('second');
    expect(pick([second], tip)).toBe('second');
  });

  it('takes a token whose box the point is in where no token has the hex', () => {
    expect(pick([first], point(0.9, 1.05))).toBe('first');
    expect(pick([first], point(1.4, 1.5))).toBeUndefined();
  });

  it('takes the top one of two on the same hex', () => {
    const ogre = put('ogre', point(5.5, 4.041), 3);
    const rider = put('rider', point(5.5, 4.041));
    expect(pick([ogre, rider], point(5.6, 4))).toBe('rider');
    expect(pick([rider, ogre], point(5.6, 4))).toBe('ogre');
    expect(pick([ogre, rider], point(6.5, 4))).toBe('ogre');
  });

  it('takes a token that is on no hex by its own box, and not where it would go', () => {
    // As one left where it was on a map of squares: each is drawn a little off the hex it will go to.
    const left = makeToken('left', { position: { x: 4, y: 9 } });
    const right = makeToken('right', { position: { x: 5, y: 9 } });
    for (const [x, y] of [[4.05, 9.05], [4.5, 9.5], [4.95, 9.05], [4.95, 9.95], [4.05, 9.95]]) {
      expect(pick([left, right], { x, y })).toBe('left');
      expect(pick([right, left], { x, y })).toBe('left');
      expect(pick([right, left], { x: x + 1, y })).toBe('right');
    }
    // Over the token of a hex, whichever is on top there.
    const beside = put('beside', { x: 5, y: 10 });
    const both = { x: 4.7, y: 9.65 };
    expect(droppedPosition(cells, both, sized(1))).toEqual(beside.position);
    expect(tokenCoversCell(left, both.x, both.y)).toBe(true);
    expect(pick([left, beside], both)).toBe('beside');
    expect(pick([beside, left], both)).toBe('left');
  });

  it("passes over a hidden token, and reaches a player's own under another's", () => {
    const hidden = { ...second, id: 'hidden', visible: false };
    expect(pick([first, hidden], point(0.9, 1.05))).toBe('first');
    const at = point(1, 1.4);
    const mine = { ...second, id: 'mine' };
    expect(pickMovableTokenAt([mine, second], at.x, at.y, map, (t) => t.id === 'mine')?.id).toBe('mine');
  });

  it("picks a player's own token by its hex, where the box of another they may move is over it", () => {
    const strip = point(0.9, 1.05);
    expect(pickMovableTokenAt([second, first], strip.x, strip.y, map, () => true)?.id).toBe('second');
    expect(pickMovableTokenAt([second, first], strip.x, strip.y, map, (t) => t.id === 'first')?.id).toBe('first');
  });

  it('finds no token with no place', () => {
    expect(pick([makeToken('lost', { position: { x: NaN, y: 3 } })], { x: 3, y: 3 })).toBeUndefined();
  });
});

describe('pickMovableTokenAt', () => {
  // The reported bug, in one test.
  it('reaches the player token underneath an NPC', () => {
    const mine = makeToken('mine', { position: { x: 4, y: 4 }, characterId: 'char-1' });
    const npc = makeToken('npc', { position: { x: 4, y: 4 } });
    const canMove = (t: Token) => t.id === 'mine';

    expect(pickTokenAt([mine, npc], 4, 4, SQUARES)?.id).toBe('npc');
    expect(pickMovableTokenAt([mine, npc], 4, 4, SQUARES, canMove)?.id).toBe('mine');
  });

  it('still prefers the topmost when several are movable', () => {
    const lower = makeToken('lower', { position: { x: 0, y: 0 } });
    const upper = makeToken('upper', { position: { x: 0, y: 0 } });
    expect(pickMovableTokenAt([lower, upper], 0, 0, SQUARES, () => true)?.id).toBe('upper');
  });

  it('returns null when nothing on the cell can be moved', () => {
    const npc = makeToken('npc', { position: { x: 2, y: 2 } });
    expect(pickMovableTokenAt([npc], 2, 2, SQUARES, () => false)).toBeNull();
  });

  it('does not reach a hidden token even when it could be moved', () => {
    const hidden = makeToken('hidden', { position: { x: 1, y: 1 }, visible: false });
    expect(pickMovableTokenAt([hidden], 1, 1, SQUARES, () => true)).toBeNull();
  });
});

describe('blockingTokensAt', () => {
  const mover = makeToken('mover', { position: { x: 0, y: 0 } });
  const on = (gridType: GridType) => ({ width: 20, height: 20, gridType });
  const player = { isGM: false, map: on('square') };

  it('reports a living token standing on the target square', () => {
    const guard = makeToken('guard', { position: { x: 3, y: 3 }, hp: alive });
    expect(blockingTokensAt([mover, guard], mover, { x: 3, y: 3 }, {}, player).map((t) => t.id)).toEqual([
      'guard',
    ]);
  });

  it('lets a body be stood on', () => {
    const corpse = makeToken('corpse', { position: { x: 3, y: 3 }, hp: downed });
    expect(blockingTokensAt([mover, corpse], mover, { x: 3, y: 3 }, {}, player)).toEqual([]);
  });

  it('treats a token with no hit points as solid', () => {
    const crate = makeToken('crate', { position: { x: 3, y: 3 } });
    expect(blockingTokensAt([mover, crate], mover, { x: 3, y: 3 }, {}, player).map((t) => t.id)).toEqual([
      'crate',
    ]);
  });

  it('never blocks on the moving token itself', () => {
    expect(blockingTokensAt([mover], mover, { x: 0, y: 0 }, {}, player)).toEqual([]);
  });

  it('ignores tokens on the other layer', () => {
    const spirit = makeToken('spirit', {
      position: { x: 3, y: 3 },
      hp: alive,
      layer: TokenLayer.SPIRIT,
    });
    expect(blockingTokensAt([mover, spirit], mover, { x: 3, y: 3 }, {}, player)).toEqual([]);
  });

  // A player is never sent hidden tokens, so this can only ever run on tokens
  // the mover can already see. Blocking on one would also leak its position.
  it('ignores hidden tokens', () => {
    const lurker = makeToken('lurker', { position: { x: 3, y: 3 }, hp: alive, visible: false });
    expect(blockingTokensAt([mover, lurker], mover, { x: 3, y: 3 }, {}, player)).toEqual([]);
  });

  it('blocks on any overlap, not just the anchor cell', () => {
    const ogre = makeToken('ogre', {
      position: { x: 0, y: 0 },
      size: { width: 2, height: 2 },
      hp: alive,
    });
    // A 1x1 mover targeting the ogre's far corner still collides.
    expect(blockingTokensAt([mover, ogre], mover, { x: 1, y: 1 }, {}, player).map((t) => t.id)).toEqual([
      'ogre',
    ]);
  });

  it('lets a large mover be caught by anything under its footprint', () => {
    const big = makeToken('big', { position: { x: 8, y: 8 }, size: { width: 2, height: 2 } });
    const guard = makeToken('guard', { position: { x: 4, y: 3 }, hp: alive });
    expect(blockingTokensAt([big, guard], big, { x: 3, y: 3 }, {}, player).map((t) => t.id)).toEqual([
      'guard',
    ]);
  });

  it('reports an empty target square as free', () => {
    const guard = makeToken('guard', { position: { x: 9, y: 9 }, hp: alive });
    expect(blockingTokensAt([mover, guard], mover, { x: 3, y: 3 }, {}, player)).toEqual([]);
  });

  it('follows the character sheet when deciding a bound token is down', () => {
    const ally = makeToken('ally', { position: { x: 3, y: 3 }, characterId: 'char-2', hp: alive });
    expect(blockingTokensAt([mover, ally], mover, { x: 3, y: 3 }, { 'char-2': downed }, player)).toEqual([]);
  });

  it('stops nothing the GM moves', () => {
    const guard = makeToken('guard', { position: { x: 3, y: 3 }, hp: alive });
    expect(blockingTokensAt([mover, guard], mover, { x: 3, y: 3 }, {}, { isGM: true, map: on('square') })).toEqual([]);
    expect(blockingTokensAt([mover, guard], mover, { x: 3.2, y: 3 }, {}, { isGM: true, map: on('none') })).toEqual([]);
  });

  // Every whole square and size, against the rule written out by hand: the
  // two cover a square between them.
  it('blocks on a map of squares exactly where the two cover a square between them', () => {
    const squares = (at: { x: number; y: number }, size: { width: number; height: number }) => {
      const covered: string[] = [];
      for (let x = 0; x < size.width; x++) for (let y = 0; y < size.height; y++) covered.push(`${at.x + x},${at.y + y}`);
      return covered;
    };
    for (const own of [1, 2, 3]) for (const other of [1, 2, 3]) {
      const moving = makeToken('moving', { size: { width: own, height: own } });
      const guard = makeToken('guard', { position: { x: 4, y: 4 }, size: { width: other, height: other } });
      for (let x = 0; x < 9; x++) for (let y = 0; y < 9; y++) {
        const taken = new Set(squares(guard.position, guard.size));
        const meets = squares({ x, y }, moving.size).some((s) => taken.has(s));
        expect(blockingTokensAt([moving, guard], moving, { x, y }, {}, player).length, `${own} on ${other} at ${x},${y}`).toBe(meets ? 1 : 0);
      }
    }
  });

  describe('on a map with no grid', () => {
    const free = { isGM: false, map: on('none') };
    const guard = (extra: Partial<Token> = {}) => makeToken('guard', { position: { x: 3, y: 3 }, hp: alive, ...extra });
    const blocked = (target: { x: number; y: number }, moving = mover, other = guard()) =>
      blockingTokensAt([moving, other], moving, target, {}, free).map((t) => t.id);

    it.each([
      ['right on it', { x: 3, y: 3 }],
      ['half over its side', { x: 3.5, y: 3 }],
      ['over its corner', { x: 3.85, y: 3.85 }],
      ['just past the room allowed', { x: 3.899, y: 3 }],
      ['the same from the left', { x: 2.101, y: 3 }],
      ['the same from above', { x: 3, y: 3.899 }],
    ])('refuses a drop %s', (_where, target) => {
      expect(blocked(target)).toEqual(['guard']);
    });

    // Up to a tenth of a square is let through, so two can stand shoulder to shoulder.
    it.each([
      ['beside it, edge to edge', { x: 4, y: 3 }],
      ['a tenth of a square over its right side', { x: 3.9, y: 3 }],
      ['a tenth over its left side', { x: 2.1, y: 3 }],
      ['a tenth over its top', { x: 3, y: 3.9 }],
      ['a tenth over its bottom', { x: 3, y: 2.1 }],
      ['deep over one way and a sliver the other, at its corner', { x: 3.5, y: 3.95 }],
      ['clear of it', { x: 6.25, y: 1.5 }],
    ])('allows one %s', (_where, target) => {
      expect(blocked(target)).toEqual([]);
    });

    it('allows the same tenth beside a large creature, wherever the two stand', () => {
      const ogre = guard({ position: { x: 3.37, y: 2.713 }, size: { width: 2, height: 2 } });
      expect(blocked({ x: 5.27, y: 3 }, mover, ogre)).toEqual([]);
      expect(blocked({ x: 5.269, y: 3 }, mover, ogre)).toEqual(['guard']);
      expect(blocked({ x: 2.47, y: 3 }, mover, ogre)).toEqual([]);
      expect(blocked({ x: 2.471, y: 3 }, mover, ogre)).toEqual(['guard']);
    });

    it('lets a body be stood on, and passes over the other layer and a hidden token', () => {
      expect(blocked({ x: 3.2, y: 3 }, mover, guard({ hp: downed }))).toEqual([]);
      expect(blocked({ x: 3.2, y: 3 }, mover, guard({ layer: TokenLayer.SPIRIT }))).toEqual([]);
      expect(blocked({ x: 3.2, y: 3 }, mover, guard({ visible: false }))).toEqual([]);
    });
  });

  // The first hex of the first row touches the map's top left corner; the second row begins half a hex further right.
  describe('on a map of hexes', () => {
    const hexes = { isGM: false, map: on('hex-rows') };
    const guard = (extra: Partial<Token> = {}) => makeToken('guard', { position: { x: 3, y: 18.923 }, hp: alive, ...extra });
    const blocked = (target: { x: number; y: number }, other = guard(), who = hexes) =>
      blockingTokensAt([mover, other], mover, target, {}, who).map((t) => t.id);

    it("refuses a creature's own hex and allows the ones beside it, also where the two boxes overlap", () => {
      expect(blocked({ x: 3, y: 18.923 })).toEqual(['guard']);
      expect(blocked({ x: 4, y: 18.923 })).toEqual([]);
      expect(blocked({ x: 3.5, y: 18.057 })).toEqual([]);
      expect(blocked({ x: 2.5, y: 18.057 })).toEqual([]);
    });

    it('refuses each of the three hexes under a creature two wide', () => {
      const ogre = guard({ position: { x: 2.5, y: 17.845 }, size: { width: 2, height: 2 } });
      for (const [x, y] of [[3, 18.923], [2.5, 18.057], [3.5, 18.057]]) expect(blocked({ x, y }, ogre)).toEqual(['guard']);
      for (const [x, y] of [[2, 18.923], [4, 18.923], [1.5, 18.057], [4.5, 18.057], [3, 17.191]]) expect(blocked({ x, y }, ogre)).toEqual([]);
    });

    it('lets a body be stood on, passes over the other layer and a hidden token, and stops no GM', () => {
      const at = { x: 3, y: 18.923 };
      expect(blocked(at, guard({ hp: downed }))).toEqual([]);
      expect(blocked(at, guard({ layer: TokenLayer.SPIRIT }))).toEqual([]);
      expect(blocked(at, guard({ visible: false }))).toEqual([]);
      expect(blocked(at, guard(), { ...hexes, isGM: true })).toEqual([]);
    });
  });
});
