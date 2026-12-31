/**
 * The lights a player's browser is sent: those that light ground one of their
 * tokens can see, and nothing of any other.
 *
 * On a map with dynamic lighting each player is sent the walls, since their
 * browser works out what they see, and was sent every light that was on: a
 * lit room behind a closed door gave away where it was before anyone opened
 * it. What each connection receives is read here, at every moment that may
 * change it. Of a light a player does not see they are to hear nothing: no
 * event, and no map sent again, whatever the GM does to it.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { failReadsOfTellings, whenPagesAreRead } from '../../__tests__/helpers/tellingReads';
import { foggedTable, Listener, sightSentLater, square, token, type FoggedTable, type Sent, type Who } from '../../__tests__/helpers/foggedTable';
import type { LightSource, WallSegment } from '../../types/walls';
import { prisma } from '../../config/database';
import { backgroundWork } from '../../utils/backgroundWork';
import * as mapTokens from '../../utils/mapTokens';
import { inMapTurn } from '../../utils/mapTokens';
import { toJson } from '../../utils/prisma-json';
import * as spiritLayer from '../../utils/spirit-layer';
import { forgetLights, lightsHeldBy } from '../lightsHeld';
import { tellLightsSince } from '../lightNews';
import { sightChangesOf } from '../sightChanges';
import { asPage, campaignSockets } from '../utils';

jest.setTimeout(30000);

let table: FoggedTable;
beforeAll(async () => { table = await foggedTable('lights-in-sight'); });
afterAll(async () => { await table?.close(); });
afterEach(() => { jest.restoreAllMocks(); });

// Two rooms side by side, with a door between them. The player's scout stands
// in the one on the left, and the other player's guard in the one on the right.
const id = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
const DOOR: WallSegment = { id: id(1), x1: 500, y1: 200, x2: 500, y2: 300, type: 'door-closed' };
const WALLS: WallSegment[] = [
  { id: id(2), x1: 500, y1: 0, x2: 500, y2: 200, type: 'wall' }, DOOR,
  { id: id(3), x1: 500, y1: 300, x2: 500, y2: 500, type: 'wall' },
];
const light = (n: number, x: number, over: Partial<LightSource> = {}): LightSource => ({ id: id(n), x, y: 250, brightRadius: 1, dimRadius: 3, color: '#ffcc66', enabled: true, ...over });
const HEARTH = light(5, 250);
const VAULT = light(6, 750);
const SHUTTERED = light(7, 150, { enabled: false });
const NAMES = new Map([[HEARTH.id, 'hearth'], [VAULT.id, 'vault'], [SHUTTERED.id, 'shuttered'], [id(8), 'new'], [id(9), 'lantern']]);
const nameOf = (lightId: string) => NAMES.get(lightId) ?? lightId;

const SCOUT = 'scout';
const GUARD = 'guard';
type Setting = Omit<Partial<Parameters<FoggedTable['set']>[0]>, 'lights'> & { lights?: LightSource[] };

/** What a connection was told of lights, in order, and `map` with the lights of each map it was sent. */
function told(listener: Listener): string[] {
  return listener.events().flatMap(({ event, data }) => {
    const sent = data as { light?: LightSource; lightId?: string; lights?: LightSource[]; mapData?: { lights: LightSource[] } };
    const names = (lights: LightSource[] = []) => lights.map((l) => nameOf(l.id)).join(' ') || 'none';
    if (event === 'light:added' || event === 'light:updated') return [`${event.slice(6)} ${nameOf(sent.light?.id ?? '')}`];
    if (event === 'light:removed') return [`removed ${nameOf(sent.lightId ?? '')}`];
    if (event === 'lights:replaced') return [`all ${names(sent.lights)}`];
    return event === 'map.changed' ? [`map ${names(sent.mapData?.lights)}`] : [];
  });
}
const everyone = ['gm', 'player', 'other', 'spectator'] as const;
const clear = () => { for (const who of everyone) table[who].clear(); };

