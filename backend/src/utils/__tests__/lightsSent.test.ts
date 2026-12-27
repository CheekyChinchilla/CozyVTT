/**
 * Which of a map's lights each member is sent (lightsSentTo).
 *
 * Two things have to hold whatever is on the map: nobody but the GM is sent a
 * light that is off, or any at all beyond the ones that are on, and a player's
 * page draws from the ones it is sent what it would draw from all of them. The
 * rule for how well a point is seen is the page's own (visibilityRule.ts).
 */

import type { FogState, LightSource, WallSegment, WallType } from '../../types/walls';
import type { Token } from '../../websocket/shared';
import { computeVisibility, isPointVisible } from '../raycasting';
import { lightsSentTo, tokensAndLightsSentTo, tokensSentTo } from '../spirit-layer';
import { tierAt, type Lit, type Viewer } from '../visibilityRule';

const CELL = 50;
const COLS = 24;
const ROWS = 16;

let made = 0;
const wall = (x1: number, y1: number, x2: number, y2: number, type: WallType = 'wall'): WallSegment => ({ id: `w${(made += 1)}`, x1, y1, x2, y2, type });
const light = (id: string, x: number, y: number, over: Partial<LightSource> = {}): LightSource => ({ id, x, y, brightRadius: 1, dimRadius: 3, color: '#ffcc66', enabled: true, ...over });
/** A token of the player's on a square, counted from the bottom left. */
const token = (id: string, x: number, y: number, over: Partial<Token> = {}): Token => ({
  id, name: id, imageUrl: '', position: { x, y }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: 'user-a', rotation: 0, conditions: [], metadata: {}, ...over,
});
interface Table { tokens?: Token[]; walls?: WallSegment[]; lights?: LightSource[]; lit?: boolean; globalIllumination?: boolean; fog?: FogState }
const map = ({ tokens = [token('scout', 3, 8)], walls = [], lights = [], lit = true, globalIllumination = false, fog }: Table) => ({
  width: COLS, height: ROWS, gridSize: CELL, fogEnabled: fog !== undefined, fogData: fog ? { ...fog } : null, lightingEnabled: lit, globalIllumination,
  tokens: tokens.map((t) => ({ ...t })), wallSegments: walls.map((w) => ({ ...w })), lights: lights.map((l) => ({ ...l })),
});
type Row = Parameters<typeof lightsSentTo>[0];
const sent = (table: Table, who: { role?: string; spirits?: boolean; userId?: string } = {}): string[] =>
  lightsSentTo(map(table) as Row, who.role ?? 'PLAYER', who.spirits ?? false, who.userId ?? 'user-a').map((l) => l.id);

/** A wall down the middle of the map, but for one cell of it at the height of the scout, which is this. */
const split = (gap?: WallType): WallSegment[] => [wall(600, 0, 600, 350), wall(600, 400, 600, 800), ...(gap ? [wall(600, 350, 600, 400, gap)] : [])];
const beyond = light('beyond', 800, 375);

