/**
 * What players are sent of a lit map is worked out one after another, and the
 * server sees to everybody else in between.
 *
 * On a map of thousands of walls it takes seconds, and the server has one
 * thread. So it is worked out ahead of sending any of it, a step at a time.
 * What is sent, and in which order, is as it would be with no pause; what
 * changes who may be sent what during one is not sent past; and a page that
 * asks for the map is not answered with one older than what it was just told.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { foggedTable, soon, square, token, type FoggedTable, type Sent, type Who } from '../../__tests__/helpers/foggedTable';
import { prisma } from '../../__tests__/helpers/db';
import type { LightSource, WallSegment } from '../../types/walls';
import { THREAD_HELD, type InSteps } from '../../utils/inSteps';
import { toJson } from '../../utils/prisma-json';
import * as spiritLayer from '../../utils/spirit-layer';
import type { AuthenticatedSocket } from '../auth';
import { campaignSockets } from '../utils';

jest.setTimeout(30000);

let table: FoggedTable;
beforeAll(async () => { table = await foggedTable('worked-out-ahead'); });
afterAll(async () => { await table?.close(); });
afterEach(() => { jest.restoreAllMocks(); });

const id = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
const DOOR: WallSegment = { id: id(1), x1: 500, y1: 200, x2: 500, y2: 300, type: 'door-closed' };
const WALLS: WallSegment[] = [
  { id: id(2), x1: 500, y1: 0, x2: 500, y2: 200, type: 'wall' }, DOOR,
  { id: id(3), x1: 500, y1: 300, x2: 500, y2: 500, type: 'wall' },
];
const light = (n: number, x: number): LightSource => ({ id: id(n), x, y: 250, brightRadius: 1, dimRadius: 3, color: '#ffcc66', enabled: true });
const [HEARTH, VAULT] = [light(5, 250), light(6, 750)];
const SCOUT = 'scout';

/** Two rooms with a door between them, a player's token and a creature in each, and every page open on them with nothing told of yet. */
async function open(over: Record<string, unknown> = {}): Promise<void> {
  await table.set({
    fogEnabled: false, lightingEnabled: true, wallSegments: toJson(WALLS), lights: toJson([HEARTH, VAULT]),
    tokens: [
      token(SCOUT, 3, 3, { controlledBy: table.ids.player }), token('guard', 16, 3, { controlledBy: table.ids.other }),
      token('rat', 5, 4), token('bat', 14, 4),
    ],
    ...over,
  });
  await table.told(() => { for (const who of ['gm', 'player', 'other', 'spectator'] as const) say(who, 'lights:request'); }, { gm: 1, player: 1, other: 1, spectator: 1 });
  for (const who of ['gm', 'player', 'other', 'spectator'] as const) table[who].clear();
}
const say = (who: Who, event: string, data: Record<string, unknown> = {}) => { table[who].client.emit(event, { mapId: table.mapId, ...data }); };
const mapPath = (path = '') => `/api/campaigns/${table.campaignId}/maps/${table.mapId}${path}`;
const connections = async () => (await campaignSockets(table.server.io, table.campaignId)) as unknown as AuthenticatedSocket[];

/** Everything the server sends the pages of the table while a change is made and told, in the order it sends it, with when it was changed left out. */
async function sentBy(change: () => unknown, sent: Sent): Promise<string[]> {
  const order: string[] = [];
  const spies = (await connections()).map((page) => {
    const emit = page.emit.bind(page) as (...all: unknown[]) => boolean;
    return jest.spyOn(page, 'emit').mockImplementation(((...all: unknown[]) => {
      order.push(`${page.userId} ${JSON.stringify(all, (key, value: unknown) => (key === 'updatedAt' ? undefined : value))}`);
      return emit(...all);
    }) as never);
  });
  await table.told(change, sent);
  for (const spy of spies) spy.mockRestore();
  return order;
}