/** The two rooms, with every page open on them and its lights asked for. */
async function open({ lights = [HEARTH, VAULT, SHUTTERED], ...over }: Setting = {}): Promise<void> {
  await table.set({
    fogEnabled: false, lightingEnabled: true, globalIllumination: false, wallSegments: toJson(WALLS), lights: toJson(lights),
    tokens: [token(SCOUT, 3, 3, { controlledBy: table.ids.player }), token(GUARD, 16, 3, { controlledBy: table.ids.other })], ...over,
  });
  await asked();
  clear();
}
async function asked(): Promise<void> {
  await table.told(() => { for (const who of everyone) say(who, 'lights:request'); }, { gm: 1, player: 1, other: 1, spectator: 1 });
}
const say = (who: Who, event: string, data: Record<string, unknown> = {}) => { table[who].client.emit(event, { mapId: table.mapId, ...data }); };
const maps = (path = '') => `/api/campaigns/${table.campaignId}/maps/${table.mapId}${path}`;
const ok = (res: { status: number; body: unknown }) => { if (res.status >= 300) throw new Error(`answered ${res.status}: ${JSON.stringify(res.body)}`); };
/** Make a change and read what each was told of lights, and the map. */
async function after(change: () => unknown, sent: Sent = {}): Promise<Record<Who, string[]>> {
  clear();
  await table.told(change, sent);
  return { gm: told(table.gm), player: told(table.player), other: told(table.other), spectator: told(table.spectator) };
}

describe('a page that asks for the lights', () => {
  it('is sent those that light ground its tokens see, and the GM every one', async () => {
    await open();
    await asked();
    expect(everyone.map((who) => told(table[who]))).toEqual([['all hearth vault shuttered'], ['all hearth'], ['all vault'], ['all none']]);
    expect(table.player.heardOf(VAULT.id)).toBe(false);
  });

  it('is sent the same by both reads over REST', async () => {
    await open();
    const lightsOf = async (who: Who) => {
      const [map, list] = [await table.rest[who].get(maps()), await table.rest[who].get(maps('/lights'))];
      ok(map);
      ok(list);
      const [inMap, listed] = [(map.body as { map: { lights: LightSource[] } }).map.lights, (list.body as { lights: LightSource[] }).lights];
      expect(listed).toEqual(inMap);
      return listed;
    };
    expect(await lightsOf('gm')).toEqual([HEARTH, VAULT, SHUTTERED]);
    expect(await lightsOf('player')).toEqual([HEARTH]);
    expect(await lightsOf('other')).toEqual([VAULT]);
    expect(await lightsOf('spectator')).toEqual([]);
  });

  it.each<[string, Setting]>([
    ['whose token is hidden', { tokens: [token(SCOUT, 3, 3, { visible: false })] }],
    ['whose token is on the plane they are not on', { tokens: [token(SCOUT, 3, 3, { layer: 'spirit', visible: false })] }],
    ['who has no token', { tokens: [] }],
    ['on a map without dynamic lighting', { lightingEnabled: false }],
  ])('is sent none by a player %s', async (_who, over) => {
    const tokens = (over.tokens ?? [token(SCOUT, 3, 3)]).map((t) => ({ ...t, controlledBy: table.ids.player }));
    await open({ ...over, tokens });
    await asked();
    expect(told(table.player)).toEqual(['all none']);
  });

  it('is sent those its own token sees from under the fog', async () => {
    await open({ fogEnabled: true, revealed: [square(16, 3), square(4, 3)] });
    await asked();
    expect(told(table.player)).toEqual(['all hearth']);
  });

  it('is answered whole again after it reconnects, and what was kept of the old connection is gone', async () => {
    await open();
    const again = await table.connect('player');
    const kept = async () => asPage((await campaignSockets(table.server.io, table.campaignId)).find((s) => s.id === again.client.id));
    const connection = await kept();
    again.client.emit('lights:request', { mapId: table.mapId });
    await again.came(1, 'lights:replaced');
    expect(told(again)).toEqual(['all hearth']);
    expect(lightsHeldBy(connection, table.mapId)).toEqual([HEARTH]);
    again.client.disconnect();
    await table.settled();
    expect(connection.connected).toBe(false);
    expect(lightsHeldBy(connection, table.mapId)).toBeUndefined();
  });
});

