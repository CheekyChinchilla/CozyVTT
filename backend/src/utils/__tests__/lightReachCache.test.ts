/**
 * What a light reaches is kept from one read of the map to the next.
 *
 * Every token move on a lit map reads the map again and works out each
 * player's sight from that read. The walls and lights are the same from one
 * move to the next, and each light's reach used to be raycast again every
 * time. It is kept now, by what the walls and the light are, so a changed
 * wall or a moved light is worked out afresh and never answered from before.
 * What each player's token looks out on is kept with it.
 */

import { setFlagsFromString } from 'v8';
import { runInNewContext } from 'vm';
import { atOnce } from '../inSteps';
import * as raycasting from '../raycasting';
import { playerSightInSteps, REACH_CORNERS_KEPT, tokensAndLightsSentTo } from '../spirit-layer';
import type { Token } from '../../websocket/shared';
import type { WallSegment, LightSource } from '../../types/walls';

const GRID = 100;
const SIZE = 20;

/** A token at grid (x, y), y counted from the bottom row. */
function token(id: string, x: number, y: number, controlledBy: string | null = null): Token {
  return {
    id, name: id, imageUrl: '', position: { x, y }, size: { width: 1, height: 1 }, layer: 'token',
    visible: true, controlledBy, rotation: 0, conditions: [], metadata: {}, sightRadius: 0,
  } as unknown as Token;
}

// The player's token at the left, an NPC in the dark at the right, both on
// the row whose centre is 950 px down; nothing stands between them.
const tokens = [token('me', 2, 10, 'p1'), token('npc', 14, 10)];

function light(id: string, x: number): LightSource {
  return { id, x, y: 950, brightRadius: 2, dimRadius: 4, color: '#ffaa55', enabled: true } as LightSource;
}

/** A wall standing across the row at x, between the NPC and a light to its right. */
function wallAt(x: number, type: WallSegment['type'] = 'wall'): WallSegment {
  return { id: 'w1', x1: x, y1: 800, x2: x, y2: 1100, type };
}

interface Table { walls: WallSegment[]; lights?: LightSource[]; on?: Token[]; width?: number; globalIllumination?: boolean }
/** Which tokens the player is sent from one read of a lit map: fresh arrays every time, as a read gives. */
function sentOf({ walls, lights = [], on = tokens, width = SIZE, globalIllumination = false }: Table): string[] {
  const map = {
    id: 'map', width, height: SIZE, gridSize: GRID, tokens: on, wallSegments: walls, lights,
    fogEnabled: false, fogData: null, lightingEnabled: true, globalIllumination,
  };
  const read = JSON.parse(JSON.stringify(map)) as Parameters<typeof tokensAndLightsSentTo>[0];
  return atOnce(tokensAndLightsSentTo(read, 'PLAYER', false, 'p1')).tokens.map((t) => t.id).sort();
}
const sent = (walls: WallSegment[], lights: LightSource[]) => sentOf({ walls, lights });

let reaches: jest.SpiedFunction<typeof raycasting.visibilityInSteps>;
beforeEach(() => {
  reaches = jest.spyOn(raycasting, 'visibilityInSteps');
});
afterEach(() => {
  reaches.mockRestore();
});

/** How many lights' reach was raycast, as opposed to a token's sight, which has no radius. */
const lightsRaycast = () => reaches.mock.calls.filter((call) => (call[4] ?? 0) > 0).length;

describe('a light\'s reach across reads of the map', () => {
  it('is raycast once while the walls and the lights stay as they are', () => {
    const lights = [light('torch', 1750), light('lamp', 300)];
    const walls = [wallAt(1600), { id: 'w2', x1: 0, y1: 0, x2: 50, y2: 0, type: 'window' as const }];
    sent(walls, lights);
    const first = lightsRaycast();
    sent(walls, lights);
    sent(walls, lights);
    expect(lightsRaycast()).toBe(first);
  });

  it('is raycast again for the one light that moved', () => {
    const walls = [wallAt(1600)];
    sent(walls, [light('torch', 1750), light('lamp', 300)]);
    const before = lightsRaycast();
    sent(walls, [light('torch', 1760), light('lamp', 300)]);
    expect(lightsRaycast()).toBe(before + 1);
  });

  it('is raycast again for every light when a wall changes', () => {
    const lights = [light('torch', 1750), light('lamp', 300)];
    sent([wallAt(1600)], lights);
    const before = lightsRaycast();
    sent([wallAt(1600, 'door-open')], lights);
    expect(lightsRaycast()).toBe(before + 2);
  });

  it('never answers from before a change: what is seen follows the walls and the light', () => {
    // The torch lights the NPC; then a wall between them puts it in the
    // dark; the torch moved to the NPC's side of the wall lights it again;
    // back where it was, the wall opened as a door lets the light through,
    // and closed it does not.
    expect(sent([], [light('torch', 1750)])).toEqual(['me', 'npc']);
    expect(sent([wallAt(1600)], [light('torch', 1750)])).toEqual(['me']);
    expect(sent([wallAt(1600)], [light('torch', 1300)])).toEqual(['me', 'npc']);
    expect(sent([wallAt(1600, 'door-open')], [light('torch', 1750)])).toEqual(['me', 'npc']);
    expect(sent([wallAt(1600, 'door-closed')], [light('torch', 1750)])).toEqual(['me']);
    expect(sent([], [light('torch', 1750)])).toEqual(['me', 'npc']);
  });

  it('follows the light\'s radius and the map\'s size', () => {
    const walls = [wallAt(1600)];
    sent(walls, [light('torch', 1300)]);
    const before = lightsRaycast();
    sent(walls, [{ ...light('torch', 1300), dimRadius: 5 }]);
    expect(lightsRaycast()).toBe(before + 1);
    sentOf({ walls, lights: [light('torch', 1300)], width: SIZE + 1 });
    expect(lightsRaycast()).toBe(before + 2);
  });
});

