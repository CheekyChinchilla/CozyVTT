/**
 * How much is worked out to tell what one player is sent of a lit map, on the
 * map that takes the most of it: a thousand tokens of theirs, and two hundred
 * lights that none of them sees. It is counted, in casts of rays and in pieces
 * of ground compared, so it is the same on any machine. Past the most there
 * may be they are sent less, and never anything they would not be sent.
 */

import type { FogState, LightSource, WallSegment } from '../../types/walls';
import type { Token } from '../../websocket/shared';
import { atOnce, type InSteps } from '../inSteps';
import * as litGround from '../litGround';
import * as pointInSight from '../pointInSight';
import * as raycasting from '../raycasting';
import { lightsSentTo, LOOKED_AT_MOST, tokensAndLightsSentTo } from '../spirit-layer';

jest.mock('../litGround', () => {
  const real = jest.requireActual<typeof litGround>('../litGround');
  return { ...real, groundsMeet: jest.fn(real.groundsMeet), groundOn: jest.fn(real.groundOn) };
});
jest.mock('../raycasting', () => {
  const real = jest.requireActual<typeof raycasting>('../raycasting');
  return { ...real, visibilityInSteps: jest.fn(real.visibilityInSteps) };
});
jest.mock('../pointInSight', () => {
  const real = jest.requireActual<typeof pointInSight>('../pointInSight');
  return { ...real, isPointInSight: jest.fn(real.isPointInSight) };
});
const [groundsMeet, groundOn] = [jest.mocked(litGround.groundsMeet), jest.mocked(litGround.groundOn)];
const [visibilityInSteps, isPointInSight] = [jest.mocked(raycasting.visibilityInSteps), jest.mocked(pointInSight.isPointInSight)];
beforeEach(() => { for (const counted of [groundsMeet, groundOn, visibilityInSteps, isPointInSight]) counted.mockClear(); });
afterEach(() => { jest.restoreAllMocks(); });

const [COLS, ROWS, CELL] = [80, 60, 50];
/** A wall down the middle, the player's tokens left of it and the lights right of it. */
const HALF = COLS / 2;
const WALL: WallSegment = { id: 'wall', x1: HALF * CELL, y1: 0, x2: HALF * CELL, y2: ROWS * CELL, type: 'wall' };
/** That wall, ending so many pixels short: on another map, of which nothing is kept from another test. */
const wallsShort = (by: number): WallSegment[] => [{ ...WALL, y2: ROWS * CELL - by }];
const token = (id: string, x: number, y: number, controlledBy: string | null = 'user-a'): Token => ({
  id, name: id, imageUrl: '', position: { x, y }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy, rotation: 0, conditions: [], metadata: {},
});
const light = (id: string, x: number, y: number): LightSource => ({ id, x, y, brightRadius: 1, dimRadius: 3, color: '#ffcc66', enabled: true });
/** So many of the player's tokens, each on a square of its own. */
const crowd = (count: number) => Array.from({ length: count }, (_, i) => token(`t${i}`, i % HALF, Math.floor(i / HALF)));
const vaults = (count: number) => Array.from({ length: count }, (_, i) => light(`vault${i}`, (HALF + 4 + (i % 32)) * CELL + 7, (3 + Math.floor(i / 32) * 7) * CELL + 7));

interface Table { tokens: Token[]; lights: LightSource[]; walls?: WallSegment[]; revealed?: (square: number) => boolean }
const map = ({ tokens, lights, walls = [WALL], revealed }: Table): Parameters<typeof lightsSentTo>[0] => {
  const fog: FogState | null = revealed ? { fogCols: COLS, fogRows: ROWS, cellPx: CELL, revealed: Array.from({ length: COLS * ROWS }, (_, square) => revealed(square)) } : null;
  return {
    id: 'map', width: COLS, height: ROWS, gridSize: CELL, fogEnabled: fog !== null, fogData: fog && { ...fog }, lightingEnabled: true, globalIllumination: false,
    tokens: tokens.map((t) => ({ ...t })), wallSegments: walls.map((w) => ({ ...w })), lights: lights.map((l) => ({ ...l })),
  };
};
const lightsOf = (table: Table) => atOnce(lightsSentTo(map(table), 'PLAYER', false, 'user-a')).map((l) => l.id);
const tokensOf = (table: Table) => atOnce(tokensAndLightsSentTo(map(table), 'PLAYER', false, 'user-a')).tokens.map((t) => t.id);