describe('a light the GM changes', () => {
  const NEW = light(8, 800);
  type Edit = [string, () => unknown, string];
  const socketEdits: Edit[] = [
    ['adds', () => say('gm', 'light:add', { light: NEW }), 'added new'],
    ['moves', () => say('gm', 'light:update', { light: { ...VAULT, x: 800 } }), 'updated vault'],
    ['recolours', () => say('gm', 'light:update', { light: { ...VAULT, color: '#66ccff' } }), 'updated vault'],
    ['switches off', () => say('gm', 'light:update', { light: { ...VAULT, enabled: false } }), 'removed vault'],
    ['switches on', () => say('gm', 'light:update', { light: { ...VAULT, enabled: true } }), 'added vault'],
    ['deletes', () => say('gm', 'light:remove', { lightId: VAULT.id }), 'removed vault'],
    ['replaces the list without', () => say('gm', 'lights:replace', { lights: [HEARTH, SHUTTERED] }), 'removed vault'],
  ];
  const restEdits: Edit[] = [
    ['adds over REST', async () => ok(await table.rest.gm.post(maps('/lights')).send(NEW)), 'added new'],
    ['moves over REST', async () => ok(await table.rest.gm.patch(maps(`/lights/${VAULT.id}`)).send({ x: 800 })), 'updated vault'],
    ['switches off over REST', async () => ok(await table.rest.gm.patch(maps(`/lights/${VAULT.id}`)).send({ enabled: false })), 'removed vault'],
    ['switches on over REST', async () => ok(await table.rest.gm.patch(maps(`/lights/${VAULT.id}`)).send({ enabled: true })), 'added vault'],
    ['deletes over REST', async () => ok(await table.rest.gm.delete(maps(`/lights/${VAULT.id}`))), 'removed vault'],
    ['replaces the list over REST without', async () => ok(await table.rest.gm.put(maps('/lights')).send({ lights: [HEARTH, SHUTTERED] })), 'removed vault'],
  ];
  const withVault = (what: string): Setting => (what.includes('switches on') ? { lights: [HEARTH, { ...VAULT, enabled: false }, SHUTTERED] } : {});

  it.each([...socketEdits, ...restEdits])('is told to nobody who does not see it when the GM %s one', async (what, edit, toOther) => {
    await open(withVault(what));
    const heard = await after(edit, { gm: 1, other: 2 });
    // Not one event of any kind.
    expect(table.player.events()).toEqual([]);
    expect(table.spectator.events()).toEqual([]);
    const map = toOther.startsWith('removed') ? 'map none' : what.includes('adds') ? 'map vault new' : 'map vault';
    expect(heard.other).toEqual([toOther, map]);
    expect(heard.gm).toHaveLength(1);
  });

  it('is told by what became of theirs: one they see moved out of their sight goes, and one moved into it comes', async () => {
    await open();
    expect((await after(() => say('gm', 'light:update', { light: { ...HEARTH, x: 850.5 } }), { player: 2, other: 2 }))).toMatchObject({
      gm: ['updated hearth'], player: ['removed hearth', 'map none'], other: ['added hearth', 'map hearth vault'],
    });
    // No id and no time has this in it by chance.
    expect([table.gm, table.player].map((page) => page.heardOf('850.5'))).toEqual([true, false]);
    expect((await after(() => say('gm', 'lights:replace', { lights: [{ ...HEARTH, x: 300 }, { ...VAULT, x: 200 }] }), { player: 2, other: 2 }))).toMatchObject({
      player: ['all hearth vault', 'map hearth vault'], other: ['all none', 'map none'],
    });
  });

  it('is told to no player on a map without dynamic lighting', async () => {
    await open({ lightingEnabled: false });
    for (const edit of [() => say('gm', 'light:update', { light: { ...HEARTH, x: 300 } }), () => say('gm', 'light:remove', { lightId: HEARTH.id })]) {
      await after(edit);
      expect(table.members().map((member) => member.events())).toEqual([[], [], []]);
    }
  });

  it('is told of later as it was meant, where the pages could not be told at once', async () => {
    await open();
    clear();
    const reads = failReadsOfTellings();
    say('gm', 'light:update', { light: { ...VAULT, x: 800 } });
    await new Promise((resolve) => { setTimeout(resolve, 600); });
    reads.mend();
    await table.other.came(2);
    await table.gm.came(1, 'lights:replaced');
    await table.settled();
    expect(told(table.gm)).toEqual(['all hearth vault shuttered']);
    expect(told(table.other)).toEqual(['updated vault', 'map vault']);
    expect(table.player.events()).toEqual([]);
    expect(table.spectator.events()).toEqual([]);
  });
});

