/**
 * What telling a player's tokens and lights may cost on a map whose walls are
 * heaped on one spot. Every ray that goes near is tested against all of them,
 * so one cast of thirty thousand rays past five thousand walls is a hundred
 * and fifty million tests, however few corners it comes to. The tests are
 * counted, so it is the same on any machine, and by the limits the server has.
 */

import type { LightSource, WallSegment } from '../../types/walls';
import type { Token } from '../../websocket/shared';
import { atOnce } from '../inSteps';
import { cornersOf } from '../outline';
import * as raycasting from '../raycasting';
import { cutShortOn, lightsSentTo, LOOKED_AT_MOST, playerSightInSteps, tokensAndLightsSentTo } from '../spirit-layer';

/** What each cast came to, in the order they were done. */
const mockCasts: raycasting.SightCast[] = [];
jest.mock('../raycasting', () => {
  const real = jest.requireActual<typeof raycasting>('../raycasting');
  return {
    ...real,
    *visibilityInSteps(...asked: Parameters<typeof real.visibilityInSteps>) {
      const cast = yield* real.visibilityInSteps(...asked);
      mockCasts.push(cast);
      return cast;
    },
  };
});
beforeEach(() => { mockCasts.length = 0; });
afterEach(() => { jest.restoreAllMocks(); });

const [CELLS, CELL] = [80, 50];
const SIDE = CELLS * CELL;
const WALLS = 5000;
/** The most one ray may be tested, past which a cast is given up at the next step: every wall in each cell it crosses. */
const ONE_RAY = 128 * (WALLS + 5);
const A_STEP = 250_000 + ONE_RAY;

const wall = (id: number, x1: number, y1: number, x2: number, y2: number): WallSegment => ({ id: `w${id}`, x1, y1, x2, y2, type: 'wall' });
const many = (at: (i: number) => [number, number, number, number]): WallSegment[] => Array.from({ length: WALLS }, (_, i) => wall(i, ...at(i)));
/** Five thousand walls in a square of 60 pixels, the least a cell of the rays' grid is. */
const crammed = many((i) => [1986 + (i % 71) * 0.8, 1986 + (i % 67) * 0.8, 1986 + (i % 61) * 0.8, 1986 + (i % 73) * 0.8]);
const heaps: Record<string, WallSegment[]> = {
  'in one spot': crammed,
  'all in one place': many(() => [1990, 1990, 2030, 2040]),
  'of no length': many(() => [2000, 2000, 2000, 2000]),
  'side by side along the whole map': many((i) => [100, 1000 + i * 0.002, SIDE - 50 - i * 0.1, 1000 + i * 0.002]),
};

const token = (id: string, x: number, y: number, controlledBy: string | null = 'user-a'): Token => ({
  id, name: id, imageUrl: '', position: { x, y }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy, rotation: 0, conditions: [], metadata: {},
});
const light = (id: string, x: number, y: number): LightSource => ({ id, x, y, brightRadius: 50, dimRadius: 100, color: '#ffcc66', enabled: true });
/** The row a token stands in to look along the walls laid side by side. */
const BESIDE = CELLS - 1 - Math.floor(1012 / CELL);
const crowd = (count: number) => Array.from({ length: count }, (_, i) => token(`t${i}`, i % 30, BESIDE - Math.floor(i / 30)));
const map = (tokens: Token[], lights: LightSource[], walls: WallSegment[]): Parameters<typeof lightsSentTo>[0] => ({
  id: 'map', width: CELLS, height: CELLS, gridSize: CELL, fogEnabled: false, fogData: null, lightingEnabled: true, globalIllumination: false,
  tokens: tokens.map((t) => ({ ...t })), wallSegments: walls.map((w) => ({ ...w })), lights: lights.map((l) => ({ ...l })),
});
const tokensOf = (table: ReturnType<typeof map>) => atOnce(tokensAndLightsSentTo(table, 'PLAYER', false, 'user-a')).tokens;