/** Does the work a step at a time, and answers the most of each kind that any one step did. */
function mostInAStep(work: InSteps<unknown>): { casts: number; compared: number; asked: number; steps: number } {
  const most = { casts: 0, compared: 0, asked: 0, steps: 0 };
  for (let done = false; !done;) {
    const before = [visibilityInSteps, groundsMeet, isPointInSight].map((counted) => counted.mock.calls.length);
    done = work.next().done === true;
    const [casts, compared, asked] = [visibilityInSteps, groundsMeet, isPointInSight].map((counted, i) => counted.mock.calls.length - before[i]);
    most.casts = Math.max(most.casts, casts);
    most.compared = Math.max(most.compared, compared);
    most.asked = Math.max(most.asked, asked);
    most.steps += 1;
  }
  return most;
}

/** The most places a player looks out from that are asked about each light, whatever they see. */
const LOOKOUTS_AT_MOST = Math.ceil(LOOKED_AT_MOST.crossings / LOOKED_AT_MOST.crossingsEach);

describe('what a player with a thousand tokens is sent of two hundred lights they see none of', () => {
  it('is worked out from so many of the tokens and no more, however many there are', () => {
    expect(lightsOf({ tokens: crowd(1000), lights: vaults(200) })).toEqual([]);
    expect(groundsMeet.mock.calls.length).toBeGreaterThan(200);
    expect(groundsMeet.mock.calls.length).toBeLessThanOrEqual(200 * LOOKOUTS_AT_MOST);
    expect(LOOKOUTS_AT_MOST).toBeLessThanOrEqual(200);
  });

  it('is worked out a light and a token at a time, with the thread to be had in between', () => {
    const most = mostInAStep(lightsSentTo(map({ tokens: crowd(1000), lights: vaults(200), walls: wallsShort(3) }), 'PLAYER', false, 'user-a'));
    expect(most).toMatchObject({ casts: 1, compared: 1 });
    // Each of the player's own places, each light and each pair of them.
    expect(most.steps).toBeGreaterThan(1000);
  });

  it('is not asked token by token of a light none of whose ground is shown', () => {
    // All that is shown is the squares under their own tokens, and those they see on the left.
    expect(lightsOf({ tokens: crowd(1000), lights: vaults(200), revealed: (square) => square % COLS < HALF })).toEqual([]);
    expect(groundOn.mock.calls.length).toBeLessThanOrEqual(200);
    expect(groundsMeet).not.toHaveBeenCalled();
  });

  it('is worked out from as few where the fog shows some of each', () => {
    expect(lightsOf({ tokens: crowd(1000), lights: vaults(200), revealed: () => true })).toEqual([]);
    expect(groundOn.mock.calls.length).toBeLessThanOrEqual(200);
    expect(groundsMeet.mock.calls.length).toBeLessThanOrEqual(2 * 200 * LOOKOUTS_AT_MOST);
  });

  it('is kept for the next time where no wall, light or token of theirs moved', () => {
    const table = { tokens: crowd(20), lights: vaults(20), walls: wallsShort(4) };
    expect(lightsOf(table)).toEqual([]);
    expect(groundsMeet).toHaveBeenCalledTimes(400);
    for (const counted of [groundsMeet, visibilityInSteps]) counted.mockClear();
    expect(lightsOf({ ...table, tokens: [...table.tokens, token('rat', 3, 40, null)] })).toEqual([]);
    expect(groundsMeet).not.toHaveBeenCalled();
    expect(visibilityInSteps).not.toHaveBeenCalled();
  });
});

