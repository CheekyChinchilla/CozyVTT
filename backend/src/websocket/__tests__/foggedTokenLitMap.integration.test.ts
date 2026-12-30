/**
 * What players and spectators are sent of the tokens on a map with fog of war
 * and dynamic lighting both. A player is sent a token their own tokens can
 * see and the fog has left, and their own wherever they stand: one in their
 * sight and under the fog is not sent to them, one out of the fog and out of
 * their sight is not either, and nothing says that it is there, or that it
 * changed, or where it went.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { foggedTable, sightSentLater, square, token, type FoggedTable, type Listener, type Sent } from '../../__tests__/helpers/foggedTable';

jest.setTimeout(30000);

let table: FoggedTable;
beforeAll(async () => { table = await foggedTable('fogged-lit'); });
afterAll(async () => { await table?.close(); });

const GOBLIN = 'goblin';
const LURKER = 'lurker';
const SCOUT = 'scout';
const GUARD = 'guard';

/** A wall from top to bottom of the map, between columns 9 and 10. */
const WALL = { id: 'wall-1', x1: 500, y1: 0, x2: 500, y2: 500, type: 'wall' };
const LIT = { lightingEnabled: true, globalIllumination: true, wallSegments: [WALL] };

/**
 * The player's scout and a goblin on the left of the wall, the other player's
 * guard and a lurker on its right. The spectator has nobody to look through.
 */
const tokens = (goblin: Record<string, unknown> = {}) => [
  token(SCOUT, 3, 3, { controlledBy: table.ids.player }), token(GOBLIN, 5, 3, goblin),
  token(GUARD, 12, 7, { controlledBy: table.ids.other }), token(LURKER, 14, 7),
];
const start = (revealed: number[] = [], goblin: Record<string, unknown> = {}) => table.set({ ...LIT, tokens: tokens(goblin), revealed });
/** The square each stands on. */
const AT = { [GOBLIN]: square(5, 3), [LURKER]: square(14, 7), [SCOUT]: square(3, 3), [GUARD]: square(12, 7) };

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
const say = (who: 'gm' | 'player', event: string, body: Record<string, unknown>) => table[who].client.emit(event, { mapId: table.mapId, ...body });
const fog = (op: string, cells: number[] | undefined, sent: Sent) => table.told(() => say('gm', 'fog:operation', { operation: { op, cells } }), sent);
const drop = (who: 'gm' | 'player', tokenId: string, x: number, y: number, sent: Sent = {}) => table.told(() => say(who, 'token.move.end', { tokenId, x, y }), sent);
const names = (listener: Listener) => listener.events().map(({ event }) => event);
const editMap = (body: Record<string, unknown>, sent: Sent) => table.told(async () => {
  expect((await table.rest.gm.put(mapPath()).send(body)).status).toBe(200);
}, sent);
const mapPath = (path = '') => `/api/campaigns/${table.campaignId}/maps/${table.mapId}${path}`;

/** The ids of the tokens a player's or spectator's fetch of the map holds. */
const fetchedBy = async (who: 'player' | 'other' | 'spectator'): Promise<string[]> => {
  const res = await table.rest[who].get(mapPath());
  expect(res.status).toBe(200);
  return (res.body as { map: { tokens: Array<{ id: string }> } }).map.tokens.map((t) => t.id);
};

describe('the map as they fetch it', () => {
  it('holds their own tokens alone while the fog covers everything', async () => {
    await start();
    expect(await fetchedBy('player')).toEqual([SCOUT]);
    expect(await fetchedBy('other')).toEqual([GUARD]);
    expect(await fetchedBy('spectator')).toEqual([]);
    const all = JSON.stringify(await table.fetched());
    for (const id of [GOBLIN, LURKER]) expect(all).not.toContain(id);
  });

  it('holds a token out of the fog for those who see it, and for nobody else', async () => {
    await start([AT[GOBLIN], AT[LURKER]]);
    expect(await fetchedBy('player')).toEqual([SCOUT, GOBLIN]);
    expect(await fetchedBy('other')).toEqual([GUARD, LURKER]);
    expect(await fetchedBy('spectator')).toEqual([]);
  });

  it('goes by the square a large token’s centre is in', async () => {
    const large = { position: { x: 5, y: 3 }, size: { width: 2, height: 2 } };
    await start([square(6, 3), square(5, 4), square(6, 4)], large);
    expect(await fetchedBy('player')).toEqual([SCOUT]);
    await start([square(5, 3)], large);
    expect(await fetchedBy('player')).toEqual([SCOUT, GOBLIN]);
  });

  it('holds everything they see where fog is off', async () => {
    await table.set({ ...LIT, fogEnabled: false, tokens: tokens() });
    expect(await fetchedBy('player')).toEqual([SCOUT, GOBLIN]);
  });
});

