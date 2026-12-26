/**
 * What an edit of a map does to the tokens standing on it.
 *
 * A map with no grid that becomes a map of squares takes whole squares, so
 * its tokens move to the nearest one inside it, in the same write as the
 * change, and the table is sent the map once. A map made smaller brings the
 * tokens past its new edge inside in the same way. Every other edit leaves
 * each token where it stands.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import type { Socket as ClientSocket } from 'socket.io-client';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { withMapsLocked, writersWaitingFor } from '../../utils/mapTokens';
import { readTokens, toJson } from '../../utils/prisma-json';

jest.setTimeout(30000);

const app = createTestApp();
let server: WsTestServer;
let gmId: string;
let playerId: string;
let campaignId: string;
let agent: ReturnType<typeof request.agent>;
let gm: ClientSocket;
let player: ClientSocket;

type Point = { x: number; y: number };
interface SentMap { mapData: { id: string; gridType: string; width: number; tokens: { id: string; position: Point }[] } }

const token = (id: string, position: Point, over: Record<string, unknown> = {}) => ({
  id, name: id, imageUrl: '', position, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: null,
  rotation: 45, conditions: ['Prone'], metadata: { note: 1 }, notes: 'Kept as written.',
  // Written before a stat block was checked: an edit of the map leaves it be.
  statBlock: { ac: 12, abilities: { str: 99 } }, ...over,
});

async function newMap(over: Record<string, unknown>, tokens: unknown[]): Promise<string> {
  const map = await prisma.map.create({
    data: {
      campaignId, name: 'Weir', imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x',
      width: 10, height: 10, gridSize: 50, annotations: [], fogEnabled: false, ...over, tokens: toJson(tokens),
    },
  });
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: map.id } });
  return map.id;
}
const edit = (mapId: string, body: Record<string, unknown>) => agent.put(`/api/campaigns/${campaignId}/maps/${mapId}`).send(body);
const stored = async (mapId: string) => {
  const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId } });
  return { ...map, tokens: readTokens(map.tokens) };
};
const spots = (tokens: { id: string; position: Point }[]) => Object.fromEntries(tokens.map((t) => [t.id, t.position]));

/** Every `map.changed` a socket is sent until `stop` is called. */
function mapsSentTo(socket: ClientSocket): { stop: () => SentMap[] } {
  const sent: SentMap[] = [];
  const keep = (map: SentMap) => { sent.push(map); };
  socket.on('map.changed', keep);
  return { stop: () => { socket.off('map.changed', keep); return sent; } };
}
const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

beforeAll(async () => {
  const stamp = randomUUID().slice(0, 8);
  const gmUser = await createTestUser({ email: `stay-gm-${stamp}@test.cozyvtt.local` });
  const playerUser = await createTestUser({ email: `stay-player-${stamp}@test.cozyvtt.local` });
  gmId = gmUser.id;
  playerId = playerUser.id;
  campaignId = (await createTestCampaign(gmId, { name: `Stay ${stamp}` })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: gmUser.email, password: TEST_PASSWORD })).status).toBe(200);
  server = await createWsTestServer();
  gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
  player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
});

