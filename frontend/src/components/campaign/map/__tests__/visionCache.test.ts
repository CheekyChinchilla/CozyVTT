/**
 * Vision cache tests.
 *
 * The cache must (a) return byte-identical polygons to the uncached path,
 * (b) reuse a source's polygon when only OTHER sources move, and
 * (c) invalidate everything when the wall array reference changes (any
 * wall mutation). We assert cache hits/misses by object identity of the
 * returned VisionSource — a hit reuses the same reference, a miss makes
 * a new one.
 */

import { afterEach, describe, it, expect } from 'vitest';
import { createVisionCache, computeVisionState } from '../vision';
import { SIGHT_LIMITS } from '@/utils/raycasting';
import { lightsThatShine } from '@/utils/storedGeometry';
import type { Viewport } from '../layers/types';
import type { Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';
import type { WallSegment, LightSource } from '@/types/walls';

const viewport: Viewport = {
  zoom: 1,
  panOffset: { x: 0, y: 0 },
  gridSize: 50,
  mapWidth: 10,
  mapHeight: 10,
  gridType: 'square',
};

function token(id: string, x: number, y: number): Token {
  return {
    id, characterId: null, name: id, imageUrl: '',
    position: { x, y }, size: { width: 1, height: 1 },
    layer: TokenLayer.TOKEN, visible: true, controlledBy: null,
    rotation: 0, conditions: [], metadata: {},
    type: TokenType.PLAYER, disposition: null, hp: null, showHpBar: false,
    notes: '', initiative: null, sightRadius: 6,
  } as Token;
}

const wall: WallSegment = { id: 'w1', x1: 100, y1: 0, x2: 100, y2: 500, type: 'wall' };
const light: LightSource = { id: 'l1', x: 300, y: 300, brightRadius: 2, dimRadius: 4, color: '#ffaa00', enabled: true };

// A token's fields are JSON nothing checks as they are read. A radius that
// gives no number was no limit at all, and drew the whole map as seen.
it.each<[string, string, number]>([
  ['text', '"2"', 2], ['null', 'null', 0], ['text that is no number', '"far"', 0], ['a number below 0', '-2', 0], ['a list of one', '[2]', 2], ['a list of two', '[2,2]', 0],
])('reads a sight radius stored as %s as the server does', (_what, held, read) => {
  const [stored, plain] = [JSON.parse(held), read].map((sightRadius) => ({ ...token('a', 4, 4), sightRadius }));
  const points = (of: Token) => computeVisionState([of], [], [wall], viewport).tokenVision[0].poly.points;
  expect(points(stored)).toEqual(points(plain));
  expect(points(stored).length > 0).toBe(read > 0);
  expect(createVisionCache().compute([stored], [], [wall], viewport).tokenVision[0].poly.points).toEqual(points(plain));
});

describe('createVisionCache', () => {
  it('matches the uncached computeVisionState output', () => {
    const cache = createVisionCache();
    const walls = [wall];
    const a = computeVisionState([token('a', 1, 1)], [light], walls, viewport);
    const b = cache.compute([token('a', 1, 1)], [light], walls, viewport);
    expect(b.tokenVision[0].poly.points).toEqual(a.tokenVision[0].poly.points);
    expect(b.lightVision[0].poly.points).toEqual(a.lightVision[0].poly.points);
    expect(b.tokenSight).toHaveLength(1);
    expect(b.lightVision).toHaveLength(1);
  });

  it('reuses a source polygon when nothing changed (cache hit)', () => {
    const cache = createVisionCache();
    const walls = [wall];
    const first = cache.compute([token('a', 1, 1)], [light], walls, viewport);
    const second = cache.compute([token('a', 1, 1)], [light], walls, viewport);
    // Same wall ref + same positions → same VisionSource objects returned
    expect(second.tokenVision[0]).toBe(first.tokenVision[0]);
    expect(second.lightVision[0]).toBe(first.lightVision[0]);
  });

  it('recomputes only the moved token; the light stays cached', () => {
    const cache = createVisionCache();
    const walls = [wall];
    const first = cache.compute([token('a', 1, 1)], [light], walls, viewport);
    const second = cache.compute([token('a', 3, 3)], [light], walls, viewport); // token moved
    expect(second.tokenVision[0]).not.toBe(first.tokenVision[0]); // miss (moved)
    expect(second.lightVision[0]).toBe(first.lightVision[0]);     // hit (unchanged)
  });

  it('invalidates the whole cache when the wall array reference changes', () => {
    const cache = createVisionCache();
    const walls1 = [wall];
    const first = cache.compute([token('a', 1, 1)], [light], walls1, viewport);
    // A wall edit produces a NEW array (even with identical contents here)
    const walls2 = [wall];
    const second = cache.compute([token('a', 1, 1)], [light], walls2, viewport);
    expect(second.tokenVision[0]).not.toBe(first.tokenVision[0]);
    expect(second.lightVision[0]).not.toBe(first.lightVision[0]);
  });

  // An edit of the map's size alone leaves its walls as they were, the same list.
  it.each([['wider', { mapWidth: 16 }], ['narrower', { mapWidth: 8 }], ['taller', { mapHeight: 16 }], ['shorter', { mapHeight: 8 }]])('works everything out again once the map is %s, with the same walls', (_how, size) => {
    const cache = createVisionCache();
    const walls = [wall];
    const [tokens, lights] = [[token('a', 5, 5)], [{ ...light, dimRadius: 12 }]];
    cache.compute(tokens, lights, walls, viewport);
    const resized = { ...viewport, ...size };
    expect(cache.compute(tokens, lights, walls, resized)).toEqual(computeVisionState(tokens, lights, walls, resized));
  });

  it('drops cache entries for removed sources', () => {
    const cache = createVisionCache();
    const walls = [wall];
    cache.compute([token('a', 1, 1), token('b', 5, 5)], [], walls, viewport);
    // 'a' removed this frame, then re-added next frame at the SAME spot →
    // must be a fresh compute (its cache entry was pruned), not a stale hit.
    const only_b = cache.compute([token('b', 5, 5)], [], walls, viewport);
    const readd = cache.compute([token('a', 1, 1), token('b', 5, 5)], [], walls, viewport);
    expect(readd.tokenVision[1]).toBe(only_b.tokenVision[0]); // 'b' stayed cached
    expect(readd.tokenVision).toHaveLength(2);
  });

  it('a token with no darkvision has an empty vision polygon but a full line of sight', () => {
    const cache = createVisionCache();
    const dark = { ...token('a', 1, 1), sightRadius: 0 } as Token;
    const out = cache.compute([dark], [], [wall], viewport);
    expect(out.tokenVision[0].poly.points).toHaveLength(0);
    expect(out.tokenSight[0].poly.points.length).toBeGreaterThan(2);
  });

  it('changing a token\'s darkvision recomputes its vision only; its line of sight stays cached', () => {
    const cache = createVisionCache();
    const walls = [wall];
    const first = cache.compute([token('a', 1, 1)], [], walls, viewport);
    const second = cache.compute([{ ...token('a', 1, 1), sightRadius: 8 } as Token], [], walls, viewport);
    expect(second.tokenVision[0]).not.toBe(first.tokenVision[0]);
    expect(second.tokenSight[0]).toBe(first.tokenSight[0]);
  });

  it('under global illumination skips the darkvision raycast', () => {
    const cache = createVisionCache();
    const out = cache.compute([token('a', 1, 1)], [], [wall], viewport, { globalIllumination: true });
    expect(out.tokenVision[0].poly.points).toHaveLength(0);
    expect(out.tokenSight[0].poly.points.length).toBeGreaterThan(2);
  });
});

// A stored position is whatever the map's list holds. One side that is no
// number and there is no point to see or shine from.
describe('a token or a light with no place on the map', () => {
  const nowhere = (stored: string) => ({ ...token('lost', 0, 0), ...JSON.parse(`{"position":${stored}}`) });

  it.each(['{"x":"3","y":1}', '{"x":null,"y":null}', '{"x":3}', '{}'])('a token at %s sees nothing', (stored) => {
    for (const globalIllumination of [false, true]) {
      const out = createVisionCache().compute([nowhere(stored), token('a', 1, 1)], [], [wall], viewport, { globalIllumination });
      expect(out).toEqual(computeVisionState([nowhere(stored), token('a', 1, 1)], [], [wall], viewport, { globalIllumination }));
      expect(out.tokenSight[0].poly.points).toEqual([]);
      expect(out.tokenVision[0].poly.points).toEqual([]);
      expect(out.tokenSight[1].poly.points.length).toBeGreaterThan(2);
    }
  });

  it('a light shines only where it is on, somewhere and with a radius', () => {
    const odd = JSON.parse('[{"enabled":true},{"enabled":true,"x":"left","y":4},{"enabled":"false","x":3,"y":4},{"enabled":true,"x":3,"y":4,"brightRadius":"wide","dimRadius":[2,2]}]');
    expect(lightsThatShine([...odd, { ...light, enabled: false }, light])).toEqual([light]);
  });

  it('a light held as text, or with a radius missing, shines as the server reads it', () => {
    const held = JSON.parse('[{"enabled":true,"x":"30","y":null,"brightRadius":"1","dimRadius":"6"},{"enabled":true,"x":3,"y":4,"brightRadius":2},{"enabled":true,"x":3,"y":4}]');
    expect(lightsThatShine(held)).toMatchObject([
      { x: 30, y: 0, brightRadius: 1, dimRadius: 6 }, { brightRadius: 2, dimRadius: 2 }, { brightRadius: 0, dimRadius: 3 },
    ]);
  });
});

// The server sends a player nothing a cast that costs too much would have
// shown them. The page goes by the same limits, or it would draw as seen what
// they are not sent, and show the GM's preview of them more than they have.
describe('what casting may cost', () => {
  const limits = { ...SIGHT_LIMITS };
  afterEach(() => { Object.assign(SIGHT_LIMITS, limits); });

  const corners = ({ tokenSight, tokenVision, lightVision }: ReturnType<typeof computeVisionState>) =>
    [tokenSight, tokenVision, lightVision].map((of) => of.map(({ poly }) => poly.points.length > 0));

  it('is what the server lets it: a token past it sees nothing, near or far, and a light past it lights nothing', () => {
    Object.assign(SIGHT_LIMITS, { testsOfToken: 1 });
    expect(corners(computeVisionState([token('a', 1, 1)], [light], [wall], viewport))).toEqual([[false], [false], [true]]);
    Object.assign(SIGHT_LIMITS, { testsOfToken: limits.testsOfToken, testsOfLight: 1 });
    expect(corners(computeVisionState([token('a', 1, 1)], [light], [wall], viewport))).toEqual([[true], [true], [false]]);
  });

  it.each(['testsOfMember', 'cornersOfMember'] as const)('ends at a member’s %s: the tokens after it in the map’s order see nothing', (limit) => {
    Object.assign(SIGHT_LIMITS, { [limit]: 1 });
    const [first, second] = [token('a', 1, 1), token('b', 5, 5)];
    expect(corners(computeVisionState([first, second], [], [wall], viewport))).toEqual([[true, false], [true, false], []]);
    expect(corners(computeVisionState([second, first], [], [wall], viewport))).toEqual([[true, false], [true, false], []]);
  });

  it('is spent once on tokens that stand on one spot, which see alike', () => {
    Object.assign(SIGHT_LIMITS, { testsOfMember: 1 });
    const out = createVisionCache().compute([token('a', 1, 1), token('b', 1, 1), token('c', 5, 5)], [], [wall], viewport);
    expect(corners(out)[0]).toEqual([true, true, false]);
    expect(out.tokenSight[1].poly).toBe(out.tokenSight[0].poly);
  });

  it('counts a cast that is kept as much as one made now', () => {
    const [cache, walls, tokens] = [createVisionCache(), [wall], [token('a', 1, 1), token('b', 5, 5)]];
    expect(corners(cache.compute(tokens, [], walls, viewport))[0]).toEqual([true, true]);
    Object.assign(SIGHT_LIMITS, { testsOfMember: 1 });
    expect(corners(cache.compute(tokens, [], walls, viewport))[0]).toEqual([true, false]);
  });
});
