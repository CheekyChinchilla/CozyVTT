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

import { foggedTable, soon, square, token, type FoggedTable, type Listener, type Sent, type Who } from '../../__tests__/helpers/foggedTable';
import { prisma } from '../../__tests__/helpers/db';
import { failReadsOfTellings, whenPagesAreRead } from '../../__tests__/helpers/tellingReads';
import type { LightSource, WallSegment } from '../../types/walls';
import { THREAD_HELD, type InSteps } from '../../utils/inSteps';
import { tellInMapTurn, writersWaitingFor } from '../../utils/mapTokens';
import { toJson } from '../../utils/prisma-json';
import * as spiritLayer from '../../utils/spirit-layer';
import { tableOf, toldApart } from '../readAgain';
import { asPage, campaignSockets } from '../utils';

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
const connections = async () => (await campaignSockets(table.server.io, table.campaignId)).map(asPage);

/** Has a member's page join the table again, once its connection was closed or taken out of the campaign. */
async function rejoin(who: Who): Promise<void> {
  const { client } = table[who];
  if (!client.connected) {
    const connected = new Promise<void>((resolve) => { client.once('connected', () => { resolve(); }); });
    client.connect();
    await connected;
  }
  client.emit('authenticate', { campaignId: table.campaignId });
  await table[who].came(1, 'authenticated');
  await table.settled();
}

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
  /**
   * Has the read a page's answer is made of end only once `change` has been
   * told, so that what it read is from before. Counts such reads, of which the
   * first `times` meet one.
   */
  function toldMeanwhile(change: (read: number) => unknown, told: (read: number) => Promise<unknown>, times = 1): { made: number } {
    const reads = { made: 0 };
    const ask = spiritLayer.getSpiritVisibility;
    jest.spyOn(spiritLayer, 'getSpiritVisibility').mockImplementation(async (...of) => {
      reads.made += 1;
      const read = reads.made;
      if (read <= times) {
        change(read);
        await told(read);
        // A change that waits for the map's turn has it only once this read is answered.
        await (writersWaitingFor(table.mapId) > 0 ? table.settledWhileHeldUp() : table.settled());
      }
      return ask(...of);
    });
    return reads;
  }
  const lightsIn = (path: string, body: unknown) => (path ? body as { lights: LightSource[] } : (body as { map: { lights: LightSource[] } }).map).lights;

  it('does not give it back a creature it has just been told is gone', async () => {
    await open();
    const reads = toldMeanwhile(() => say('gm', 'token.move.end', { tokenId: 'rat', x: 14, y: 6 }), () => table.player.came(1, 'token:disappeared'));
    const res = await table.rest.player.get(mapPath());
    expect(res.status).toBe(200);
    expect((res.body as { map: { tokens: Array<{ id: string }> } }).map.tokens.map((t) => t.id)).toEqual([SCOUT]);
    expect(reads.made).toBe(2);
  });

  it.each(['', '/lights'])('does not give it back a light it has just been told is gone: %s', async (path) => {
    await open();
    const reads = toldMeanwhile(() => say('gm', 'light:remove', { lightId: HEARTH.id }), () => table.player.came(1, 'light:removed'));
    const res = await table.rest.player.get(mapPath(path));
    expect(res.status).toBe(200);
    expect(lightsIn(path, res.body)).toEqual([]);
    expect(reads.made).toBe(2);
  });

  it.each(['', '/lights'])('is given though it is told something each time it is read, in the map’s turn the last time: %s', async (path) => {
    await open();
    const moved = (read: number) => ({ ...HEARTH, x: 250 + 10 * read });
    const reads = toldMeanwhile(
      (read) => say('gm', 'light:update', { light: moved(read) }),
      // What is sent during the last read waits for the turn it is made in.
      (read) => (read < 3 ? table.player.came(read, 'light:updated') : soon(() => writersWaitingFor(table.mapId) > 0)), Infinity,
    );
    const res = await table.rest.player.get(mapPath(path));
    expect(res.status).toBe(200);
    expect(lightsIn(path, res.body)).toEqual([moved(2)]);
    expect(reads.made).toBe(3);
    await table.player.came(3, 'light:updated');
    expect(table.player.events('light:updated').at(-1)?.data).toEqual({ mapId: table.mapId, light: moved(3) });
  });

  it.each(['', '/lights'])('is word to ask again where the campaign’s table changed each time it was read, and holds nothing of the map: %s', async (path) => {
    await open();
    const reads = toldMeanwhile(() => { toldApart(tableOf(table.campaignId)); }, () => Promise.resolve(), Infinity);
    const res = await table.rest.player.get(mapPath(path));
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: 'Service Unavailable', message: 'The map could not be read just then. Try again in a moment.' });
    expect(reads.made).toBe(3);
    jest.restoreAllMocks();
    const again = await table.rest.player.get(mapPath(path)).expect(200);
    expect(lightsIn(path, again.body)).toEqual([HEARTH]);
  });

  // A longer wait for it would tell them that something they are not sent had changed.
  it.each<[string, string, () => unknown, Sent]>(['', '/lights'].flatMap((path): Array<[string, string, () => unknown, Sent]> => [
    [path, 'a light they do not see is moved', () => say('gm', 'light:update', { light: { ...VAULT, x: 800 } }), { gm: 1, other: 2 }],
    [path, 'a light they do not see is deleted', () => say('gm', 'light:remove', { lightId: VAULT.id }), { gm: 1, other: 2 }],
    [path, 'a light they do not see is added', () => say('gm', 'light:add', { light: light(8, 800) }), { gm: 1, other: 2 }],
    [path, 'a creature they do not see is put down', () => say('gm', 'token.move.end', { tokenId: 'bat', x: 14, y: 6 }), { gm: 1, other: 1 }],
  ]))('is made of its first read where nothing was told them: %s, as %s', async (path, _what, change, sent) => {
    await open();
    const reads = toldMeanwhile(change, async () => { await table.gm.came(sent instanceof Object ? sent.gm ?? 0 : sent); await table.other.came(sent instanceof Object ? sent.other ?? 0 : sent); });
    const res = await table.rest.player.get(mapPath(path));
    expect(res.status).toBe(200);
    expect(lightsIn(path, res.body)).toEqual([HEARTH]);
    expect(table.other.events().length).toBeGreaterThan(0);
    expect(table.player.events()).toEqual([]);
    expect(reads.made).toBe(1);
  });

  it.each(['', '/lights'])('is a refusal for a member taken out of the campaign meanwhile: %s', async (path) => {
    await open();
    const removed: number[] = [];
    toldMeanwhile(() => undefined, async () => {
      removed.push((await table.rest.gm.delete(`/api/campaigns/${table.campaignId}/members/${table.ids.other}`)).status);
    });
    try {
      const res = await table.rest.other.get(mapPath(path));
      expect(removed).toEqual([200]);
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).not.toContain(VAULT.id);
    } finally {
      jest.restoreAllMocks();
      await prisma.campaignMembership.create({ data: { userId: table.ids.other, campaignId: table.campaignId, role: 'PLAYER', characterIds: [] } });
      await rejoin('other');
    }
  });
});