describe('the lights a player is sent', () => {
  it.each<[string, WallSegment[], boolean]>([
    ['with nothing between them', [], true],
    ['through a gap', split(), true],
    ['through a window', split('window'), true],
    ['through an open door', split('door-open'), true],
    ['not through a closed door', split('door-closed'), false],
    ['not through a locked one', split('door-locked'), false],
    ['not through a wall', split('wall'), false],
  ])('are those that light ground their token sees: %s', (_what, walls, seen) => {
    expect(sent({ walls, lights: [beyond] })).toEqual(seen ? ['beyond'] : []);
  });

  it('include one whose own place is out of sight, where its glow is not', () => {
    const lights = [light('round the corner', 700, 100, { dimRadius: 5 }), light('too far in', 700, 100, { dimRadius: 1 })];
    expect(sent({ walls: split(), lights })).toEqual(['round the corner']);
  });

  it('are those any of their tokens sees, by the tokens they may have', () => {
    const lights = [light('near', 200, 375), beyond];
    const other = (over: Partial<Token> = {}) => [token('scout', 3, 8), token('guard', 20, 8, over)];
    expect(sent({ walls: split('wall'), lights, tokens: other() })).toEqual(['near', 'beyond']);
    for (const over of [{ visible: false }, { layer: 'spirit' as const }, { controlledBy: 'user-b' }, { controlledBy: null }]) {
      expect(sent({ walls: split('wall'), lights, tokens: other(over) })).toEqual(['near']);
    }
    // On the spirit plane they have the token there, and not the other.
    expect(sent({ walls: split('wall'), lights, tokens: other({ layer: 'spirit' }) }, { spirits: true })).toEqual(['beyond']);
  });

  it('are none for a spectator, for a player with no token, and on a map without dynamic lighting', () => {
    const lights = [light('near', 200, 375)];
    expect(sent({ lights }, { role: 'SPECTATOR' })).toEqual([]);
    expect(sent({ lights }, { role: 'SPECTATOR', spirits: true })).toEqual([]);
    expect(sent({ lights, tokens: [] })).toEqual([]);
    expect(sent({ lights }, { userId: 'user-b' })).toEqual([]);
    expect(sent({ lights, lit: false })).toEqual([]);
    expect(lightsSentTo(map({ lights }) as Row, undefined, false, undefined)).toEqual([]);
  });

  it('are not the ones that are off, have no place or light nothing', () => {
    const lights = [light('off', 200, 375, { enabled: false }), light('nowhere', Number.NaN, 375), light('unlit', 200, 375, { brightRadius: 0, dimRadius: 0 })];
    expect(sent({ lights })).toEqual([]);
  });

  it('are every one for the GM, those that are off too, with dynamic lighting or without', () => {
    const lights = [light('near', 200, 375), light('off', 200, 375, { enabled: false }), beyond];
    for (const lit of [true, false]) expect(sent({ lights, lit, tokens: [], walls: split('wall') }, { role: 'GM' })).toEqual(['near', 'off', 'beyond']);
  });

  it('are the same with Global Illumination, which lights the ground and shows no more of it', () => {
    expect(sent({ walls: split('wall'), lights: [light('near', 200, 375), beyond], globalIllumination: true })).toEqual(['near']);
  });

  // Two walls that stop just short of each other: less than a pixel of ground
  // is lit beyond them, with the middle of a creature on it.
  it('include one they see a creature by, however little of its ground they see', () => {
    const walls = [wall(600, 0, 600, 374.7), wall(600, 375.3, 600, 800)];
    const table = { walls, lights: [light('slit', 700, 375, { dimRadius: 1.5 })], tokens: [token('scout', 3, 8), token('creature', 13, 8, { controlledBy: null })] };
    expect(tokensSentTo(map(table) as Row, 'PLAYER', false, 'user-a').map((t) => t.id)).toEqual(['scout', 'creature']);
    expect(sent(table)).toEqual(['slit']);
  });
});

/** Numbers from 0 to 1, the same ones every time. */
function numbersFrom(seed: number): () => number {
  let at = seed;
  return () => {
    at = (at * 48271) % 2147483647;
    return at / 2147483647;
  };
}

/** A map of rooms with doors and windows in their walls, a few walls at a slant, lights and tokens anywhere, and fog over some of it. */
function anyTable(random: () => number): Table {
  const among = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
  const kinds: WallType[] = ['wall', 'wall', 'wall', 'wall', 'door-closed', 'door-locked', 'door-open', 'window'];
  const walls: WallSegment[] = [];
  for (let x = 4; x < COLS; x += 4) for (let y = 0; y < ROWS; y += 4) if (random() < 0.8) walls.push(wall(x * CELL, y * CELL, x * CELL, (y + 4) * CELL, among(kinds)));
  for (let y = 4; y < ROWS; y += 4) for (let x = 0; x < COLS; x += 4) if (random() < 0.8) walls.push(wall(x * CELL, y * CELL, (x + 4) * CELL, y * CELL, among(kinds)));
  const anywhere = () => ({ x: Math.round(random() * COLS * CELL), y: Math.round(random() * ROWS * CELL) });
  for (let i = 0; i < 6; i += 1) {
    const { x, y } = anywhere();
    walls.push(wall(x, y, x + (random() - 0.5) * 300, y + (random() - 0.5) * 300, among(kinds)));
  }
  return {
    walls,
    lights: Array.from({ length: 12 }, (_, i) => {
      const { x, y } = anywhere();
      return light(`light ${i}`, x, y, { brightRadius: Math.floor(random() * 3), dimRadius: 1 + Math.floor(random() * 6), enabled: random() < 0.85 });
    }),
    tokens: Array.from({ length: 8 }, (_, i) => token(`token ${i}`, Math.floor(random() * COLS), Math.floor(random() * ROWS), {
      controlledBy: among(['user-a', 'user-b', null]), visible: random() < 0.85, layer: random() < 0.85 ? 'token' : 'spirit', sightRadius: among([0, 0, 3]),
    })),
    globalIllumination: random() < 0.15,
    fog: random() < 0.5 ? { fogCols: COLS, fogRows: ROWS, cellPx: CELL, revealed: Array.from({ length: COLS * ROWS }, () => random() < 0.5) } : undefined,
  };
}