describe('several changes to the lights that could not be told as they were made', () => {
  /** Makes these changes while the pages can be told of none, and then has them told of all at once, on pages not known to hold any lights yet. */
  async function toldTogether(...changes: Array<() => unknown>): Promise<Record<Who, string[]>> {
    await open();
    for (const page of await campaignSockets(table.server.io, table.campaignId)) forgetLights(asPage(page));
    clear();
    const reads = failReadsOfTellings();
    for (const change of changes) {
      change();
      await new Promise((resolve) => { setTimeout(resolve, 600); });
    }
    reads.mend();
    await table.gm.came(1, 'lights:replaced');
    await table.settled();
    return { gm: told(table.gm), player: told(table.player), other: told(table.other), spectator: told(table.spectator) };
  }

  it('are told to nobody who sees none of them', async () => {
    const heard = await toldTogether(() => say('gm', 'light:update', { light: { ...VAULT, x: 800 } }), () => say('gm', 'light:update', { light: { ...VAULT, x: 850 } }));
    expect(heard).toEqual({ gm: ['all hearth vault shuttered'], player: [], other: ['all vault', 'map vault'], spectator: [] });
    expect(table.player.events()).toEqual([]);
  });

  it('are told as the whole list to whoever may have read it between them', async () => {
    const heard = await toldTogether(() => say('gm', 'light:remove', { lightId: HEARTH.id }), () => say('gm', 'light:add', { light: HEARTH }));
    expect(heard).toEqual({ gm: ['all vault shuttered hearth'], player: ['all hearth', 'map hearth'], other: [], spectator: [] });
  });
});

describe('the map sent again for a light', () => {
  it('is worked out for those it goes to and nobody else', async () => {
    await open();
    const asked: Array<string | undefined> = [];
    const { filterMapData, filterMapChange } = spiritLayer;
    jest.spyOn(spiritLayer, 'filterMapData').mockImplementation((...of) => { asked.push(of[3]); return filterMapData(...of); });
    jest.spyOn(spiritLayer, 'filterMapChange').mockImplementation((...of) => { asked.push(of[3]); return filterMapChange(...of); });
    const heard = await after(() => say('gm', 'light:update', { light: { ...VAULT, x: 800 } }), { gm: 1, other: 2 });
    expect(heard.other).toEqual(['updated vault', 'map vault']);
    expect(asked).toEqual([table.ids.other]);
  });
});

describe('a page that asks for the lights again and again', () => {
  it('is answered once for all it asks before it is, and again for what it asks after that', async () => {
    await open();
    clear();
    let answer: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { answer = resolve; });
    const reads = whenPagesAreRead(async (read) => { await held; return read(); });
    for (let i = 0; i < 5; i += 1) say('player', 'lights:request');
    await table.settledWhileHeldUp();
    answer();
    await table.player.came(1, 'lights:replaced');
    await table.settled();
    expect(told(table.player)).toEqual(['all hearth']);
    expect(reads.calls).toBe(1);
    say('player', 'lights:request');
    await table.player.came(2, 'lights:replaced');
    expect(told(table.player)).toEqual(['all hearth', 'all hearth']);
  });
});

describe('a token that comes to see other lights', () => {
  it.each<[string, Who]>([['its player', 'player'], ['the GM', 'gm']])('has them with what else it sees, put down by %s', async (_who, mover) => {
    await open();
    const heard = await after(() => say(mover, 'token.move.end', { tokenId: SCOUT, x: 12, y: 3 }), { player: 3 });
    expect(heard).toEqual({ gm: [], player: ['all vault'], other: [], spectator: [] });
    // With the word that it was put down, and no map.
    expect(table.player.events().map((e) => e.event)).toEqual(expect.arrayContaining(['lights:replaced', 'token.moved', 'token:appeared']));
  });

  it('hears of none while it is carried', async () => {
    await open();
    const heard = await after(async () => {
      say('gm', 'token.move.start', { tokenId: SCOUT });
      say('gm', 'token.move', { tokenId: SCOUT, x: 12, y: 3 });
      await table.player.came(1, 'token.moved');
    }, { gm: 0 });
    expect(heard).toEqual({ gm: [], player: [], other: [], spectator: [] });
    await after(() => say('gm', 'token.move.end', { tokenId: SCOUT, x: 3, y: 3 }), { player: 1 });
    expect(told(table.player)).toEqual([]);
  });

  it('nor does its player where another token is put down', async () => {
    await open();
    const heard = await after(() => say('gm', 'token.move.end', { tokenId: GUARD, x: 12, y: 3 }), { other: 1 });
    expect(heard).toEqual({ gm: [], player: [], other: [], spectator: [] });
    expect(table.player.events()).toEqual([]);
  });

  it.each<[string, () => Promise<unknown>, string[], string[]]>([
    ['the GM moves it with an edit', () => table.rest.gm.put(maps(`/tokens/${SCOUT}`)).send({ position: { x: 12, y: 3 } }), ['all vault', 'map vault'], ['map vault']],
    ['the GM hides it', () => table.rest.gm.put(maps(`/tokens/${SCOUT}`)).send({ visible: false }), ['removed hearth', 'map none'], []],
    ['the GM deletes it', () => table.rest.gm.delete(maps(`/tokens/${SCOUT}`)), ['removed hearth', 'map none'], []],
    ['the GM gives it to another player', () => table.rest.gm.put(maps(`/tokens/${SCOUT}`)).send({ controlledBy: table.ids.other }),
      ['removed hearth', 'map none'], ['added hearth', 'map hearth vault']],
  ])('has them ahead of the map when %s', async (_what, change, toPlayer, toOther) => {
    await open();
    const heard = await after(async () => ok(await change() as { status: number; body: unknown }), { player: 2, other: toOther.length });
    expect([heard.player, heard.other, heard.spectator]).toEqual([toPlayer, toOther, []]);
  });

  it('has them where a new token of theirs is put on the map', async () => {
    await open({ tokens: [] });
    const heard = await after(async () => ok(await table.rest.gm.post(maps('/tokens')).send({ name: 'Scout', position: { x: 3, y: 3 }, controlledBy: table.ids.player })), { player: 2 });
    expect([heard.player, heard.other]).toEqual([['added hearth', 'map hearth'], []]);
  });
});