describe('requests for the map that overlap', () => {
  /** Watches the maps that are worked out for a request: how many are part done at once, and how often others had the thread meanwhile. */
  function watched(): { most: number; begun: number; others: number; stop: () => void } {
    jest.replaceProperty(THREAD_HELD, 'atMostMs', 0);
    const seen = { most: 0, begun: 0, others: 0, stop: () => { going = false; } };
    let [partDone, going] = [0, true];
    const workOut = spiritLayer.filterMapData;
    jest.spyOn(spiritLayer, 'filterMapData').mockImplementation(function* (...of) {
      seen.begun += 1;
      partDone += 1;
      seen.most = Math.max(seen.most, partDone);
      try {
        for (let step = 0; step < 20; step += 1) yield;
        return yield* workOut(...of);
      } finally {
        partDone -= 1;
      }
    });
    const other = () => { if (partDone > 0) seen.others += 1; if (going) setImmediate(other); };
    setImmediate(other);
    return seen;
  }

  it('are worked out one after another, whoever asks, with others seen to meanwhile', async () => {
    await open();
    const seen = watched();
    const answers = await Promise.all([
      table.rest.player.get(mapPath()), table.rest.other.get(mapPath()), table.rest.spectator.get(mapPath()),
      table.rest.player.put(mapPath(`/tokens/${SCOUT}`)).send({ rotation: 90 }),
    ]);
    seen.stop();
    expect(answers.map((res) => res.status)).toEqual([200, 200, 200, 200]);
    expect(seen.begun).toBeGreaterThanOrEqual(4);
    expect(seen.most).toBe(1);
    expect(seen.others).toBeGreaterThanOrEqual(seen.begun * 20);
  });

  it('are read one after another where one member sends them, so that as many maps are not held at once', async () => {
    await open();
    let [reading, most] = [0, 0];
    const ask = spiritLayer.getSpiritVisibility;
    jest.spyOn(spiritLayer, 'getSpiritVisibility').mockImplementation(async (...of) => {
      reading += 1;
      most = Math.max(most, reading);
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      reading -= 1;
      return ask(...of);
    });
    const answers = await Promise.all(Array.from({ length: 6 }, (_, i) => table.rest.player.get(mapPath(i % 2 ? '/lights' : ''))));
    expect(answers.map((res) => res.status)).toEqual(Array.from({ length: 6 }, () => 200));
    expect(most).toBe(1);
  });
});