describe('a change of the fog', () => {
  it('gives a token it uncovers to those who see it, after the fog, and says nothing of it to anyone else', async () => {
    await start();
    await fog('reveal', [AT[GOBLIN]], { player: 2, other: 1, spectator: 1 });
    expect(names(table.player)).toEqual(['fog:cells', 'token:appeared']);
    expect(table.player.storyOf(GOBLIN)).toEqual(['appeared 5,3']);
    expect(table.player.heardOf('GM notes')).toBe(false);
    for (const member of [table.other, table.spectator]) expect(names(member)).toEqual(['fog:cells']);
  });

  it('takes away one it covers from those who see it, and says nothing of it to anyone else', async () => {
    await start([AT[GOBLIN], AT[LURKER]]);
    await fog('hide', [AT[GOBLIN]], { player: 2, other: 1, spectator: 1 });
    expect(names(table.player)).toEqual(['fog:cells', 'token:disappeared']);
    expect(table.player.storyOf(GOBLIN)).toEqual(['gone']);
    for (const member of [table.other, table.spectator]) expect(names(member)).toEqual(['fog:cells']);
  });

  it('of the whole map tells each of what they see alone', async () => {
    await start();
    await fog('reveal_all', undefined, { player: 2, other: 2, spectator: 1 });
    expect(table.player.storyOf(GOBLIN)).toEqual(['appeared 5,3']);
    expect(table.other.storyOf(LURKER)).toEqual(['appeared 14,7']);
    await fog('hide_all', undefined, { player: 2, other: 2, spectator: 1 });
    expect(table.player.storyOf(GOBLIN)).toEqual(['appeared 5,3', 'gone']);
    expect(table.other.storyOf(LURKER)).toEqual(['appeared 14,7', 'gone']);
    expect([LURKER, GUARD, SCOUT].filter((id) => table.player.heardOf(id))).toEqual([]);
    expect([GOBLIN, SCOUT, GUARD].filter((id) => table.other.heardOf(id))).toEqual([]);
    expect(names(table.spectator)).toEqual(['fog:cells', 'fog:cells']);
  });

  it('is answered to a page that asks for the fog with the tokens it sees', async () => {
    await start([AT[GOBLIN], AT[LURKER]]);
    await table.told(() => {
      for (const member of table.members()) member.client.emit('fog:request_state', { mapId: table.mapId });
    }, { gm: 0, player: 3, other: 3, spectator: 1 });
    expect(names(table.player)[0]).toBe('fog:cells');
    expect(table.player.storyOf(GOBLIN)).toEqual(['appeared 5,3']);
    expect(table.player.heardOf(LURKER)).toBe(false);
    expect(names(table.spectator)).toEqual(['fog:cells']);
  });

  it('switched on takes the tokens it covers, and switched off gives those they see', async () => {
    await table.set({ ...LIT, fogEnabled: false, tokens: tokens() });
    await editMap({ fogEnabled: true }, 3);
    expect(table.player.storyOf(GOBLIN)).toEqual(['map without']);
    expect(table.player.storyOf(SCOUT)).toEqual(['map']);
    await editMap({ fogEnabled: false }, 2);
    expect(table.player.storyOf(GOBLIN)).toEqual(['map without', 'map']);
    expect(table.player.heardOf(LURKER)).toBe(false);
  });
});

describe('a token under the fog, in a player’s sight', () => {
  it.each<[string, () => Promise<unknown>]>([
    ['its name', () => table.rest.gm.put(mapPath(`/tokens/${GOBLIN}`)).send({ name: 'Renamed' })],
    ['its place', () => table.rest.gm.put(mapPath(`/tokens/${GOBLIN}`)).send({ position: { x: 6, y: 3 } })],
    ['its being there', () => table.rest.gm.delete(mapPath(`/tokens/${GOBLIN}`))],
    ['its being shown', async () => { say('gm', 'spirit_layer.token.toggle', { tokenId: GOBLIN, visible: false }); }],
  ])('is changed in %s without a word to them', async (_what, change) => {
    await start();
    await table.told(change);
    expect(table.gm.events().length).toBeGreaterThan(0);
    for (const member of table.members()) expect(member.events()).toEqual([]);
  });

  it('is added without a word to them', async () => {
    await start();
    expect((await table.told(() => table.rest.gm.post(mapPath('/tokens')).send({ name: 'Newcomer', position: { x: 4, y: 3 } }))).status).toBe(201);
    for (const member of table.members()) expect(member.events()).toEqual([]);
  });

  it('is carried about without a word to them, and given to them where it comes out', async () => {
    await start([square(6, 3)]);
    say('gm', 'token.move.start', { tokenId: GOBLIN });
    await pause(80);
    say('gm', 'token.move', { tokenId: GOBLIN, x: 5, y: 4 });
    await table.received('gm');
    for (const member of table.members()) expect(member.events()).toEqual([]);
    say('gm', 'token.move', { tokenId: GOBLIN, x: 6, y: 3 });
    await pause(80);
    expect(await table.player.toldOf(GOBLIN, 2)).toEqual(['appeared 6,3', 'moved 6,3']);
    say('gm', 'token.move', { tokenId: GOBLIN, x: 7, y: 3 });
    await pause(80);
    expect(await table.player.toldOf(GOBLIN, 3)).toEqual(['appeared 6,3', 'moved 6,3', 'gone']);
    await drop('gm', GOBLIN, 7, 4);
    expect(table.player.holds(GOBLIN)).toBe(false);
    expect(table.player.heardOf('"x":7')).toBe(false);
    for (const member of [table.other, table.spectator]) expect(member.events()).toEqual([]);
  });

  it('is no token to a request of theirs', async () => {
    await start();
    const answers = [];
    for (const tokenId of [GOBLIN, 'nobody']) {
      table.player.clear();
      await table.told(() => say('player', 'token.move.start', { tokenId }), { gm: 0, player: 1 });
      answers.push(table.player.events());
    }
    expect(answers[0]).toEqual([{ event: 'error', data: { message: 'Token not found' } }]);
    expect(answers[0]).toEqual(answers[1]);
  });
});