describe.each(Object.entries(heaps))('five thousand walls %s', (_, walls) => {
  it('cost a player with a hundred tokens and the lights no more than may be spent on them', () => {
    const lights = [light('near', 60, 1012), light('far', 3900, 1012), light('below', 2500, 3500)];
    const work = tokensAndLightsSentTo(map([...crowd(100), token('rat', 60, 20, null)], lights, walls), 'PLAYER', false, 'user-a');
    let steps = 1;
    let step = work.next();
    for (; !step.done; step = work.next()) steps += 1;
    atOnce(step.value.lights());

    const costs = mockCasts.map(({ tests }) => tests);
    const [ofTokens, ofLights] = [costs.slice(0, -lights.length), costs.slice(-lights.length)];
    expect(ofTokens.length).toBeGreaterThanOrEqual(6);
    // Each of these heaps is more than one token may cost, so every limit is met here.
    expect(mockCasts.slice(0, -lights.length).every(({ isCutShort }) => isCutShort)).toBe(true);
    expect(Math.min(...ofTokens)).toBeGreaterThan(LOOKED_AT_MOST.testsOfToken);
    expect(Math.max(...ofTokens)).toBeLessThanOrEqual(LOOKED_AT_MOST.testsOfToken + A_STEP);
    expect(ofTokens.reduce((sum, tests) => sum + tests, 0)).toBeLessThanOrEqual(LOOKED_AT_MOST.testsOfMember + LOOKED_AT_MOST.testsOfToken + A_STEP);
    expect(ofLights).toHaveLength(lights.length);
    expect(Math.max(...ofLights)).toBeLessThanOrEqual(LOOKED_AT_MOST.testsOfLight + A_STEP);
    // The thread may be had again within each cast.
    expect(steps).toBeGreaterThanOrEqual(costs.reduce((sum, tests) => sum + tests, 0) / A_STEP);
  });
});

describe('what a token and a light may each cost', () => {
  it('is more for the token, and what one was let see is not taken for the other', () => {
    expect(LOOKED_AT_MOST.testsOfToken).toBeGreaterThan(LOOKED_AT_MOST.testsOfLight);
    // A light that reaches the whole map from the token's own middle, on a map where that costs more than a light may.
    const from = { x: 6.5 * CELL, y: SIDE - 6.5 * CELL };
    const wide = { ...light('wide', from.x, from.y), brightRadius: 1, dimRadius: 0 };
    jest.replaceProperty(LOOKED_AT_MOST, 'testsOfLight', 1);
    jest.replaceProperty(LOOKED_AT_MOST, 'testsOfToken', Infinity);
    const few = Array.from({ length: 300 }, (_, i) => wall(i, 3000 + i, 300, 3000 + i, 360));
    const sight = atOnce(playerSightInSteps([token('mine', 6, 6)], 'user-a', few, CELLS, CELLS, CELL, [wide], false));
    expect(mockCasts.map(({ isCutShort }) => isCutShort)).toEqual([false, true]);
    expect(cornersOf(sight.viewers[0].sight)).toBeGreaterThan(0);
    expect(cornersOf(sight.lits[0].reach)).toBe(0);
  });
});

describe('the tokens of a player past what may be looked through for them', () => {
  // Enough walls that a ray is tested by the cell, in the way of nothing.
  const few = Array.from({ length: 300 }, (_, i) => wall(i, 3000 + i, 200, 3000 + i, 260));
  // The rat is somebody else's: with none to look at, nobody's sight is worked out.
  const [mine, lent, late, rat] = [token('mine', 3, 3), token('lent', 5, 70), token('late', 9, 40), token('rat', 6, 6, null)];
  /** Who sees nothing on it, by what was last worked out. */
  const blindOn = (table: ReturnType<typeof map>) => cutShortOn(table).tokens.map(({ id }) => id);

  it.each(['testsOfMember', 'cornersOfMember'] as const)('are known at %s, until there is room to look through them', (limit) => {
    jest.replaceProperty(LOOKED_AT_MOST, limit, 1);
    // One on the spot of another is looked through with it.
    const all = [mine, token('beside', 3, 3), lent, token('theirs', 5, 60, 'user-b'), late, rat];
    const table = map(all, [], few);
    tokensOf(table);
    expect(blindOn(table)).toEqual(['lent', 'late']);
    atOnce(tokensAndLightsSentTo(table, 'PLAYER', false, 'user-b'));
    expect(blindOn(table)).toEqual(['lent', 'late']);
    // Another map, other walls, or a token somebody else has by now.
    expect(blindOn({ ...table, id: 'another map' })).toEqual([]);
    expect(blindOn({ ...table, wallSegments: map([], [], few.slice(1)).wallSegments })).toEqual([]);
    expect(blindOn({ ...table, tokens: all.map((t) => (t.id === 'late' ? { ...t, controlledBy: 'user-b' } : t)) })).toEqual(['lent']);

    const fewer = map([mine, rat], [], few);
    tokensOf(fewer);
    expect(blindOn(table)).toEqual([]);
  });

  it('are none on a map of ordinary size', () => {
    const table = map([mine, lent, late, rat], [], few);
    tokensOf(table);
    expect(blindOn(table)).toEqual([]);
  });
});

