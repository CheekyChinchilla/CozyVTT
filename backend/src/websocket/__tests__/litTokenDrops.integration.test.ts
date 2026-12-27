/**
 * What a token put down on a map with dynamic lighting tells each player. One
 * is told that a token has gone only where they were sent it, so that no
 * event counts, places or times a creature they do not see; and as a player's
 * own token moves they are given what it now sees and told of what it no
 * longer does, and of nothing else.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { foggedTable, sightSentLater, soon, square, token, type FoggedTable, type Sent } from '../../__tests__/helpers/foggedTable';
import { getState, setState } from '../initiativeState';
import { mapsWithSightToTell } from '../sightChanges';

jest.setTimeout(30000);

let table: FoggedTable;
beforeAll(async () => { table = await foggedTable('lit-drops'); });
afterAll(async () => { await table?.close(); });

const GOBLIN = 'goblin';
const LURKER = 'lurker';
const SCOUT = 'scout';
const GUARD = 'guard';

/** A wall from top to bottom of the map, between columns 9 and 10. */
const WALL = { id: '11111111-1111-4111-8111-111111111111', x1: 500, y1: 0, x2: 500, y2: 500, type: 'wall' };

/**
 * The player's scout and a goblin on the left of the wall, the other player's
 * guard and a lurker on its right. The spectator has nobody to look through.
 */
const start = (over: Partial<Parameters<FoggedTable['set']>[0]> = {}) => table.set({
  fogEnabled: false, lightingEnabled: true, globalIllumination: true, wallSegments: [WALL], ...over,
  tokens: over.tokens ?? [
    token(SCOUT, 3, 3, { controlledBy: table.ids.player }), token(GOBLIN, 5, 3),
    token(GUARD, 12, 7, { controlledBy: table.ids.other }), token(LURKER, 14, 7),
  ],
});
const at = (path = '') => `/api/campaigns/${table.campaignId}/maps/${table.mapId}/tokens${path}`;
const say = (who: 'gm' | 'player', event: string, body: Record<string, unknown>) => table[who].client.emit(event, { mapId: table.mapId, ...body });
const drop = (who: 'gm' | 'player', tokenId: string, x: number, y: number, sent: Sent) => table.told(() => say(who, 'token.move.end', { tokenId, x, y }), sent);
const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

describe('a token the GM puts down', () => {
  it('out of their sight, where it was too, is not named to them', async () => {
    await start();
    await drop('gm', LURKER, 16, 2, { other: 2 });
    expect(table.player.events()).toEqual([]);
    expect(table.spectator.events()).toEqual([]);
    expect(table.other.storyOf(LURKER)).toEqual(['moved 16,2', 'appeared 16,2']);
  });

  it('out of the sight of those who had it is gone, and they are not told where to', async () => {
    await start();
    await drop('gm', GOBLIN, 16, 2, { player: 1, other: 2 });
    expect(table.player.events()).toEqual([{ event: 'token:disappeared', data: { tokenId: GOBLIN, mapId: table.mapId } }]);
    expect(table.other.storyOf(GOBLIN)).toEqual(['moved 16,2', 'appeared 16,2']);
    expect(table.spectator.events()).toEqual([]);
  });

  it('after it was carried through their sight is gone from their pages', async () => {
    await start();
    say('gm', 'token.move.start', { tokenId: LURKER });
    for (const [x, y] of [[13, 6], [5, 5]]) {
      await pause(80);
      say('gm', 'token.move', { tokenId: LURKER, x, y });
    }
    await pause(80);
    expect(await table.player.toldOf(LURKER, 2)).toEqual(['appeared 5,5', 'moved 5,5']);
    await drop('gm', LURKER, 16, 2, { player: 1, other: 2 });
    expect(table.player.storyOf(LURKER)).toEqual(['appeared 5,5', 'moved 5,5', 'gone']);
    expect(table.spectator.events()).toEqual([]);
  });

  it('where a frame took it out of their sight is not said to have gone again', async () => {
    await start();
    say('gm', 'token.move.start', { tokenId: GOBLIN });
    for (const [x, y] of [[5, 4], [14, 3]]) {
      await pause(80);
      say('gm', 'token.move', { tokenId: GOBLIN, x, y });
    }
    await pause(80);
    expect(await table.player.toldOf(GOBLIN, 3)).toEqual(['start', 'moved 5,4', 'gone']);
    await drop('gm', GOBLIN, 14, 3, { other: 2 });
    expect(table.player.storyOf(GOBLIN)).toEqual(['start', 'moved 5,4', 'gone']);
    expect(table.other.storyOf(GOBLIN).at(-1)).toBe('appeared 14,3');
  });

  it('and hid is not named to them, though they had it as it was carried', async () => {
    await start();
    say('gm', 'token.move.start', { tokenId: GOBLIN });
    await pause(80);
    say('gm', 'token.move', { tokenId: GOBLIN, x: 5, y: 4 });
    await table.player.toldOf(GOBLIN, 2);
    await table.told(() => say('gm', 'spirit_layer.token.toggle', { tokenId: GOBLIN, visible: false }), { gm: 2, player: 1 });
    table.player.clear();
    await drop('gm', GOBLIN, 6, 3, {});
    expect(table.player.events()).toEqual([]);
  });
});