describe('a map that changes about the lights', () => {
  it('gives a player the light behind a door that opens ahead of the map, and takes it as the door closes', async () => {
    await open();
    const turn = (type: WallSegment['type']) => () => say('gm', 'wall:update', { segment: { ...DOOR, type } });
    const opened = await after(turn('door-open'), { player: 3, other: 3, spectator: 2 });
    expect([opened.player, opened.other]).toEqual([['added vault', 'map hearth vault'], ['added hearth', 'map hearth vault']]);
    const closed = await after(turn('door-closed'), { player: 3, other: 3, spectator: 2 });
    expect([closed.player, closed.other]).toEqual([['removed vault', 'map hearth'], ['removed hearth', 'map vault']]);
  });

  it('says nothing of a light where a door that shows none is opened', async () => {
    await open({ lights: [HEARTH] });
    const heard = await after(() => say('gm', 'wall:update', { segment: { ...DOOR, type: 'door-locked' } }));
    expect([heard.player, heard.other]).toEqual([[], []]);
    expect(table.player.events()).toEqual([]);
  });

  it('gives and takes them as dynamic lighting is switched', async () => {
    await open({ lightingEnabled: false });
    const light = (enabled: boolean) => async () => ok(await table.rest.gm.put(maps('/lighting')).send({ enabled }));
    const on = await after(light(true), { player: 3, other: 3, spectator: 2 });
    expect([on.player, on.other, on.spectator]).toEqual([['added hearth', 'map hearth'], ['added vault', 'map vault'], ['map none']]);
    // Before the switch, so nothing is drawn lit from no light; and taken after it, so nothing goes dark.
    expect(table.player.events().map((e) => e.event)).toEqual(['light:added', 'map:settings:updated', 'map.changed']);
    const off = await after(light(false), { player: 3, other: 3, spectator: 2 });
    expect([off.player, off.other, off.spectator]).toEqual([['removed hearth', 'map none'], ['removed vault', 'map none'], ['map none']]);
    expect(table.player.events().map((e) => e.event)).toEqual(['map:settings:updated', 'light:removed', 'map.changed']);
  });

  it('sends only theirs where they stand once the map is another size', async () => {
    await open();
    const heard = await after(async () => ok(await table.rest.gm.put(maps()).send({ gridSize: 100 })), { gm: 3, player: 3, other: 3, spectator: 2 });
    expect([heard.player, heard.other, heard.spectator]).toEqual([['updated hearth', 'map hearth'], ['updated vault', 'map vault'], ['map none']]);
    expect(table.player.heardOf(VAULT.id)).toBe(false);
  });

  it('carries only theirs as the table moves to it, which the page then asks for', async () => {
    await open();
    const other = await table.anotherMap({ fogEnabled: false });
    const moveTo = (mapId: string) => async () => ok(await table.rest.gm.put(`/api/campaigns/${table.campaignId}/maps/${mapId}/set-current`));
    await after(moveTo(other.id), { player: 1, other: 1, spectator: 1 });
    const back = await after(moveTo(table.mapId), { player: 1, other: 1, spectator: 1 });
    expect([back.player, back.other, back.spectator]).toEqual([['map hearth'], ['map vault'], ['map none']]);
    clear();
    await asked();
    expect(told(table.player)).toEqual(['all hearth']);
  });
});