describe('a page that is gone before what it is sent is worked out', () => {
  it('has no more of it done, and the others are sent theirs', async () => {
    await open();
    jest.replaceProperty(THREAD_HELD, 'atMostMs', 0);
    const work = { begun: false, stepsAfterwards: 0 };
    const page = (await connections()).find((socket) => socket.userId === table.ids.other);
    const workOut = spiritLayer.lightsSentTo;
    jest.spyOn(spiritLayer, 'lightsSentTo').mockImplementation(function* (map, role, spirits, userId) {
      if (userId === table.ids.other) {
        work.begun = true;
        table.other.client.disconnect();
        while (page?.connected) yield;
        for (let step = 0; step < 50; step += 1) {
          yield;
          work.stepsAfterwards += 1;
        }
      }
      return yield* workOut(map, role, spirits, userId);
    });
    try {
      await table.told(() => say('gm', 'light:update', { light: { ...HEARTH, x: 300 } }), { gm: 1, player: 2 });
      expect(work).toEqual({ begun: true, stepsAfterwards: 0 });
      // Beside the word that a member left.
      expect(table.player.events('light:updated', 'map.changed')).toHaveLength(2);
    } finally {
      jest.restoreAllMocks();
      await rejoin('other');
    }
  });
});

describe('two pages of one player', () => {
  it('are each told of a change to the lights they have, worked out once, and of no other', async () => {
    await open();
    const second = await table.connect('player');
    try {
      const workOut = spiritLayer.lightsSentTo;
      const asked: Array<string | undefined> = [];
      jest.spyOn(spiritLayer, 'lightsSentTo').mockImplementation((...of) => { asked.push(of[3]); return workOut(...of); });
      const pages: Listener[] = [table.player, second];
      await table.settled();
      for (const page of pages) page.clear();
      await table.told(() => say('gm', 'light:update', { light: { ...VAULT, x: 800 } }), { gm: 1, other: 2 });
      expect(pages.map((page) => page.events())).toEqual([[], []]);
      asked.length = 0;
      await table.told(() => say('gm', 'light:update', { light: { ...HEARTH, x: 300 } }), { gm: 1, player: 2 });
      await second.came(2);
      expect(pages.map((page) => page.events().map((e) => e.event))).toEqual([['light:updated', 'map.changed'], ['light:updated', 'map.changed']]);
      // Theirs as they are now. What the second page had before is known from the change before.
      expect(asked.filter((userId) => userId === table.ids.player)).toHaveLength(1);
    } finally {
      second.client.disconnect();
      await table.settled();
    }
  });
});