describe('a cast that costs more than it may', () => {
  const rat = token('rat', 6, 6, null);
  /** Beside the rat, and not as far as the player's own token: a light that reaches one of those is sent whatever the token sees. */
  const lamp = { ...light('lamp', 6 * CELL, SIDE - 6 * CELL), brightRadius: 2, dimRadius: 3 };

  it('shows its token nothing and is not begun again', () => {
    const table = map([token('mine', 3, 3), rat], [lamp], crammed);
    expect(tokensOf(table).map(({ id }) => id)).toEqual(['mine']);
    expect(mockCasts[0]).toMatchObject({ isCutShort: true, polygon: { points: [] } });
    const made = mockCasts.length;
    expect(atOnce(lightsSentTo(table, 'PLAYER', false, 'user-a'))).toEqual([]);
    expect(tokensOf({ ...table, wallSegments: crammed.map((w) => ({ ...w })) })).toHaveLength(1);
    expect(mockCasts).toHaveLength(made);
  });

  it('is known by its token and its light, for as long as the map is as it was', () => {
    const near = { ...light('near', 60, 1012), brightRadius: 2, dimRadius: 100 };
    const others = [token('hidden', 9, 9), rat].map((t) => ({ ...t, visible: t.id !== 'hidden' }));
    // One wall of its own, so that nothing is known of it yet.
    const walls = [...heaps['side by side along the whole map'], wall(WALLS, 3900, 3950, 3940, 3950)];
    const table = map([token('mine', 3, 3), ...others], [lamp, near], walls);
    expect(cutShortOn(table)).toEqual({ tokens: [], lights: [] });
    tokensOf(table);
    const cut = cutShortOn(table);
    expect([cut.tokens, cut.lights].map((all) => all.map(({ id }) => id))).toEqual([['mine'], ['near']]);
    expect(cutShortOn({ ...table, lightingEnabled: false })).toEqual({ tokens: [], lights: [] });
    expect(cutShortOn({ ...table, wallSegments: map([], [], walls.slice(1)).wallSegments })).toEqual({ tokens: [], lights: [] });
    expect(cutShortOn({ ...table, tokens: [token('mine', 3, 4)] }).tokens).toEqual([]);
  });

  it('leaves a player with less than they would be sent, and nothing they would not be', () => {
    // Enough walls that a ray is tested by the cell, in the way of nothing.
    const few = Array.from({ length: 300 }, (_, i) => wall(i, 3000 + i, 200, 3000 + i, 260));
    const tokens = [token('mine', 3, 3), rat, token('mine too', 5, 70), token('bat', 5, 68, null)];
    const lights = [lamp, { ...light('candle', 5 * CELL, 12 * CELL), brightRadius: 2, dimRadius: 4 }];
    /** What they are sent, on a map of its own for each limit, so that nothing is kept from another. */
    const sent = (limit: number, at: number) => {
      jest.replaceProperty(LOOKED_AT_MOST, 'testsOfToken', limit);
      jest.replaceProperty(LOOKED_AT_MOST, 'testsOfLight', limit);
      const table = map(tokens, lights, [...few, wall(1000 + at, 3900, 3900 + at, 3950, 3900 + at)]);
      return [...tokensOf(table), ...atOnce(lightsSentTo(table, 'PLAYER', false, 'user-a'))].map(({ id }) => id);
    };
    const all = sent(Infinity, 0);
    expect(all).toEqual(['mine', 'rat', 'mine too', 'bat', 'lamp', 'candle']);
    const costs = mockCasts.map(({ tests }) => tests).sort((a, b) => a - b);
    const cuts = [1, ...costs.map((cost) => cost - 1), Math.max(...costs)].map((limit, i) => sent(limit, i + 1));
    expect(cuts[0]).toEqual(['mine', 'mine too']);
    expect(cuts.at(-1)).toEqual(all);
    for (const cut of cuts) expect(all).toEqual(expect.arrayContaining(cut));
  });
});