describe('a page of a member whose request over REST is answered', () => {
  const door = (type: WallSegment['type']) => say('gm', 'wall:update', { segment: { ...DOOR, type } });
  /** The door as the table was last told of it, once it has been. */
  const doorIs = (times: number) => table.player.came(times, 'wall:updated');

  it.each<[string, string, (body: unknown) => LightSource[]]>([
    ['the map', '', (body) => (body as { map: { lights: LightSource[] } }).map.lights],
    ['its lights', '/lights', (body) => (body as { lights: LightSource[] }).lights],
  ])('with %s while a door is open that closes before anyone is told of the lights behind it, has them as they are', async (_what, path, lightsIn) => {
    await open();
    sightSentLater();
    door('door-open');
    await doorIs(1);
    const res = await table.rest.player.get(maps(path));
    ok(res);
    expect(lightsIn(res.body)).toEqual([HEARTH, VAULT]);
    // Its page holds them too from here on, so that what becomes of them is told.
    await table.player.came(1, 'lights:replaced');
    expect(told(table.player)).toEqual(['all hearth vault']);
    expect((await after(() => door('door-closed'), { gm: 1, player: 3, other: 2, spectator: 2 })).player).toEqual(['removed vault', 'map hearth']);
  });

  it('is told of the lights that changed since it was read, and nobody else is', async () => {
    await open();
    const answered = (lights: LightSource[], ago: number) => after(
      () => tellLightsSince(table.server.io, table.campaignId, table.mapId, table.ids.player, { lights, readAt: sightChangesOf(table.mapId) - ago }), { gm: 0 }
    );
    const nobody = { gm: [], player: [], other: [], spectator: [] };
    expect(await answered([HEARTH, VAULT], 1)).toEqual({ ...nobody, player: ['all hearth'] });
    expect(await answered([HEARTH], 1)).toEqual(nobody);
    expect(await answered([HEARTH], 0)).toEqual(nobody);
  });
});