describe('on any map', () => {
  const tables = () => {
    const random = numbersFrom(20_261_227);
    return Array.from({ length: 60 }, () => anyTable(random));
  };
  const members = [['PLAYER', 'user-a'], ['PLAYER', 'user-b'], ['PLAYER', 'user-c'], ['SPECTATOR', 'user-a'], [undefined, undefined]] as const;

  it('nobody but the GM is sent a light besides those that are on', () => {
    let [among, of] = [0, 0];
    for (const table of tables()) {
      const row = map(table) as Row;
      const on = (table.lights ?? []).filter((l) => l.enabled);
      for (const [role, userId] of members) {
        for (const spirits of [false, true]) {
          const theirs = lightsSentTo(row, role, spirits, userId);
          // Those that are on, in the order they are stored, less some.
          expect(on.filter((l) => theirs.some((t) => t.id === l.id))).toEqual(theirs);
          expect(tokensAndLightsSentTo(row, role, spirits, userId).lights()).toEqual(theirs);
          among += theirs.length;
          of += on.length;
        }
      }
    }
    expect(among).toBeGreaterThan(0);
    expect(among).toBeLessThan(of / 2);
  });

  it('a player sees every point as well by the lights they are sent as by all of them', () => {
    const [width, height] = [COLS * CELL, ROWS * CELL];
    const random = numbersFrom(7);
    const at = { bright: 0, dim: 0, dark: 0 };
    let left = 0;
    for (const table of tables()) {
      const row = map({ ...table, fog: undefined }) as Row;
      const walls = table.walls ?? [];
      const litBy = (lights: readonly LightSource[]): Lit[] => lights.filter((l) => l.enabled).map((l) => ({
        cx: l.x, cy: l.y, reach: computeVisibility(l, walls, width, height, l.dimRadius * CELL), brightPx: l.brightRadius * CELL, dimPx: l.dimRadius * CELL,
      }));
      const { tokens, lights } = tokensAndLightsSentTo(row, 'PLAYER', false, 'user-a');
      const viewers: Viewer[] = tokens.filter((t) => t.controlledBy === 'user-a').map((t) => {
        const [cx, cy] = [(t.position.x + 0.5) * CELL, height - (t.position.y + 0.5) * CELL];
        return { cx, cy, sight: computeVisibility({ x: cx, y: cy }, walls, width, height, 0), darkvisionPx: (t.sightRadius ?? 0) * CELL, selfPx: CELL / 2 };
      });
      const [all, theirs] = [litBy(table.lights ?? []), litBy(lights())];
      left += all.length - theirs.length;
      for (let i = 0; i < 250; i += 1) {
        const p = { x: random() * width, y: random() * height };
        const tier = tierAt(p, viewers, all, table.globalIllumination ?? false, isPointVisible);
        expect(tierAt(p, viewers, theirs, table.globalIllumination ?? false, isPointVisible)).toBe(tier);
        at[tier] += 1;
      }
    }
    // Each was asked about often enough to tell, with lights left out.
    expect(Math.min(at.bright, at.dim, at.dark)).toBeGreaterThan(500);
    expect(left).toBeGreaterThan(200);
  });
});
