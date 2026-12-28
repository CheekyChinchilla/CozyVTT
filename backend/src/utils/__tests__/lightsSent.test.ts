/**
 * Which of a map's lights each member is sent (lightsSentTo).
 *
 * Two things have to hold whatever is on the map: nobody but the GM is sent a
 * light that is off, or any at all beyond the ones that are on, and a player's
 * page draws from the ones it is sent what it would draw from all of them. The
 * rule for how well a point is seen is the page's own (visibilityRule.ts). On
 * a map with fog that is so of the squares the page shows, since the fog
 * covers the rest.
 */

import type { FogState, LightSource, WallSegment, WallType } from '../../types/walls';
import type { Token } from '../../websocket/shared';
import { atOnce } from '../inSteps';
import { computeVisibility, isPointVisible } from '../raycasting';
import { fogChangesLights, lightsSentTo as lightsInSteps, outOfFog, tokensAndLightsSentTo } from '../spirit-layer';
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
  id: 'map', width: COLS, height: ROWS, gridSize: CELL, fogEnabled: fog !== undefined, fogData: fog ? { ...fog } : null, lightingEnabled: lit, globalIllumination,
  tokens: tokens.map((t) => ({ ...t })), wallSegments: walls.map((w) => ({ ...w })), lights: lights.map((l) => ({ ...l })),
});
const lightsSentTo = (...asked: Parameters<typeof lightsInSteps>) => atOnce(lightsInSteps(...asked));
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

  it('are none for the ground past its bright radius that a light stored with a dim one of 0 has', () => {
    const old = light('old', 700, 100, { brightRadius: 1, dimRadius: 0 });
    expect(sent({ walls: split(), lights: [old] })).toEqual([]);
    expect(sent({ walls: split(), lights: [{ ...old, brightRadius: 5 }] })).toEqual(['old']);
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
    expect(atOnce(tokensAndLightsSentTo(map(table) as Row, 'PLAYER', false, 'user-a')).tokens.map((t) => t.id)).toEqual(['scout', 'creature']);
    expect(sent(table)).toEqual(['slit']);
  });
});

describe('the lights a player is sent of a map with fog', () => {
  const squareAt = (column: number, row: number) => row * COLS + column;
  /** Fog with these squares revealed, by column and row from the top left. */
  const fogBut = (...revealed: Array<[number, number]>): FogState => ({
    fogCols: COLS, fogRows: ROWS, cellPx: CELL, revealed: Array.from({ length: COLS * ROWS }, (_, square) => revealed.some(([column, row]) => square === squareAt(column, row))),
  });
  // The scout is at column 3 of row 7. This lights columns 8 to 11 of rows 5 to 9.
  const lamp = light('lamp', 500, 375, { dimRadius: 2 });

  it.each<[string, FogState, WallSegment[], boolean]>([
    ['a square its glow falls on is revealed', fogBut([10, 7]), [], true],
    ['one at the edge of its glow is', fogBut([8, 7]), [], true],
    ['nothing is', fogBut(), [], false],
    ['a square it does not reach is', fogBut([20, 7]), [], false],
    ['the square beside its glow is', fogBut([12, 7]), [], false],
    ['a square they see is, that a wall keeps it from', fogBut([9, 7]), [wall(490, 300, 490, 450)], false],
    ['a square it lights is, out of their sight', fogBut([9, 7]), [wall(450, 300, 450, 450)], false],
  ])('has one in it where %s', (_what, fog, walls, there) => {
    expect(sent({ fog, walls, lights: [lamp] })).toEqual(there ? ['lamp'] : []);
    expect(sent({ fog, walls, lights: [lamp], tokens: [] }, { role: 'GM' })).toEqual(['lamp']);
  });

  it('has one that lights their own token, which stands clear of the fog', () => {
    const near = light('near', 300, 375);
    expect(sent({ fog: fogBut(), lights: [near] })).toEqual(['near']);
    // On a map whose fog was never drawn too, which is covered all over.
    expect(lightsSentTo({ ...map({ lights: [near, lamp] }), fogEnabled: true } as Row, 'PLAYER', false, 'user-a').map((l) => l.id)).toEqual(['near']);
  });

  // Their page draws a creature on a revealed square whole, over the fog
  // beside it, as dark as the ground there is.
  it('has one that lights part of a creature they are sent, under the fog beside its square', () => {
    const wide = (over: Partial<Token> = {}) => [token('scout', 3, 8), token('creature', 8, 8, { controlledBy: null, size: { width: 3, height: 1 }, ...over })];
    const edge = light('edge', 535, 375, { brightRadius: 0, dimRadius: 0.5 });
    const table = (tokens: Token[], ...revealed: Array<[number, number]>): Table => ({ fog: fogBut(...revealed), tokens, lights: [edge], globalIllumination: true });
    expect(sent(table(wide(), [9, 7]))).toEqual(['edge']);
    expect(sent(table([token('scout', 3, 8)], [9, 7]))).toEqual([]);
    expect(sent(table(wide({ visible: false }), [9, 7]))).toEqual([]);
    expect(sent(table(wide(), [8, 7]))).toEqual([]);
  });

  it('has one that lights the picture of such a creature where it is turned over another square', () => {
    const turned = (over: Partial<Token>) => [token('scout', 3, 8), token('creature', 8, 8, { controlledBy: null, size: { width: 3, height: 1 }, ...over })];
    const above = light('above', 475, 310, { brightRadius: 0, dimRadius: 0.5 });
    const table = (over: Partial<Token>): Table => ({ fog: fogBut([9, 7]), tokens: turned(over), lights: [above], globalIllumination: true });
    expect(sent(table({ displayMode: 'full-art', rotation: 90 }))).toEqual(['above']);
    expect(sent(table({ displayMode: 'full-art', rotation: 0 }))).toEqual([]);
    expect(sent(table({ rotation: 90 }))).toEqual([]);
  });
});