describe('a member whose pages wait to be told of lights they were just answered with', () => {
  const NEW = light(8, 350);
  /** Stored without a word to anyone, so that a request is answered with what no page was told. */
  const storeLights = (lights: LightSource[]) => prisma.map.update({ where: { id: table.mapId }, data: { lights: toJson(lights) } });
  const ask = async () => {
    const res = await table.rest.player.get(maps('/lights'));
    ok(res);
    return (res.body as { lights: LightSource[] }).lights.map((l) => nameOf(l.id)).join(' ');
  };
  /** `work`, done while the map's turn is somebody else's. */
  async function whileItsTurnIsHeld(work: () => Promise<void>): Promise<void> {
    let over = () => { /* set below */ };
    const held = inMapTurn(table.campaignId, table.mapId, () => new Promise<void>((done) => { over = done; }));
    try {
      await work();
    } finally {
      over();
      await held;
    }
  }

  it('is answered again meanwhile, and told once for all that was the same', async () => {
    await open();
    const turns = jest.spyOn(mapTokens, 'tellInMapTurn');
    await storeLights([HEARTH, NEW]);
    await whileItsTurnIsHeld(async () => {
      for (let i = 0; i < 25; i += 1) expect(await ask()).toBe('hearth new');
      expect(told(table.player)).toEqual([]);
      expect(turns).toHaveBeenCalledTimes(1);
    });
    await table.player.came(1, 'lights:replaced');
    await backgroundWork.finished();
    expect(told(table.player)).toEqual(['all hearth new']);
    expect(turns.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('is told what is theirs once more where a later answer was another', async () => {
    await open();
    await storeLights([HEARTH, NEW]);
    await whileItsTurnIsHeld(async () => {
      expect(await ask()).toBe('hearth new');
      await storeLights([NEW]);
      expect(await ask()).toBe('new');
      expect(await ask()).toBe('new');
      await storeLights([HEARTH]);
      expect(await ask()).toBe('hearth');
      expect(told(table.player)).toEqual([]);
    });
    await table.player.came(2, 'lights:replaced');
    await backgroundWork.finished();
    // Its page goes by whichever answer it took last, so it is told though it was last sent these.
    expect(told(table.player)).toEqual(['all hearth', 'all hearth']);
  });
});

describe('a light under the fog', () => {
  // One in either room, on neither token's own square, which shows over the
  // fog. They light columns 7 and 8, and 12 and 13, of the rows either side of
  // the middle.
  const LANTERN = light(9, 400, { dimRadius: 1 });
  const EMBER = { ...VAULT, x: 650, dimRadius: 1 };
  const [LIT, DARK, FAR] = [square(7, 5), square(1, 9), square(3, 9)];
  const covered: Setting = { fogEnabled: true, revealed: [DARK], lights: [LANTERN, EMBER] };
  const uncovered: Setting = { ...covered, revealed: [DARK, LIT] };
  const OPERATIONS: Array<[string, (op: 'reveal' | 'hide', cells: number[]) => () => unknown]> = [
    ['over the socket', (op, cells) => () => say('gm', 'fog:operation', { operation: { op, cells } })],
    ['over REST', (op, cells) => async () => ok(await table.rest.gm.post(maps('/fog/operation')).send({ op, cells }))],
  ];

  it('is not sent to a player who sees its glow on covered squares alone', async () => {
    await open(covered);
    await asked();
    expect(everyone.map((who) => told(table[who]))).toEqual([['all lantern vault'], ['all none'], ['all none'], ['all none']]);
    for (const [path, lights] of [['', (body: { map: { lights: unknown } }) => body.map.lights], ['/lights', (body: { lights: unknown }) => body.lights]] as const) {
      const res = await table.rest.player.get(maps(path));
      ok(res);
      expect(lights(res.body as never)).toEqual([]);
    }
  });

  it.each(OPERATIONS)('comes as the GM reveals a square it lights, and goes as they cover it again, %s', async (_how, operation) => {
    await open(covered);
    const shown = await after(operation('reveal', [LIT]), { player: 2 });
    expect(shown).toEqual({ gm: [], player: ['added lantern'], other: [], spectator: [] });
    // With the fog, so the square is not dark until it is told of the light.
    expect(table.player.events().map((e) => e.event)).toEqual(['light:added', 'fog:cells']);
    const hidden = await after(operation('hide', [LIT]), { player: 2 });
    expect(hidden).toEqual({ gm: [], player: ['removed lantern'], other: [], spectator: [] });
    expect(table.player.events().map((e) => e.event)).toEqual(['light:removed', 'fog:cells']);
  });

  it('is not told of by a change of the fog that shows none of its glow, though it shows another', async () => {
    await open(covered);
    const heard = await after(() => say('gm', 'fog:operation', { operation: { op: 'reveal', cells: [FAR, square(12, 5)] } }), { player: 1, other: 2 });
    expect(table.player.events().map((e) => e.event)).toEqual(['fog:cells']);
    expect(heard.other).toEqual(['added vault']);
  });

  it.each<[string, Setting, number]>([
    ['changes no square a light reaches', { ...covered, revealed: [DARK] }, FAR],
    ['is of a map whose lights are all off', { ...covered, lights: [{ ...LANTERN, enabled: false }] }, LIT],
    ['is of a map without dynamic lighting', { ...covered, lightingEnabled: false }, LIT],
  ])('is not worked out again by a change of the fog that %s', async (_what, setting, cell) => {
    await open(setting);
    // Whoever's sight is worked out for it, the map is read for that first.
    const reads = whenPagesAreRead((read) => read());
    for (const op of ['reveal', 'hide']) {
      await after(() => say('gm', 'fog:operation', { operation: { op, cells: [cell] } }));
      expect(table.members().map((member) => member.events().map((e) => e.event))).toEqual([['fog:cells'], ['fog:cells'], ['fog:cells']]);
    }
    expect(reads.calls).toBe(0);
  });

  it('is told of nobody by a change of the fog that uncovers a creature far from every light', async () => {
    await open({ ...covered, globalIllumination: true, tokens: [token(SCOUT, 3, 3, { controlledBy: table.ids.player }), token('beast', 3, 9)] });
    const heard = await after(() => say('gm', 'fog:operation', { operation: { op: 'reveal', cells: [FAR] } }), { player: 2 });
    expect(heard).toEqual({ gm: [], player: [], other: [], spectator: [] });
    expect(table.player.events().map((e) => e.event)).toEqual(['fog:cells', 'token:appeared']);
  });

  it('is changed, added and deleted by the GM with no word to anyone else', async () => {
    await open(covered);
    const { id: _id, ...rest } = LANTERN;
    for (const edit of [
      () => say('gm', 'light:update', { light: { ...LANTERN, x: 380 } }),
      () => say('gm', 'light:update', { light: { ...LANTERN, color: '#66ccff' } }),
      () => say('gm', 'light:update', { light: { ...LANTERN, enabled: false } }),
      () => say('gm', 'light:add', { light: { ...rest, id: id(8) } }),
      () => say('gm', 'light:remove', { lightId: LANTERN.id }),
    ]) {
      await after(edit, { gm: 1 });
      expect(table.members().map((member) => member.events())).toEqual([[], [], []]);
    }
  });

  it('comes as the fog is switched off, and goes as it is switched on', async () => {
    await open(covered);
    const fog = (fogEnabled: boolean) => async () => ok(await table.rest.gm.put(maps()).send({ fogEnabled }));
    const off = await after(fog(false), { gm: 2, player: 3, other: 3, spectator: 2 });
    expect([off.player, off.other, off.spectator]).toEqual([['added lantern', 'map lantern'], ['added vault', 'map vault'], ['map none']]);
    const on = await after(fog(true), { gm: 3, player: 4, other: 4, spectator: 3 });
    expect([on.player, on.other, on.spectator]).toEqual([['removed lantern', 'map none'], ['removed vault', 'map none'], ['map none']]);
  });

  it('goes with the fog that starts again on a map of another size', async () => {
    await open(uncovered);
    await asked();
    expect(told(table.player)).toEqual(['all lantern']);
    const heard = await after(async () => ok(await table.rest.gm.put(maps()).send({ width: 21 })), { gm: 2, player: 3 });
    expect(heard.player).toEqual(['removed lantern', 'map none']);
    expect(table.player.events()[0].event).toBe('fog:cells');
  });

  it('comes with a creature they see that is put down in its glow, and goes with it', async () => {
    // Its middle is on the square before the glow, and its edge in it.
    const beast = (x: number) => token('beast', x, 5, { size: { width: 3, height: 1 } });
    await open({
      ...covered, globalIllumination: true, revealed: [square(6, 5), square(2, 5)],
      tokens: [token(SCOUT, 3, 3, { controlledBy: table.ids.player }), beast(1)],
    });
    const drop = (x: number) => () => say('gm', 'token.move.end', { tokenId: 'beast', x, y: 5 });
    const there = await after(drop(5), { player: 2 });
    expect(there).toMatchObject({ player: ['added lantern'], other: [], spectator: [] });
    const back = await after(drop(1), { player: 2 });
    expect(back).toMatchObject({ player: ['removed lantern'], other: [], spectator: [] });
  });

  it('is told of later, where the pages could not be told as the square was revealed', async () => {
    await open(covered);
    clear();
    const reads = failReadsOfTellings();
    say('gm', 'fog:operation', { operation: { op: 'reveal', cells: [LIT] } });
    await new Promise((resolve) => { setTimeout(resolve, 600); });
    reads.mend();
    await table.player.came(1, 'map.changed');
    await table.settled();
    expect(told(table.player)).toEqual(['added lantern', 'map lantern']);
    expect(table.other.heardOf(LANTERN.id) || table.spectator.heardOf(LANTERN.id)).toBe(false);
  });
});

describe('a member whose role changes', () => {
  it('is sent the lights of the new one', async () => {
    await open();
    const role = (to: string) => async () => ok(await table.rest.gm.put(`/api/campaigns/${table.campaignId}/members/${table.ids.player}/role`).send({ role: to }));
    const watching = await after(role('SPECTATOR'), { player: 3 });
    expect(watching.player).toEqual(['all none', 'map none']);
    const playing = await after(role('PLAYER'), { player: 3 });
    expect(playing.player).toEqual(['all hearth', 'map hearth']);
  });

  it('keeps a player who hands the GM seat over to the lights their own tokens see', async () => {
    await open();
    const seat = (who: 'gm' | 'other') => async () => ok(await table.rest.gm.put(`/api/campaigns/${table.campaignId}/gm`).send({ userId: table.ids[who] }));
    try {
      const heard = await after(seat('other'), { gm: 3, player: 1, other: 3, spectator: 1 });
      expect(heard.gm).toEqual(['all none', 'map none']);
      expect(heard.other).toEqual(['all hearth vault shuttered', 'map hearth vault shuttered']);
      expect(heard.player).toEqual(['map hearth']);
    } finally {
      await after(seat('gm'));
    }
  });
});