describe('a player’s own token put down', () => {
  it('tells them nothing of a token they did not see and do not', async () => {
    await start();
    await drop('player', SCOUT, 4, 5, { player: 3 });
    expect(table.player.storyOf(SCOUT)[0]).toBe('moved 4,5');
    expect(table.player.holds(GOBLIN, true)).toBe(true);
    for (const id of [LURKER, GUARD]) expect(table.player.heardOf(id)).toBe(false);
    expect([table.other.events(), table.spectator.events()]).toEqual([[], []]);
  });

  it('gives them what it sees there, and takes what it no longer does', async () => {
    await start();
    await drop('gm', SCOUT, 12, 3, { player: 5 });
    expect(table.player.storyOf(GOBLIN)).toEqual(['gone']);
    for (const id of [LURKER, GUARD]) expect(table.player.holds(id)).toBe(true);
    expect(table.player.heardOf('GM notes')).toBe(false);
    table.player.clear();
    await drop('gm', SCOUT, 3, 3, { player: 5 });
    expect(table.player.storyOf(GOBLIN)).toEqual(['appeared 5,3']);
    for (const id of [LURKER, GUARD]) expect(table.player.storyOf(id)).toEqual(['gone']);
  });
});

/** The map a change is sent with has gone out: it is nobody's in the next test. */
const mapSent = async () => {
  jest.restoreAllMocks();
  await soon(() => !mapsWithSightToTell().includes(table.mapId));
  await table.settled();
};

describe('a token carried while what they see of it changes', () => {
  beforeEach(sightSentLater);
  afterEach(mapSent);
  const carryTo = async (x: number, y: number) => {
    say('gm', 'token.move', { tokenId: GOBLIN, x, y });
    await pause(80);
  };
  /** Pick the goblin up in the scout's sight, make the change, and carry it on once that is saved. */
  const carriedThrough = async (change: () => unknown, on: [number, number]) => {
    say('gm', 'token.move.start', { tokenId: GOBLIN });
    await pause(80);
    await carryTo(on[0], on[1] + 1);
    expect(await table.player.toldOf(GOBLIN, 2)).toEqual(['start', `moved ${on[0]},${on[1] + 1}`]);
    table.player.clear();
    // Saved once it is answered or the GM told of it, and the map as they now see it not sent.
    await change();
    await carryTo(...on);
  };
  /** Say it as the page of theirs does, and wait until the GM has been told of it. */
  const said = async (...what: Parameters<typeof say>) => {
    say(...what);
    await table.gm.came(1);
  };

  it.each<[string, Partial<Parameters<FoggedTable['set']>[0]>, () => Promise<void>]>([
    ['a door closes between', { wallSegments: [{ ...WALL, type: 'door-open' }] }, () => said('gm', 'wall:update', { segment: { ...WALL, type: 'door-closed' } })],
    ['the light on it goes out', {
      wallSegments: [], globalIllumination: false, lights: [{ id: 'torch', x: 650, y: 325, brightRadius: 4, dimRadius: 8, color: '#ffcc66', enabled: true }],
    }, () => said('gm', 'light:remove', { lightId: 'torch' })],
  ])('is gone at the next frame once %s', async (_what, over, change) => {
    await start({ ...over, tokens: [token(SCOUT, 3, 3, { controlledBy: table.ids.player }), token(GOBLIN, 13, 3)] });
    await carriedThrough(change, [12, 3]);
    expect(await table.player.toldOf(GOBLIN, 1)).toEqual(['gone']);
    expect(table.player.events('map.changed')).toEqual([]);
  });

  it('is not followed by a player whose own token has gone where it is not seen', async () => {
    await start();
    await carriedThrough(() => said('player', 'token.move.end', { tokenId: SCOUT, x: 12, y: 3 }), [5, 3]);
    await table.player.came(1, 'token:disappeared');
    await table.received('gm');
    expect(table.player.storyOf(GOBLIN)).toContain('gone');
    expect(table.player.storyOf(GOBLIN)).not.toContain('moved 5,3');
  });

  it('nor by one whose own token the GM took elsewhere with an edit', async () => {
    await start();
    await carriedThrough(() => table.rest.gm.put(at(`/${SCOUT}`)).send({ position: { x: 12, y: 3 } }), [5, 3]);
    await table.received('gm');
    expect(table.player.storyOf(GOBLIN)).not.toContain('moved 5,3');
  });
});