afterAll(async () => {
  await server?.close();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

const LOOSE = () => [
  token('low', { x: 3.4, y: 4.499 }),
  token('high', { x: 3.5, y: 6.75 }),
  token('edge', { x: 8.2, y: 7.9 }, { size: { width: 2, height: 2 } }),
  token('whole', { x: 2, y: 9 }),
  token('hidden', { x: 0.5, y: 0.25 }, { visible: false }),
];
const SQUARED = { low: { x: 3, y: 4 }, high: { x: 4, y: 7 }, edge: { x: 8, y: 8 }, whole: { x: 2, y: 9 }, hidden: { x: 1, y: 0 } };

describe('a map with no grid made a map of squares', () => {
  it('moves every token to the nearest whole square inside, and changes nothing else about it', async () => {
    const mapId = await newMap({ gridType: 'none' }, LOOSE());
    const res = await edit(mapId, { gridType: 'square' });
    expect(res.status).toBe(200);
    const map = await stored(mapId);
    expect(map.gridType).toBe('square');
    expect(spots(map.tokens)).toEqual(SQUARED);
    expect(spots(res.body.map.tokens)).toEqual(SQUARED);
    expect(map.tokens).toEqual(LOOSE().map((t) => ({ ...t, position: SQUARED[t.id as keyof typeof SQUARED] })));
  });

  it('sends each screen the map once, with the tokens it may see where they now stand', async () => {
    const mapId = await newMap({ gridType: 'none' }, LOOSE());
    const inboxes = [gm, player].map(mapsSentTo);
    const arrived = [gm, player].map((s) => waitForEvent<SentMap>(s, 'map.changed'));
    await edit(mapId, { gridType: 'square', name: 'Weir, squared', distanceUnit: 'm' });
    await Promise.all(arrived);
    await pause(300);
    const [toGm, toPlayer] = inboxes.map((inbox) => inbox.stop());
    expect([toGm.length, toPlayer.length]).toEqual([1, 1]);
    expect(toGm[0].mapData).toMatchObject({ id: mapId, gridType: 'square' });
    expect(spots(toGm[0].mapData.tokens)).toEqual(SQUARED);
    const { hidden: _hidden, ...seen } = SQUARED;
    expect(spots(toPlayer[0].mapData.tokens)).toEqual(seen);
  });

  it('keeps them inside the size the same edit gives it', async () => {
    const mapId = await newMap({ gridType: 'none' }, LOOSE());
    expect((await edit(mapId, { gridType: 'square', width: 5, height: 6 })).status).toBe(200);
    expect(spots((await stored(mapId)).tokens)).toEqual({
      low: { x: 3, y: 4 }, high: { x: 4, y: 5 }, edge: { x: 3, y: 4 }, whole: { x: 2, y: 5 }, hidden: { x: 1, y: 0 },
    });
  });
});

describe('a map made smaller', () => {
  const STANDING = () => [
    token('inside', { x: 2, y: 3 }), token('right', { x: 9, y: 1 }), token('top', { x: 1, y: 9 }), token('corner', { x: 9, y: 9 }),
    token('across', { x: 4, y: 3 }, { size: { width: 3, height: 2 } }), token('hidden', { x: 7, y: 7 }, { visible: false }),
  ];
  const INSIDE = {
    inside: { x: 2, y: 3 }, right: { x: 5, y: 1 }, top: { x: 1, y: 4 }, corner: { x: 5, y: 4 }, across: { x: 3, y: 3 }, hidden: { x: 5, y: 4 },
  };

  it('brings every token past its new edge inside, whole, and changes nothing else about it', async () => {
    const mapId = await newMap({}, STANDING());
    const res = await edit(mapId, { width: 6, height: 5 });
    expect(res.status).toBe(200);
    const map = await stored(mapId);
    expect(spots(map.tokens)).toEqual(INSIDE);
    expect(spots(res.body.map.tokens)).toEqual(INSIDE);
    expect(map.tokens).toEqual(STANDING().map((t) => ({ ...t, position: INSIDE[t.id as keyof typeof INSIDE] })));
  });

  it.each([
    ['width alone', { width: 6 }, { x: 5, y: 9 }],
    ['height alone', { height: 5 }, { x: 9, y: 4 }],
    ['width, with the height made larger', { width: 6, height: 14 }, { x: 5, y: 9 }],
    ['width and height, the picture keeping its size in pixels', { width: 5, height: 5, gridSize: 100 }, { x: 4, y: 4 }],
  ])('by its %s', async (_what, body, at) => {
    const mapId = await newMap({}, [token('corner', { x: 9, y: 9 })]);
    expect((await edit(mapId, body)).status).toBe(200);
    expect(spots((await stored(mapId)).tokens)).toEqual({ corner: at });
  });

  it('keeps a fraction on a map with no grid', async () => {
    const mapId = await newMap({ gridType: 'none' }, [token('loose', { x: 2.25, y: 9.125 }), token('past', { x: 5.5, y: 0.5 })]);
    expect((await edit(mapId, { width: 6, height: 5 })).status).toBe(200);
    expect(spots((await stored(mapId)).tokens)).toEqual({ loose: { x: 2.25, y: 4 }, past: { x: 5, y: 0.5 } });
  });

  it('puts a token larger than the map at its corner', async () => {
    const mapId = await newMap({}, [token('large', { x: 5, y: 5 }, { size: { width: 4, height: 4 } })]);
    expect((await edit(mapId, { width: 3, height: 3 })).status).toBe(200);
    expect(spots((await stored(mapId)).tokens)).toEqual({ large: { x: 0, y: 0 } });
  });

  it('sends each screen the map once, with the tokens it may see where they now stand', async () => {
    const mapId = await newMap({}, STANDING());
    const inboxes = [gm, player].map(mapsSentTo);
    const arrived = [gm, player].map((s) => waitForEvent<SentMap>(s, 'map.changed'));
    await edit(mapId, { width: 6, height: 5 });
    await Promise.all(arrived);
    await pause(300);
    const [toGm, toPlayer] = inboxes.map((inbox) => inbox.stop());
    expect([toGm.length, toPlayer.length]).toEqual([1, 1]);
    expect(toGm[0].mapData).toMatchObject({ id: mapId, width: 6 });
    expect(spots(toGm[0].mapData.tokens)).toEqual(INSIDE);
    const { hidden: _hidden, ...seen } = INSIDE;
    expect(spots(toPlayer[0].mapData.tokens)).toEqual(seen);
  });

  it('moves a token dropped past the new edge as the change waits for the lock', async () => {
    const mapId = await newMap({}, [token('dropped', { x: 1, y: 1 })]);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let locked!: () => void;
    const holding = new Promise<void>((resolve) => { locked = resolve; });
    const holder = withMapsLocked([mapId], async (tx) => {
      locked();
      await gate;
      await tx.map.update({ where: { id: mapId }, data: { tokens: toJson([token('dropped', { x: 9, y: 9 })]) } });
    });
    await holding;
    const answer = edit(mapId, { width: 6 }).then((res) => res.status);
    for (let tries = 0; writersWaitingFor(mapId) < 1; tries++) {
      if (tries > 100) throw new Error('the edit never reached the map lock');
      await pause(50);
    }
    release();
    await holder;
    expect(await answer).toBe(200);
    expect(spots((await stored(mapId)).tokens)).toEqual({ dropped: { x: 5, y: 9 } });
  });
});

// A map the GM prepares is on no player's screen, and map.changed is the
// table's map alone, but another tab of the GM's may have it open.
describe('an edit of a map the table is not on that moves its tokens', () => {
  type Moved = { tokenId: string; mapId: string; x: number; y: number; movedBy: string | null };
  /** Every event the server sends a socket until `stop` is called, by name. */
  function everythingSentTo(socket: ClientSocket): { stop: () => [string, unknown][] } {
    const sent: [string, unknown][] = [];
    const keep = (event: string, data: unknown) => { sent.push([event, data]); };
    socket.onAny(keep);
    return { stop: () => { socket.offAny(keep); return sent; } };
  }
  const movedIn = (sent: [string, unknown][]) => sent.filter(([event]) => event === 'token.moved').map(([, data]) => data as Moved);

  it.each([
    ['made one of squares', 'none', { gridType: 'square' }, { low: { x: 3, y: 4 }, high: { x: 4, y: 7 }, edge: { x: 8, y: 8 }, hidden: { x: 1, y: 0 } }],
    ['made smaller', 'none', { width: 9, height: 7 }, { high: { x: 3.5, y: 6 }, edge: { x: 7, y: 5 }, whole: { x: 2, y: 6 } }],
  ])('tells the GM\'s pages where each token it moved now stands, and players nothing: %s', async (_what, gridType, body, at) => {
    const mapId = await newMap({ gridType }, LOOSE());
    const tableMap = await newMap({}, []);
    expect(tableMap).not.toBe(mapId);
    const inboxes = [gm, player].map(everythingSentTo);
    const done = waitForEvent(gm, 'token.moved');
    expect((await edit(mapId, body)).status).toBe(200);
    await done;
    await pause(300);
    const [toGm, toPlayer] = inboxes.map((inbox) => inbox.stop());
    expect(movedIn(toGm)).toEqual(Object.entries(at).map(([tokenId, position]) => ({ tokenId, mapId, ...position, movedBy: null })));
    expect(toGm.map(([event]) => event)).not.toContain('map.changed');
    expect(toPlayer).toEqual([]);
    expect(spots((await stored(mapId)).tokens)).toMatchObject(at);
  });

  it('sends no token.moved for the map the table is on, which is sent whole', async () => {
    const mapId = await newMap({ gridType: 'none' }, LOOSE());
    const inbox = everythingSentTo(gm);
    const arrived = waitForEvent(gm, 'map.changed');
    await edit(mapId, { gridType: 'square' });
    await arrived;
    await pause(300);
    expect(inbox.stop().map(([event]) => event)).toEqual(['map.changed']);
  });

  it('sends nothing for an edit that moves no token', async () => {
    const mapId = await newMap({ gridType: 'none' }, [token('whole', { x: 2, y: 3 })]);
    await newMap({}, []);
    const inbox = everythingSentTo(gm);
    expect((await edit(mapId, { gridType: 'square', width: 9 })).status).toBe(200);
    await pause(300);
    expect(movedIn(inbox.stop())).toEqual([]);
  });
});

// Nothing the routes or an import store, but a list edited by hand may hold it.
describe.each([
  ['made one of squares', 'none', { gridType: 'square' }, { x: 3, y: 4 }],
  ['made smaller', 'none', { width: 3 }, { x: 2, y: 4.25 }],
] as const)('an entry that is no token, or has no position, on a map %s', (_what, gridType, body, at) => {
  it.each([
    ['null', null], ['text', 'low'], ['a number', 7], ['a list', [{ x: 9, y: 9 }]], ['nothing in it', {}],
    ['no position', { id: 'odd', name: 'Odd' }], ['a position of null', { id: 'odd', position: null }],
    ['a position that is no numbers', { id: 'odd', position: { x: 'far', y: null }, size: { width: 1, height: 1 } }],
    ['half a position', { id: 'odd', position: { x: 9.5 } }],
  ])('is kept as it is stored, in its place, and the tokens beside it move: %s', async (_kind, entry) => {
    const mapId = await newMap({ gridType }, [entry, token('low', { x: 3.4, y: 4.25 }), entry]);
    expect((await edit(mapId, body)).status).toBe(200);
    const row = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } });
    expect(row.tokens).toEqual([entry, token('low', at), entry]);
  });
});