it.each<[string, Record<string, unknown>, () => unknown, Sent, string[]]>([
  ['a token put down in another room', {}, () => say('player', 'token.move.end', { tokenId: SCOUT, x: 12, y: 3 }), { player: 5 }, ['lights:replaced', 'token.moved', 'token:appeared']],
  ['the lights replaced', {}, () => say('gm', 'lights:replace', { lights: [{ ...HEARTH, x: 300 }, { ...VAULT, x: 700 }] }), { player: 2, other: 2 }, ['light:updated', 'map.changed']],
  ['a door opened', {}, () => say('gm', 'wall:update', { segment: { ...DOOR, type: 'door-open' } }), { player: 3, other: 3, spectator: 2 }, ['wall:updated', 'light:added', 'map.changed']],
  ['the fog taken off a lit square with a creature on it', { fogEnabled: true, revealed: [], lights: toJson([{ ...HEARTH, x: 300, dimRadius: 1 }, VAULT]) }, () => say('gm', 'fog:operation', { operation: { op: 'reveal', cells: [square(5, 4)] } }), { player: 3, other: 1, spectator: 1 },
    ['light:added', 'fog:cells', 'token:appeared']],
  ['the map made larger', {}, () => table.rest.gm.put(mapPath()).send({ gridSize: 100 }), { gm: 3, player: 3, other: 3, spectator: 2 }, ['walls:replaced', 'light:updated', 'map.changed']],
  ['dynamic lighting switched on', { lightingEnabled: false }, () => table.rest.gm.put(mapPath('/lighting')).send({ enabled: true }), { player: 3, other: 3, spectator: 2 }, ['light:added', 'map:settings:updated', 'map.changed']],
])('sends each page the same in the same order, whether or not others are seen to meanwhile: %s', async (_what, setting, change, sent, toPlayer) => {
  const told: string[][] = [];
  for (const atMostMs of [Infinity, 0]) {
    jest.replaceProperty(THREAD_HELD, 'atMostMs', atMostMs);
    await open(setting);
    told.push(await sentBy(change, sent));
    expect([...new Set(table.player.events().map((e) => e.event))]).toEqual(expect.arrayContaining(toPlayer));
  }
  expect(told[1]).toEqual(told[0]);
});

it('sees to others between one player and the next, and between the tokens they are sent and the lights', async () => {
  await open();
  jest.replaceProperty(THREAD_HELD, 'atMostMs', 0);
  let [turns, going] = [0, true];
  const other = () => { turns += 1; if (going) setImmediate(other); };
  /** Whose part was begun, and at which turn of the thread. */
  const begun: Array<{ who: string | undefined; what: string; turn: number }> = [];
  const workOut = spiritLayer.tokensAndLightsSentTo;
  jest.spyOn(spiritLayer, 'tokensAndLightsSentTo').mockImplementation(function* (map, role, spirits, userId) {
    begun.push({ who: userId, what: 'tokens', turn: turns });
    const theirs = yield* workOut(map, role, spirits, userId);
    return { ...theirs, lights: function* () { begun.push({ who: userId, what: 'lights', turn: turns }); return yield* theirs.lights(); } };
  });
  setImmediate(other);
  await table.told(() => say('gm', 'token.move.end', { tokenId: 'rat', x: 6, y: 4 }), { player: 1 });
  going = false;
  // The tokens after the drop and the lights, and then the tokens before it, of each of the three who are not the GM.
  expect(begun.map(({ what }) => what)).toEqual(['tokens', 'lights', 'tokens', 'tokens', 'lights', 'tokens', 'tokens', 'lights', 'tokens']);
  const [first, second, third] = [begun.slice(0, 3), begun.slice(3, 6), begun.slice(6)];
  expect(new Set([first, second, third].map((share) => share[0].who)).size).toBe(3);
  for (const [tokens, lights] of [first, second, third]) expect(lights.turn).toBeGreaterThan(tokens.turn);
  expect(second[0].turn).toBeGreaterThan(first[2].turn);
  expect(third[0].turn).toBeGreaterThan(second[2].turn);
});