describe('a moment after an edit the players have not been told of', () => {
  beforeEach(sightSentLater);
  afterEach(mapSent);
  it('a token added since is not said to have gone', async () => {
    await start();
    const res = await table.rest.gm.post(at()).send({ name: 'Spy', position: { x: 6, y: 3 } });
    expect(res.status).toBe(201);
    await drop('gm', SCOUT, 12, 3, { gm: 2, player: 5 });
    expect(table.player.storyOf(GOBLIN)).toContain('gone');
    expect(table.player.heardOf((res.body as { token: { id: string } }).token.id)).toBe(false);
  });

  it('a token they have that was moved away since is', async () => {
    await start();
    expect((await table.rest.gm.put(at(`/${GOBLIN}`)).send({ position: { x: 16, y: 2 } })).status).toBe(200);
    await drop('gm', SCOUT, 4, 5, { gm: 2, player: 4 });
    expect(table.player.holds(GOBLIN, true)).toBe(false);
    expect(JSON.stringify(table.player.events())).not.toContain('"x":16');
  });
});

describe('the initiative order', () => {
  const KNIGHT = 'c0000000-0000-4000-8000-000000000002';
  const fight = () => {
    setState(table.campaignId, {
      ...getState(table.campaignId), round: 1, active: true,
      combatants: [GOBLIN, LURKER].map((tokenId) => ({
        tokenId, mapId: table.mapId, name: tokenId, imageUrl: '', initiative: 10, hp: null, type: 'npc', disposition: 'hostile', characterId: null,
      })),
    });
  };
  const orders = (who: 'gm' | 'player' | 'other' | 'spectator') => table[who].events('initiative.state')
    .map(({ data }) => (data as { combatants: Array<{ tokenId: string; characterId?: string | null }> }).combatants.map((c) => `${c.tokenId} ${c.characterId ?? 'nobody'}`));
  const current = async () => {
    await table.told(() => {
      for (const member of table.members()) member.client.emit('initiative.request_state', {});
    }, { gm: 0, player: 1, other: 1, spectator: 1 });
    for (const member of table.members()) member.clear();
  };
  afterEach(() => { setState(table.campaignId, { ...getState(table.campaignId), active: false, combatants: [] }); });

  it('follows a combatant put down under the fog, for those it changes for', async () => {
    await start({ fogEnabled: true, revealed: [square(5, 3), square(14, 7)] });
    fight();
    await current();
    await drop('gm', LURKER, 16, 2, { gm: 2, player: 1, other: 2, spectator: 1 });
    for (const who of ['player', 'other', 'spectator'] as const) expect(orders(who)).toEqual([[`${GOBLIN} nobody`]]);
    for (const member of table.members()) member.clear();
    // From one covered square to another changes nobody's.
    await drop('gm', LURKER, 17, 2, { gm: 2 });
    for (const who of ['player', 'other', 'spectator'] as const) expect(orders(who)).toEqual([]);
  });

  it('names whose character a combatant is as their token comes to see it, and to them alone', async () => {
    await start({ tokens: [
      token(SCOUT, 12, 3, { controlledBy: table.ids.player }), token(GOBLIN, 5, 3, { characterId: KNIGHT }),
      token(GUARD, 12, 7, { controlledBy: table.ids.other }), token(LURKER, 14, 7),
    ] });
    fight();
    await current();
    await drop('player', SCOUT, 3, 3, { gm: 2, player: 6 });
    expect(orders('player')).toEqual([[`${GOBLIN} ${KNIGHT}`, `${LURKER} nobody`]]);
    expect(orders('other')).toEqual([]);
    expect(orders('spectator')).toEqual([]);
  });
});