// A list written before sizes were checked, or edited by hand.
describe.each([
  ['made one of squares', 'none', { gridType: 'square' }],
  ['made smaller', 'square', { height: 9 }],
] as const)('a token stored with a size that is none, on a map %s', (_what, gridType, body) => {
  it.each([
    [{}, { x: 3, y: 4 }, { x: 3, y: 4 }],
    [{ width: null, height: 'tall' }, { x: 3, y: 4 }, { x: 3, y: 4 }],
    [{ width: 1.5, height: 1 }, { x: 9, y: 2 }, { x: 8, y: 2 }],
  ])('%j at %j stands at %j, its size as it was', async (size, position, at) => {
    const mapId = await newMap({ gridType }, [token('odd', position, { size })]);
    expect((await edit(mapId, body)).status).toBe(200);
    expect((await stored(mapId)).tokens).toEqual([token('odd', at, { size })]);
  });
});

describe('an edit that does not make a map one of squares, or smaller', () => {
  it.each([
    ['a map of squares made one with no grid', 'square', { gridType: 'none' }],
    ['no grid sent for a map with none', 'none', { gridType: 'none' }],
    ['another field of a map with no grid', 'none', { name: 'Ford', distanceUnit: 'm', distancePerCell: 1.5, gridSize: 70 }],
    ['a map with no grid made larger', 'none', { width: 12 }],
    ['a map of squares made larger', 'square', { width: 12, height: 11 }],
    ['the size a map has, sent back', 'square', { name: 'Ford', width: 10, height: 10, gridSize: 70 }],
  ])('leaves every token where it stands: %s', async (_what, gridType, body) => {
    const tokens = gridType === 'none' ? LOOSE() : [token('low', { x: 3, y: 4 }), token('edge', { x: 8, y: 8 }, { size: { width: 2, height: 2 } })];
    const mapId = await newMap({ gridType }, tokens);
    expect((await edit(mapId, body)).status).toBe(200);
    expect((await stored(mapId)).tokens).toEqual(tokens);
  });
});