describe('what a player is sent past the most that is looked at for them', () => {
  // The last of the player's tokens stands right of the wall, where it sees the lights and none of them reaches it.
  const spy = token('spy', HALF + 5, 19);
  const rat = token('rat', HALF + 4, ROWS - 4, null);
  const mouse = token('mouse', 3, 50, null);
  const near = light('near', 5 * CELL, 5 * CELL);
  const tokens = [...crowd(20), rat, mouse, spy];
  const lights = [near, ...vaults(5), light('far', 7 * CELL, 50 * CELL)];

  it('is all of it while they are within that', () => {
    expect(tokensOf({ tokens, lights })).toEqual([...crowd(20).map((t) => t.id), 'rat', 'spy']);
    expect(lightsOf({ tokens, lights })).toEqual(lights.map((l) => l.id));
  });

  it('is what the first of their tokens see, and their own tokens', () => {
    const all = { tokens: tokensOf({ tokens, lights }), lights: lightsOf({ tokens, lights }) };
    // What one of the first sees of an open room: a polygon of a few corners each.
    for (const corners of [1, 30, 100, 200]) {
      jest.replaceProperty(LOOKED_AT_MOST, 'cornersOfMember', corners);
      const cut = { tokens: tokensOf({ tokens, lights }), lights: lightsOf({ tokens, lights }) };
      expect(cut.tokens).toEqual([...crowd(20).map((t) => t.id), 'spy']);
      expect(all.tokens).toEqual(expect.arrayContaining(cut.tokens));
      expect(cut.lights).toEqual(['near', 'far']);
      expect(all.lights).toEqual(expect.arrayContaining(cut.lights));
    }
  });

  it('casts rays from no more of them than that', () => {
    jest.replaceProperty(LOOKED_AT_MOST, 'cornersOfMember', 1);
    tokensOf({ tokens, lights: [], walls: wallsShort(1) });
    expect(visibilityInSteps).toHaveBeenCalledTimes(1);
  });

  it('is asked about lights by the first of them alone', () => {
    jest.replaceProperty(LOOKED_AT_MOST, 'crossings', 1);
    expect(lightsOf({ tokens: tokens.filter((t) => t !== rat), lights })).toEqual(['near', 'far']);
    // One that shows them a creature they are sent has its place in it all the same.
    expect(tokensOf({ tokens, lights })).toContain('rat');
    expect(lightsOf({ tokens, lights })).toEqual(expect.arrayContaining(['near', 'vault0', 'far']));
  });

  // Or one would come or go as the GM changed another in a room nobody has been in.
  it('does not turn on a light or a creature they are not sent', () => {
    jest.replaceProperty(LOOKED_AT_MOST, 'crossings', 600_000);
    jest.replaceProperty(LOOKED_AT_MOST, 'cornersOfMember', 60);
    const theirs = tokens.filter((t) => t !== rat);
    const few = lightsOf({ tokens: theirs, lights: [near, light('far', 7 * CELL, 50 * CELL)] });
    expect(few).toEqual(['near', 'far']);
    for (const count of [1, 5, 60]) {
      const more = { tokens: [rat, ...theirs, token('bat', HALF + 9, 9, null)], lights: [...vaults(count), near, light('far', 7 * CELL, 50 * CELL)] };
      expect(lightsOf(more)).toEqual(few);
    }
  });

  it('asks only so many of the tokens they are sent whether one light reaches them', () => {
    // Every one of them is within the radius of the light, and none in what it reaches: a wall right beside it.
    const shaded = { ...light('shaded', HALF * CELL - 60, 30 * CELL), dimRadius: 60 };
    const box = [[-70, -20, 70, -20], [70, -20, 70, 20], [70, 20, -70, 20], [-70, 20, -70, -20]]
      .map(([x1, y1, x2, y2], i): WallSegment => ({ id: `box${i}`, x1: shaded.x + x1 / 5, y1: shaded.y + y1 / 5, x2: shaded.x + x2 / 5, y2: shaded.y + y2 / 5, type: 'wall' }));
    const table = { tokens: crowd(300), lights: [shaded], walls: [WALL, ...box] };
    expect(lightsOf(table)).toEqual([]);
    const asked = isPointInSight.mock.calls.length;
    expect(asked).toBeGreaterThanOrEqual(300);
    isPointInSight.mockClear();
    jest.replaceProperty(LOOKED_AT_MOST, 'cornersOfLight', 1000);
    expect(lightsOf(table)).toEqual([]);
    expect(isPointInSight.mock.calls.length).toBeLessThanOrEqual(1000 / 20);
  });
});

it('looks out once from a spot that many of a player\'s tokens stand on, with the best sight in the dark of them all', () => {
  const stacked = [token('blind', 5, 5), { ...token('keen', 5, 5), sightRadius: 6 }, token('blind too', 5, 5)];
  expect(tokensOf({ tokens: [...stacked, token('rat', 10, 5, null), token('bat', 14, 5, null)], lights: [], walls: wallsShort(2) })).toEqual(['blind', 'keen', 'blind too', 'rat']);
  expect(visibilityInSteps).toHaveBeenCalledTimes(1);
});