describe('an answer to a page that asks for the map, while something is told of it', () => {
  /** Has the page's first answer worked out only once `change` has reached it. */
  function toldMeanwhile(which: 'filterMapData' | 'lightsSentTo', change: () => unknown, event: string): void {
    jest.replaceProperty(THREAD_HELD, 'atMostMs', 0);
    let asked = 0;
    const held = function* <T>(work: InSteps<T>): InSteps<T> {
      asked += 1;
      if (asked === 1) {
        change();
        while (table.player.events(event).length === 0) yield;
      }
      return yield* work;
    };
    if (which === 'filterMapData') {
      const workOut = spiritLayer.filterMapData;
      jest.spyOn(spiritLayer, 'filterMapData').mockImplementation((...of) => held(workOut(...of)));
    } else {
      const workOut = spiritLayer.lightsSentTo;
      jest.spyOn(spiritLayer, 'lightsSentTo').mockImplementation((...of) => held(workOut(...of)));
    }
  }

  it('does not give it back a creature it has just been told is gone', async () => {
    await open();
    toldMeanwhile('filterMapData', () => say('gm', 'token.move.end', { tokenId: 'rat', x: 14, y: 6 }), 'token:disappeared');
    const res = await table.rest.player.get(mapPath());
    expect(res.status).toBe(200);
    expect((res.body as { map: { tokens: Array<{ id: string }> } }).map.tokens.map((t) => t.id)).toEqual([SCOUT]);
  });

  it('does not give it back a light it has just been told is gone', async () => {
    await open();
    toldMeanwhile('lightsSentTo', () => say('gm', 'light:remove', { lightId: HEARTH.id }), 'light:removed');
    const res = await table.rest.player.get(mapPath('/lights'));
    expect(res.status).toBe(200);
    expect((res.body as { lights: LightSource[] }).lights).toEqual([]);
  });
});

describe('what changes who may be sent what while it is worked out', () => {
  const GHOST = 'ghost';
  /** Goes on working out what players are sent of a drop only once `change` has come about. */
  function changedMeanwhile(change: () => Promise<unknown>): void {
    jest.replaceProperty(THREAD_HELD, 'atMostMs', 0);
    let state: 'before' | 'on its way' | 'made' = 'before';
    const workOut = spiritLayer.tokensAndLightsSentTo;
    jest.spyOn(spiritLayer, 'tokensAndLightsSentTo').mockImplementation(function* (...asked) {
      if (state === 'before') {
        state = 'on its way';
        void change().finally(() => { state = 'made'; });
      }
      const theirs = yield* workOut(...asked);
      return { ...theirs, lights: function* () { while (state !== 'made') yield; return yield* theirs.lights(); } };
    });
  }

  it('sends a player nothing of the spirit plane once the GM has hidden it', async () => {
    await open({ lightingEnabled: false, tokens: [token(GHOST, 5, 4, { layer: 'spirit' })] });
    await prisma.campaign.update({ where: { id: table.campaignId }, data: { spiritLayerEnabled: true } });
    const drop = (x: number) => () => say('gm', 'token.move.end', { tokenId: GHOST, x, y: 4 });
    await table.told(drop(6), { gm: 1, player: 1 });
    expect(table.player.storyOf(GHOST)).toContain('moved 6,4');
    for (const who of ['gm', 'player'] as const) table[who].clear();
    changedMeanwhile(async () => {
      say('gm', 'spirit_layer.toggle', { visible: false });
      await table.player.came(1, 'spirit_layer.toggled');
    });
    await table.told(drop(7), { gm: 4, player: 3 });
    expect(table.gm.storyOf(GHOST)).toContain('moved 7,4');
    expect(table.player.storyOf(GHOST)).toEqual(['map without']);
  });

  it('sends one who hands the GM seat over what a player is sent', async () => {
    await open({ lightingEnabled: false, tokens: [token(GHOST, 5, 4, { layer: 'spirit' })] });
    table.gm.clear();
    let handedOver: Promise<{ status: number }> | undefined;
    changedMeanwhile(async () => {
      handedOver = table.rest.gm.put(`/api/campaigns/${table.campaignId}/gm`).send({ userId: table.ids.other }).then((res) => res);
      const formerGm = (await connections()).find((page) => page.userId === table.ids.gm);
      await soon(() => formerGm?.role === 'PLAYER');
    });
    try {
      await table.told(() => say('gm', 'token.move.end', { tokenId: GHOST, x: 6, y: 4 }), { gm: 1, other: 2 });
      expect((await handedOver)?.status).toBe(200);
      expect(table.other.storyOf(GHOST)).toContain('moved 6,4');
      expect(table.gm.storyOf(GHOST).filter((told) => told !== 'map without')).toEqual([]);
    } finally {
      jest.restoreAllMocks();
      await table.told(() => table.rest.gm.put(`/api/campaigns/${table.campaignId}/gm`).send({ userId: table.ids.gm }), {});
    }
  });
});