describe('whether a change of the fog may change the lights anyone is sent', () => {
  const fogBut = (...revealed: number[]): FogState => ({
    fogCols: COLS, fogRows: ROWS, cellPx: CELL, revealed: Array.from({ length: COLS * ROWS }, (_, square) => revealed.includes(square)),
  });
  const squareAt = (column: number, row: number) => row * COLS + column;
  // Its glow lies on columns 8 to 11 of rows 5 to 9.
  const lamp = light('lamp', 500, 375, { dimRadius: 2 });
  const changes = (table: Table, after: FogState, crossed: Token[] = []) => fogChangesLights(map({ fog: fogBut(), ...table }) as Row, after, crossed);

  it.each<[string, number[], boolean]>([
    ['nothing', [], false], ['the square before its glow', [squareAt(7, 7)], false], ['the first in it', [squareAt(8, 7)], true],
    ['the last', [squareAt(11, 7)], true], ['the one past it', [squareAt(12, 7)], false], ['its top row', [squareAt(10, 5)], true],
    ['the row over that', [squareAt(10, 4)], false], ['its bottom row', [squareAt(10, 9)], true], ['the row under that', [squareAt(10, 10)], false],
    ['every other row of the map', Array.from({ length: COLS * ROWS }, (_, square) => square).filter((square) => square < squareAt(0, 5) || square >= squareAt(0, 10)), false],
  ])('it does as it uncovers or covers %s: %#', (_what, squares, may) => {
    expect(changes({ lights: [lamp] }, fogBut(...squares))).toBe(may);
    expect(changes({ lights: [lamp], fog: fogBut(...squares) }, fogBut())).toBe(may);
  });

  it('it does not where no light shines, or dynamic lighting is off', () => {
    const all = fogBut(...Array.from({ length: COLS * ROWS }, (_, square) => square));
    expect(changes({ lights: [] }, all)).toBe(false);
    expect(changes({ lights: [{ ...lamp, enabled: false }] }, all)).toBe(false);
    expect(changes({ lights: [lamp], lit: false }, all)).toBe(false);
    expect(changes({ lights: [{ ...lamp, enabled: false }, lamp] }, all)).toBe(true);
  });

  it('it does as it uncovers a creature that stands partly in the glow of one', () => {
    const wide = token('creature', 5, 8, { controlledBy: null, size: { width: 5, height: 1 } });
    expect(changes({ lights: [lamp] }, fogBut(squareAt(7, 7)), [wide])).toBe(true);
    expect(changes({ lights: [lamp] }, fogBut(squareAt(6, 7)), [{ ...wide, position: { x: 4, y: 8 }, size: { width: 4, height: 1 } }])).toBe(false);
  });

  it('it does as far as the bright radius of one stored with a dim one of 0', () => {
    const old = { ...lamp, dimRadius: 0, brightRadius: 2 };
    expect(changes({ lights: [old] }, fogBut(squareAt(8, 7)))).toBe(true);
    expect(changes({ lights: [old] }, fogBut(0))).toBe(false);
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
          expect(atOnce(atOnce(tokensAndLightsSentTo(row, role, spirits, userId)).lights())).toEqual(theirs);
          among += theirs.length;
          of += on.length;
        }
      }
    }
    expect(among).toBeGreaterThan(0);
    expect(among).toBeLessThan(of / 2);
  });

  it('fog leaves a member no light they are not sent without it', () => {
    let [among, of] = [0, 0];
    for (const table of tables().filter(({ fog }) => fog)) {
      const row = map(table) as Row;
      for (const [role, userId] of members) {
        const theirs = lightsSentTo(row, role, false, userId);
        const without = lightsSentTo({ ...row, fogEnabled: false }, role, false, userId);
        expect(without.filter((l) => theirs.some((t) => t.id === l.id))).toEqual(theirs);
        among += theirs.length;
        of += without.length;
      }
    }
    expect(among).toBeGreaterThan(20);
    expect(among).toBeLessThan(of);
  });

  it('a change of the fog that is taken to change nobody\'s lights changes none', () => {
    const random = numbersFrom(11);
    const told = { same: 0, may: 0 };
    for (const table of tables()) {
      const { fog } = table;
      if (!fog) continue;
      const lights = (table.lights ?? []).map((l) => ({ ...l, dimRadius: Math.min(2, l.dimRadius), brightRadius: Math.min(2, l.brightRadius) }));
      for (let i = 0; i < 4; i += 1) {
        const [column, row] = [Math.floor(random() * COLS), Math.floor(random() * ROWS)];
        const is: FogState = { ...fog, revealed: fog.revealed.map((open, square) => (Math.floor(square / COLS) === row && Math.abs(square % COLS - column) < 2 ? !open : open)) };
        const [was, now] = [map({ ...table, lights }) as Row, map({ ...table, lights, fog: is }) as Row];
        const [wasOut, isOut] = [outOfFog(was), outOfFog(now)];
        const crossed = (table.tokens ?? []).filter((t) => wasOut(t) !== isOut(t));
        const may = fogChangesLights(was, is, crossed);
        told[may ? 'may' : 'same'] += 1;
        if (may) continue;
        for (const [role, userId] of members) expect(lightsSentTo(now, role, false, userId)).toEqual(lightsSentTo(was, role, false, userId));
      }
    }
    expect(told.same).toBeGreaterThan(10);
    expect(told.may).toBeGreaterThan(10);
  });

  it('a player sees every point their page shows as well by the lights they are sent as by all of them', () => {
    const [width, height] = [COLS * CELL, ROWS * CELL];
    const random = numbersFrom(7);
    const at = { bright: 0, dim: 0, dark: 0 };
    let left = 0;
    for (const table of tables()) {
      const row = map(table) as Row;
      const walls = table.walls ?? [];
      const litBy = (lights: readonly LightSource[]): Lit[] => lights.filter((l) => l.enabled).map((l) => ({
        cx: l.x, cy: l.y, reach: computeVisibility(l, walls, width, height, l.dimRadius * CELL), brightPx: l.brightRadius * CELL, dimPx: l.dimRadius * CELL,
      }));
      const { tokens, lights } = atOnce(tokensAndLightsSentTo(row, 'PLAYER', false, 'user-a'));
      const viewers: Viewer[] = tokens.filter((t) => t.controlledBy === 'user-a').map((t) => {
        const [cx, cy] = [(t.position.x + 0.5) * CELL, height - (t.position.y + 0.5) * CELL];
        return { cx, cy, sight: computeVisibility({ x: cx, y: cy }, walls, width, height, 0), darkvisionPx: (t.sightRadius ?? 0) * CELL, selfPx: CELL / 2 };
      });
      const [all, theirs] = [litBy(table.lights ?? []), litBy(atOnce(lights()))];
      left += all.length - theirs.length;
      /** Whether the page shows a point: one on a revealed square, or on one a token it is sent covers any of. */
      const shows = ({ x, y }: { x: number; y: number }) => {
        const [column, row] = [Math.floor(x / CELL), Math.floor(y / CELL)];
        return !table.fog || table.fog.revealed[row * COLS + column] || tokens.some((t) => t.position.x === column && ROWS - 1 - t.position.y === row);
      };
      for (let i = 0; i < 250; i += 1) {
        const p = { x: random() * width, y: random() * height };
        if (!shows(p)) continue;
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