/**
 * Send `bodies` one after another while the map's lock is held, each once
 * the one before it waits, then release it: every edit read the map as it
 * was before any of them, and they write in the order sent.
 */
async function editsQueuedBehindLock(mapId: string, bodies: Array<Record<string, unknown>>): Promise<number[]> {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let locked!: () => void;
  const holding = new Promise<void>((resolve) => { locked = resolve; });
  const holder = withMapsLocked([mapId], async () => { locked(); await gate; });
  await holding;
  const answers: Promise<number>[] = [];
  for (const body of bodies) {
    answers.push(edit(mapId, body).then((res) => res.status));
    for (let tries = 0; writersWaitingFor(mapId) < answers.length; tries++) {
      if (tries > 100) throw new Error('an edit never reached the map lock');
      await pause(50);
    }
  }
  release();
  await holder;
  return Promise.all(answers);
}

describe('two changes of type landing together', () => {
  it('leave a map of squares with every token on one, whichever was sent twice', async () => {
    const mapId = await newMap({ gridType: 'none' }, LOOSE());
    expect(await editsQueuedBehindLock(mapId, [{ gridType: 'square' }, { gridType: 'square' }])).toEqual([200, 200]);
    const map = await stored(mapId);
    expect(map.gridType).toBe('square');
    expect(spots(map.tokens)).toEqual(SQUARED);
  });

  it('are applied in turn: made squares after another made it none, from a map that was squares when both were sent', async () => {
    const mapId = await newMap({ gridType: 'square' }, [token('low', { x: 3, y: 4 })]);
    expect(await editsQueuedBehindLock(mapId, [{ gridType: 'none' }, { gridType: 'square' }])).toEqual([200, 200]);
    const map = await stored(mapId);
    expect([map.gridType, spots(map.tokens)]).toEqual(['square', { low: { x: 3, y: 4 } }]);
  });

  it('judge the type by the map under the lock, not as it was when the edit was sent', async () => {
    const mapId = await newMap({ gridType: 'square' }, [token('low', { x: 3, y: 4 })]);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let locked!: () => void;
    const holding = new Promise<void>((resolve) => { locked = resolve; });
    // While the edit waits, the map becomes one with no grid and its token stands on a fraction.
    const holder = withMapsLocked([mapId], async (tx) => {
      locked();
      await gate;
      await tx.map.update({ where: { id: mapId }, data: { gridType: 'none', tokens: toJson([token('low', { x: 3.4, y: 4.5 })]) } });
    });
    await holding;
    const answer = edit(mapId, { gridType: 'square' }).then((res) => res.status);
    for (let tries = 0; writersWaitingFor(mapId) < 1; tries++) {
      if (tries > 100) throw new Error('the edit never reached the map lock');
      await pause(50);
    }
    release();
    await holder;
    expect(await answer).toBe(200);
    const map = await stored(mapId);
    expect([map.gridType, spots(map.tokens)]).toEqual(['square', { low: { x: 3, y: 5 } }]);
  });
});