describe('what a player\'s token looks out on, across reads of the map', () => {
  /** How many tokens' line of sight was raycast: a token's has no radius. */
  const tokensRaycast = () => reaches.mock.calls.filter((call) => (call[4] ?? 0) === 0).length;
  const seenFrom = (x: number, walls: WallSegment[]) => sentOf({ walls, on: [token('me', x, 4, 'p1'), token('npc', 14, 4)], globalIllumination: true });
  /** A wall across the row the two stand on. */
  const across: WallSegment = { id: 'w3', x1: 800, y1: 1400, x2: 800, y2: 1700, type: 'wall' };

  it('is raycast once while the walls and its place stay as they are', () => {
    seenFrom(3, [across]);
    const first = tokensRaycast();
    expect(seenFrom(3, [across])).toEqual(['me']);
    expect(tokensRaycast()).toBe(first);
  });

  it('is raycast again once it moves or a wall changes, and never answers from before', () => {
    expect(seenFrom(4, [across])).toEqual(['me']);
    const before = tokensRaycast();
    expect(seenFrom(4, [{ ...across, type: 'door-open' }])).toEqual(['me', 'npc']);
    expect(seenFrom(10, [across])).toEqual(['me', 'npc']);
    expect(seenFrom(4, [across])).toEqual(['me']);
    expect(tokensRaycast()).toBe(before + 2);
  });
});

describe('what is kept of the lights\' reach', () => {
  // A light at an x listed in `sizes` reaches a polygon of that many corners,
  // all at the light: it lights nothing, and only its size matters here.
  const realVisibility = jest.requireActual<typeof raycasting>('../raycasting').visibilityInSteps;
  let sizes: Map<number, number>;
  beforeEach(() => {
    sizes = new Map();
    reaches.mockImplementation(function* (viewer, walls, width, height, radius) {
      const points = sizes.get(viewer.x);
      if (radius && points !== undefined) return { polygon: { points: new Array(points).fill({ x: viewer.x, y: viewer.y }) }, tests: 0, isCutShort: false };
      return yield* realVisibility(viewer, walls, width, height, radius);
    });
  });

  /** How often the light at x had its reach raycast. */
  const raycastAt = (x: number) => reaches.mock.calls.filter((call) => call[0].x === x && (call[4] ?? 0) > 0).length;

  it('lets the oldest go once the corners kept pass the bound', () => {
    // Short of a half, which leaves room for what the player's token looks out on.
    const half = REACH_CORNERS_KEPT / 2 - 1000;
    sizes.set(501, half).set(502, half).set(503, half);
    sent([], [light('a', 501)]);
    sent([], [light('b', 502)]);
    sent([], [light('a', 501)]);
    expect(raycastAt(501)).toBe(1);
    // The third pushes the corners kept past the bound, so the oldest used,
    // the second, is let go and the first stays.
    sent([], [light('c', 503)]);
    sent([], [light('a', 501)]);
    sent([], [light('c', 503)]);
    expect(raycastAt(501)).toBe(1);
    expect(raycastAt(503)).toBe(1);
    sent([], [light('b', 502)]);
    expect(raycastAt(502)).toBe(2);
  });

  describe('past the bound, for a read of the map that is held, as those are that wait for their turn', () => {
    const half = REACH_CORNERS_KEPT / 2 - 1000;
    const readHeld = (x: number) => JSON.parse(JSON.stringify({ walls: [wallAt(1600)], lights: [light('a', x)] })) as { walls: unknown; lights: unknown };
    const sightOn = ({ walls, lights }: ReturnType<typeof readHeld>) => atOnce(playerSightInSteps(tokens, 'p1', walls, SIZE, SIZE, GRID, lights, false));
    /** Enough of other maps' lights for all of it to be let go, and then what nobody has a hold of. */
    const letGo = async (...others: [number, number]) => {
      for (const x of others) sent([], [light('b', x)]);
      setFlagsFromString('--expose-gc');
      // Twice: one already under way keeps what was still held as it began.
      for (let i = 0; i < 2; i += 1) {
        await new Promise((resolve) => { setImmediate(resolve); });
        runInNewContext('gc()');
      }
    };

    it('lets it go with the last sight that was worked out from it', async () => {
      sizes.set(701, half).set(702, half).set(703, half);
      const held = readHeld(701);
      sightOn(held);
      sightOn(held);
      expect(raycastAt(701)).toBe(1);
      await letGo(702, 703);
      sightOn(held);
      expect(raycastAt(701)).toBe(2);
    });

    it('shares it with a player asked about while somebody\'s sight from that read is kept', async () => {
      sizes.set(801, half).set(802, half).set(803, half);
      const held = readHeld(801);
      const first = sightOn(held);
      await letGo(802, 803);
      expect(sightOn(held).lits).toBe(first.lits);
      expect(raycastAt(801)).toBe(1);
    });
  });

  it('never keeps one reach of more corners than the bound', () => {
    sizes.set(601, 1000).set(602, REACH_CORNERS_KEPT + 1);
    sent([], [light('small', 601)]);
    sent([], [light('huge', 602)]);
    sent([], [light('huge', 602)]);
    expect(raycastAt(602)).toBe(2);
    // and keeping nothing of it lets nothing else go.
    sent([], [light('small', 601)]);
    expect(raycastAt(601)).toBe(1);
  });
});