describe('what changes who may be sent what while it is worked out', () => {
  const GHOST = 'ghost';
  /** Goes on working out what players are sent, of a drop or of a change to the lights, only once `change` has come about. */
  function changedMeanwhile(change: () => Promise<unknown>): void {
    jest.replaceProperty(THREAD_HELD, 'atMostMs', 0);
    let state: 'before' | 'on its way' | 'made' = 'before';
    const held = function* <T>(work: InSteps<T>): InSteps<T> {
      if (state === 'before') {
        state = 'on its way';
        void change().finally(() => { state = 'made'; });
      }
      while (state !== 'made') yield;
      return yield* work;
    };
    const { tokensAndLightsSentTo: ofDrop, lightsSentTo: ofLights } = spiritLayer;
    jest.spyOn(spiritLayer, 'tokensAndLightsSentTo').mockImplementation((...asked) => held(ofDrop(...asked)));
    jest.spyOn(spiritLayer, 'lightsSentTo').mockImplementation((...asked) => held(ofLights(...asked)));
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

  it('sends one who hands the GM seat over nothing of a light they no longer see', async () => {
    await open();
    let handedOver: Promise<{ status: number }> | undefined;
    changedMeanwhile(async () => {
      const formerGm = (await connections()).find((page) => page.userId === table.ids.gm);
      handedOver = table.rest.gm.put(`/api/campaigns/${table.campaignId}/gm`).send({ userId: table.ids.other }).then((res) => res);
      await soon(() => formerGm?.role === 'PLAYER');
    });
    try {
      await table.told(() => say('gm', 'light:update', { light: { ...VAULT, x: 800 } }), { gm: 2, other: 2 });
      expect((await handedOver)?.status).toBe(200);
      expect(table.gm.heardOf(VAULT.id)).toBe(false);
      expect(table.other.heardOf('800')).toBe(true);
      expect(table.player.heardOf(VAULT.id)).toBe(false);
    } finally {
      jest.restoreAllMocks();
      await table.told(() => table.rest.gm.put(`/api/campaigns/${table.campaignId}/gm`).send({ userId: table.ids.gm }), {});
    }
  });
});

describe('a page that asks for the lights', () => {
  /** What the player's page was sent, by its events, and the lights in the last list of them. */
  const sent = () => table.player.events().map((e) => e.event);
  const lastList = () => (table.player.events('lights:replaced').at(-1)?.data as { lights: LightSource[] } | undefined)?.lights;

  // How long it waited there would tell a player that the GM was changing something.
  it('is answered while something else has the map’s turn', async () => {
    await open();
    let giveBack = () => { /* set below */ };
    const held = new Promise<void>((resolve) => { giveBack = resolve; });
    const turn = tellInMapTurn(table.mapId, { campaignId: table.campaignId, tell: () => held, missed: () => undefined });
    try {
      say('player', 'lights:request');
      await table.player.came(1, 'lights:replaced');
      expect(lastList()).toEqual([HEARTH]);
    } finally {
      giveBack();
      await turn;
    }
  });

  /** Saves a change of a light, has the player's page ask for the lights before anybody is told, and then has it told. */
  async function askedBetween(change: LightSource, told: Sent): Promise<{ answered: LightSource[] | undefined; after: string[] }> {
    let tell = () => { /* set below */ };
    const held = new Promise<void>((resolve) => { tell = resolve; });
    const telling = whenPagesAreRead(async (read) => { await held; return read(); }, 1);
    say('gm', 'light:update', { light: change });
    await soon(() => telling.calls > 0);
    say('player', 'lights:request');
    await table.player.came(1, 'lights:replaced');
    const answered = lastList();
    table.player.clear();
    await table.told(tell, told);
    return { answered, after: sent() };
  }

  it('with a change nobody was told of yet is sent the map all the same once it is told', async () => {
    await open();
    const moved = { ...HEARTH, x: 300 };
    expect(await askedBetween(moved, { gm: 1, player: 1 })).toEqual({ answered: [moved], after: ['map.changed'] });
  });

  it('is told nothing of a light it is not sent, though it asked between the change and the telling', async () => {
    await open();
    expect(await askedBetween({ ...VAULT, x: 800 }, { gm: 1, other: 2 })).toEqual({ answered: [HEARTH], after: [] });
  });

  it('is sent them a moment later where they could not be read', async () => {
    await open();
    const failing = failReadsOfTellings(1);
    say('player', 'lights:request');
    await table.player.came(1, 'lights:replaced');
    expect(failing.calls).toBe(1);
    expect(lastList()).toEqual([HEARTH]);
  });
});

describe('a page that joins while something is told', () => {
  it('is told it too, as it may have loaded the map before, and one that joins as it is read again for that is told by itself', async () => {
    await open();
    const joined: Listener[] = [];
    const telling = whenPagesAreRead(async (read) => {
      const answer = await read();
      if (joined.length < 2) joined.push(await table.connect('player'));
      return answer;
    });
    try {
      await table.told(() => say('gm', 'light:update', { light: { ...HEARTH, x: 300 } }), { gm: 1, player: 2 });
      await soon(() => (joined[1]?.events('map.changed').length ?? 0) > 0);
      const news = joined.map((page) => page.events('light:added', 'light:updated', 'lights:replaced', 'map.changed').map((e) => e.event));
      expect(news).toEqual([['light:updated', 'map.changed'], ['light:updated', 'map.changed']]);
      // Twice for the change, once for the page told by itself, and once for the map sent after it. Nobody was told twice.
      expect(telling.calls).toBe(4);
      expect(table.player.events('light:updated', 'lights:replaced', 'map.changed')).toHaveLength(2);
      expect(table.gm.events('light:updated', 'lights:replaced')).toHaveLength(1);
    } finally {
      jest.restoreAllMocks();
      for (const { client } of joined) client.disconnect();
      await table.settled();
    }
  });
});