describe('a door or a light changed while the fog is on', () => {
  const TORCH = { id: '55555555-5555-4555-8555-555555555555', x: 650, y: 325, brightRadius: 4, dimRadius: 8, color: '#ffcc66', enabled: true };
  const DOOR = { ...WALL, id: '66666666-6666-4666-8666-666666666666' };
  const doorTo = (type: 'door-open' | 'door-closed') => say('gm', 'wall:update', { segment: { ...DOOR, type } });
  const door = (type: 'door-open' | 'door-closed') => ({ wallSegments: [{ ...DOOR, type }] });
  const dark = (lights: Array<typeof TORCH>) => ({ wallSegments: [], globalIllumination: false, lights });
  type Setting = Omit<Parameters<FoggedTable['set']>[0], 'tokens' | 'revealed'>;
  /** The scout on the left, and past the door a goblin on a revealed square and a lurker beside it under the fog. */
  const beyond = (setting: Setting) => table.set({
    ...LIT, ...setting, revealed: [square(12, 3), square(11, 3)],
    tokens: [token(SCOUT, 3, 3, { controlledBy: table.ids.player }), token(GOBLIN, 12, 3), token(LURKER, 13, 3)],
  });

  // The door itself, and then the map, to all of them; what a light does, to the one who sees it.
  it.each<[string, Setting, () => void, Sent]>([
    ['a door opens', door('door-closed'), () => doorTo('door-open'), 2],
    ['a light is put there', dark([]), () => say('gm', 'light:add', { light: TORCH }), { player: 2 }],
  ])('gives them a token on a revealed square as %s, and never one under the fog', async (_what, setting, change, sent) => {
    await beyond(setting);
    expect(await fetchedBy('player')).toEqual([SCOUT]);
    await table.told(change, sent);
    expect(table.gm.events('error')).toEqual([]);
    expect(table.player.storyOf(GOBLIN)).toEqual(['map']);
    expect(table.player.storyOf(LURKER)).toEqual(['map without']);
    for (const member of table.members()) expect(member.heardOf(LURKER)).toBe(false);
    for (const member of [table.other, table.spectator]) expect(member.heardOf(GOBLIN)).toBe(false);
  });

  const goings: Array<[string, Setting, () => void, Sent]> = [
    ['a door closes', door('door-open'), () => doorTo('door-closed'), 2],
    ['the light there goes', dark([TORCH]), () => say('gm', 'light:remove', { lightId: TORCH.id }), { player: 2 }],
  ];

  it.each(goings)('takes it from them as %s, without a word of the one under the fog', async (_what, setting, change, sent) => {
    await beyond(setting);
    expect(await fetchedBy('player')).toEqual([SCOUT, GOBLIN]);
    await table.told(change, sent);
    expect(table.player.storyOf(GOBLIN)).toEqual(['map without']);
    for (const member of table.members()) expect(member.heardOf(LURKER)).toBe(false);
  });

  it.each(goings)('takes it from them at the next frame where it is being carried as %s', async (_what, setting, change) => {
    sightSentLater();
    try {
      await beyond(setting);
      say('gm', 'token.move.start', { tokenId: GOBLIN });
      expect(await table.player.toldOf(GOBLIN, 1)).toEqual(['start']);
      await pause(80);
      change();
      // It is saved once the GM is told of it, and the map not sent yet.
      await table.gm.came(1);
      say('gm', 'token.move', { tokenId: GOBLIN, x: 11, y: 3 });
      expect(await table.player.toldOf(GOBLIN, 2)).toEqual(['start', 'gone']);
      expect(table.player.events('map.changed')).toEqual([]);
      await table.player.came(1, 'map.changed');
      await table.settled();
      expect(table.player.holds(GOBLIN, true)).toBe(false);
      expect(table.player.heardOf('"x":11')).toBe(false);
    } finally {
      jest.restoreAllMocks();
    }
  });
});

it('a player’s own token is sent to them under the fog as before, and moves', async () => {
  await start();
  await drop('player', SCOUT, 4, 3, { player: 2 });
  expect(table.player.storyOf(SCOUT)).toContain('moved 4,3');
  expect((await table.stored(SCOUT))?.position).toEqual({ x: 4, y: 3 });
  expect(await fetchedBy('player')).toEqual([SCOUT]);
  expect(table.player.heardOf(GOBLIN)).toBe(false);
  for (const member of [table.other, table.spectator]) expect(member.events()).toEqual([]);
});
