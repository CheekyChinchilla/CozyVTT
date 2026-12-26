/**
 * A map whose stored token list holds entries that are no token.
 *
 * Nothing writes such an entry today, but the list is one JSON column that
 * nothing checks as it is read, and one null in it answered 500 to a player
 * opening the map, to a token added, changed, moved or deleted on it, and to
 * an export, and stopped its tokens moving at the table. Every reader is
 * given the tokens alone, and every write gives the other entries back as
 * they were stored, in their places.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import type { Socket as ClientSocket } from 'socket.io-client';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { readZip } from '../../__tests__/helpers/zipFixtures';
import { backgroundWork } from '../../utils/backgroundWork';
import { toJson } from '../../utils/prisma-json';
import { captureGameState } from '../../services/sessionState';
import { canReadAssetById, canReferenceAsset } from '../../services/permissions';
import { findUses, usedByOthersThan } from '../../services/assetUsage';
import { getSpiritVisibilityAcrossCampaigns } from '../../utils/spirit-layer';
import { clearState } from '../../websocket/initiativeState';

jest.setTimeout(30000);

const app = createTestApp();
let server: WsTestServer;
let gmId: string;
let playerId: string;
let campaignId: string;
let characterId: string;
let assetId: string;
let mapId: string;
let agents: Record<'gm' | 'player', ReturnType<typeof request.agent>>;
let gm: ClientSocket;
let player: ClientSocket;

const token = (id: string, x: number, y: number, over: Record<string, unknown> = {}) => ({
  id, name: id, imageUrl: '', position: { x, y }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: null,
  rotation: 0, conditions: [], metadata: {}, ...over,
});
const HERO = () => token('hero', 1, 1, { controlledBy: playerId, characterId });
const WOLF = () => token('wolf', 3, 1);
const IDS = ['hero', 'wolf'];

/** Entries that are no token: no object, no id, or nowhere to stand. */
const JUNK: unknown[] = [null, 'text', 7, ['a', 1], {}, { id: 'nowhere', name: 'nowhere' }, { id: 5, position: { x: 1, y: 1 } }, { id: 'lost', position: null }];
/** The tokens among the entries that are none, the first of them ahead of every token. */
const listOf = (...tokens: unknown[]): unknown[] => [JUNK[0], ...tokens.flatMap((t, i) => [t, JUNK[i + 1]]), ...JUNK.slice(tokens.length + 1)];

const at = (path = '', id = mapId) => `/api/campaigns/${campaignId}/maps/${id}${path}`;
const storedList = async (id = mapId): Promise<unknown[]> => {
  await backgroundWork.finished();
  const { tokens } = await prisma.map.findUniqueOrThrow({ where: { id }, select: { tokens: true } });
  if (!Array.isArray(tokens)) throw new Error('No list is stored');
  return tokens;
};
const isJunk = (entry: unknown) => JUNK.some((junk) => JSON.stringify(junk) === JSON.stringify(entry));
/** The list as stored, after checking every entry that is no token is there as it was, in its order. */
const tokensStored = async (id = mapId): Promise<unknown[]> => {
  const list = await storedList(id);
  expect(list.filter(isJunk)).toEqual(JUNK);
  return list.filter((entry) => !isJunk(entry));
};
const idsOf = (sent: { id: string }[]) => sent.map((t) => t.id);

async function newMap(over: Record<string, unknown> = {}): Promise<string> {
  return (await prisma.map.create({
    data: {
      campaignId, name: 'Ledger', imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x',
      width: 10, height: 10, gridSize: 50, fogEnabled: false, annotations: [], ...over, tokens: toJson(listOf(HERO(), WOLF())),
    },
  })).id;
}

beforeAll(async () => {
  const stamp = randomUUID().slice(0, 8);
  const [gmUser, playerUser] = [
    await createTestUser({ email: `junk-gm-${stamp}@test.cozyvtt.local` }),
    await createTestUser({ email: `junk-player-${stamp}@test.cozyvtt.local` }),
  ];
  gmId = gmUser.id;
  playerId = playerUser.id;
  campaignId = (await createTestCampaign(gmId, { name: `Junk ${stamp}` })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { status: 'ACTIVE' } });
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  characterId = (await prisma.character.create({ data: { name: 'Hero', userId: playerId, campaignId, data: {} } })).id;
  assetId = (await prisma.asset.create({
    data: {
      type: 'TOKEN', scope: 'USER', uploadedById: gmId, filename: 'x.png', originalName: 'x.png', mimeType: 'image/png',
      fileSize: 1, filePath: '/nonexistent/x.png', name: 'Junk art',
    },
  })).id;
  const signIn = async (email: string) => {
    const agent = request.agent(app);
    expect((await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD })).status).toBe(200);
    return agent;
  };
  agents = { gm: await signIn(gmUser.email), player: await signIn(playerUser.email) };
  server = await createWsTestServer();
});

beforeEach(async () => {
  clearState(campaignId);
  mapId = await newMap();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
  player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
});

afterEach(() => {
  gm.disconnect();
  player.disconnect();
});

afterAll(async () => {
  await server?.close();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId } });
  await prisma.asset.deleteMany({ where: { uploadedById: gmId } });
  await prisma.character.deleteMany({ where: { campaignId } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

describe('opening the map', () => {
  it.each([['player', false], ['player', true], ['gm', false], ['gm', true]] as const)('answers a %s with the tokens alone (lit: %s)', async (who, lit) => {
    await prisma.map.update({ where: { id: mapId }, data: { lightingEnabled: lit } });
    const res = await agents[who].get(at());
    expect(res.status).toBe(200);
    expect(idsOf(res.body.map.tokens)).toEqual(IDS);
  });

  it("works out a player's spirit plane from the tokens", async () => {
    const sight = await getSpiritVisibilityAcrossCampaigns(playerId, [campaignId]);
    expect(sight.get(campaignId)).toBe(false);
  });

  it('is sent to the table when the GM shows it', async () => {
    const other = await newMap();
    const told = [gm, player].map((s) => waitForEvent<{ mapData: { tokens: { id: string }[] } }>(s, 'map.changed'));
    expect((await agents.gm.put(at('/set-current', other))).status).toBe(200);
    for (const { mapData } of await Promise.all(told)) expect(idsOf(mapData.tokens)).toEqual(IDS);
  });
});

// A position with a side that is no finite number is no place on the map: the
// token sees nothing and no player is sent it, its own controller included,
// until somebody puts it down.
describe('a token with no place on the map', () => {
  const NO_PLACE: Array<[string, unknown]> = [
    ['text', { x: '3', y: 1 }], ['null', { x: null, y: null }], ['a missing side', { x: 3 }], ['nothing', {}], ['a list', []],
  ];
  const lost = (position: unknown, over: Record<string, unknown> = {}) => token('lost', 0, 0, { ...over, position });
  const put = (tokens: unknown[], over: Record<string, unknown> = {}) =>
    prisma.map.update({ where: { id: mapId }, data: { ...over, tokens: toJson(tokens) } });

  it.each(NO_PLACE)('is sent to the GM as stored, and to no player, its position being %s', async (_what, position) => {
    for (const lit of [false, true]) {
      await put([HERO(), WOLF(), lost(position, { controlledBy: playerId, size: null })], { lightingEnabled: lit, globalIllumination: true });
      const [asGm, asPlayer] = [await agents.gm.get(at()), await agents.player.get(at())];
      expect([asGm.status, asPlayer.status]).toEqual([200, 200]);
      expect(asGm.body.map.tokens[2].position).toEqual(position);
      expect(idsOf(asPlayer.body.map.tokens)).toEqual(IDS);
    }
    expect((await agents.gm.put(at()).send({ width: 9 })).status).toBe(200);
  });

  it.each(NO_PLACE)('sees nothing, its position being %s', async (_what, position) => {
    await put([lost(position, { controlledBy: playerId }), token('wolf', 0, 0), token('bat', 3, 1)], { lightingEnabled: true, globalIllumination: true });
    expect((await agents.player.get(at())).body.map.tokens).toEqual([]);
  });

  it.each(NO_PLACE)('takes no square from a token placed at the nearest free one, its position being %s', async (_what, position) => {
    await put([lost(position)]);
    for (const at_ of [{ x: 0, y: 1 }, { x: 3, y: 1 }, { x: 5, y: 1 }]) {
      const res = await agents.gm.post(at('/tokens')).send({ name: 'bat', position: at_, autoPlace: true });
      expect(res.body.token.position).toEqual(at_);
    }
  });

  it.each([false, true])('reaches the players whole once it is put down (lit: %s)', async (lit) => {
    await put([HERO(), lost({ x: null, y: 1 })], { lightingEnabled: lit, globalIllumination: true });
    const told = waitForEvent<{ mapData: { tokens: { id: string; position: unknown }[] } }>(player, 'map.changed');
    gm.emit('token.move.end', { tokenId: 'lost', mapId, x: 5, y: 5 });
    expect((await told).mapData.tokens).toEqual([expect.objectContaining({ id: 'hero' }), expect.objectContaining({ id: 'lost', position: { x: 5, y: 5 } })]);
  });
});

describe('a token route', () => {
  it.each([[true, 'hero 2'], [false, 'hero']])('adds a token (autoPlace: %s)', async (autoPlace, name) => {
    const res = await agents.gm.post(at('/tokens')).send({ name: 'hero', position: { x: 1, y: 1 }, autoPlace });
    expect(res.status).toBe(201);
    expect(res.body.token.name).toBe(name);
    expect(idsOf(res.body.map.tokens)).toEqual([...IDS, res.body.token.id]);
    expect(await tokensStored()).toEqual([HERO(), WOLF(), res.body.token]);
  });

  it.each(['gm', 'player'] as const)('changes a token for a %s', async (who) => {
    const res = await agents[who].put(at('/tokens/hero')).send({ position: { x: 5, y: 5 } });
    expect(res.status).toBe(200);
    expect(idsOf(res.body.map.tokens)).toEqual(IDS);
    expect(await storedList()).toEqual(listOf({ ...HERO(), position: { x: 5, y: 5 } }, WOLF()));
  });

  it('deletes a token', async () => {
    expect((await agents.gm.delete(at('/tokens/hero'))).status).toBe(200);
    expect(await tokensStored()).toEqual([WOLF()]);
  });

  it('sends a token to another map', async () => {
    const target = await newMap();
    await prisma.map.update({ where: { id: target }, data: { tokens: toJson(listOf(token('bat', 0, 0))) } });
    const res = await agents.gm.post(at('/tokens/move')).send({ tokenIds: ['hero'], targetMapId: target });
    expect(res.status).toBe(200);
    expect(await tokensStored()).toEqual([WOLF()]);
    expect(await tokensStored(target)).toEqual([token('bat', 0, 0), HERO()]);
  });

  it.each(['nowhere', 'lost'])('does not find an entry that is no token by its id: %s', async (id) => {
    expect((await agents.gm.put(at(`/tokens/${id}`)).send({ name: 'x' })).status).toBe(404);
    expect((await agents.gm.delete(at(`/tokens/${id}`))).status).toBe(404);
    expect((await agents.gm.post(at('/tokens/move')).send({ tokenIds: [id], targetMapId: await newMap() })).status).toBe(404);
    expect(await storedList()).toEqual(listOf(HERO(), WOLF()));
  });
});

describe('an edit of the map', () => {
  it.each([[{ name: 'Renamed' }], [{ width: 3 }]])('answers with the tokens alone and keeps the list: %j', async (body) => {
    const res = await agents.gm.put(at()).send(body);
    expect(res.status).toBe(200);
    expect(idsOf(res.body.map.tokens)).toEqual(IDS);
    expect((await tokensStored()).length).toBe(2);
  });
});

describe('at the live table', () => {
  type Moved = { tokenId: string; x: number; y: number };

  it('a player drags a token and drops it, and is refused a drop past the edge', async () => {
    const started = waitForEvent(gm, 'token.move.start');
    player.emit('token.move.start', { tokenId: 'hero', mapId });
    await started;
    const carried = waitForEvent<Moved>(gm, 'token.moved');
    player.emit('token.move', { tokenId: 'hero', mapId, x: 4, y: 4 });
    expect(await carried).toMatchObject({ x: 4, y: 4 });
    const back = waitForEvent<Moved>(gm, 'token.moved');
    player.emit('token.move.end', { tokenId: 'hero', mapId, x: 40, y: 4 });
    expect(await back).toMatchObject({ x: 1, y: 1 });
    const put = waitForEvent<Moved>(gm, 'token.moved');
    player.emit('token.move.end', { tokenId: 'hero', mapId, x: 6, y: 6 });
    expect(await put).toMatchObject({ x: 6, y: 6 });
    expect(await storedList()).toEqual(listOf({ ...HERO(), position: { x: 6, y: 6 } }, WOLF()));
  });

  it('a player drops a token on a lit map', async () => {
    await prisma.map.update({ where: { id: mapId }, data: { lightingEnabled: true, globalIllumination: true } });
    const put = [gm, player].map((s) => waitForEvent<Moved>(s, 'token.moved'));
    player.emit('token.move.end', { tokenId: 'hero', mapId, x: 6, y: 6 });
    for (const moved of await Promise.all(put)) expect(moved).toMatchObject({ x: 6, y: 6 });
  });

  it('a token let go as its carrier leaves goes back', async () => {
    const started = waitForEvent(gm, 'token.move.start');
    player.emit('token.move.start', { tokenId: 'hero', mapId });
    await started;
    const back = waitForEvent<Moved>(gm, 'token.moved');
    player.disconnect();
    expect(await back).toMatchObject({ x: 1, y: 1 });
  });

  it('the GM hides a token', async () => {
    const told = waitForEvent<{ mapData: { tokens: { id: string }[] } }>(player, 'map.changed');
    gm.emit('spirit_layer.token.toggle', { mapId, tokenId: 'wolf', visible: false });
    expect(idsOf((await told).mapData.tokens)).toEqual(['hero']);
    expect(await storedList()).toEqual(listOf(HERO(), { ...WOLF(), visible: false }));
  });

  it('a token joins the order, is given a number and leaves it', async () => {
    type Order = { combatants: { tokenId: string; initiative: number | null }[] };
    const added = waitForEvent<Order>(player, 'initiative.state');
    gm.emit('initiative.add', { tokenId: 'hero', mapId });
    expect((await added).combatants).toEqual([expect.objectContaining({ tokenId: 'hero' })]);
    const set = waitForEvent<Order>(player, 'initiative.state');
    gm.emit('initiative.set', { tokenId: 'hero', mapId, value: 12 });
    expect((await set).combatants).toEqual([expect.objectContaining({ tokenId: 'hero', initiative: 12 })]);
    expect(await storedList()).toEqual(listOf({ ...HERO(), initiative: 12 }, WOLF()));
    const rolled = waitForEvent<Order>(player, 'initiative.state');
    gm.emit('initiative.roll', { tokenId: 'hero', mapId, expression: '1d1+4' });
    expect((await rolled).combatants).toEqual([expect.objectContaining({ tokenId: 'hero', initiative: 5 })]);
    const ended = waitForEvent<Order>(player, 'initiative.state');
    gm.emit('initiative.end');
    expect((await ended).combatants).toEqual([]);
    for (let i = 0; i < 40 && JSON.stringify(await storedList()).includes('"initiative":5'); i++) await new Promise((r) => { setTimeout(r, 25); });
    expect(await storedList()).toEqual(listOf({ ...HERO(), initiative: null }, WOLF()));
  });

  it('a player opens a door in their sight on a lit map', async () => {
    const door = { id: randomUUID(), type: 'door-closed', x1: 100, y1: 400, x2: 100, y2: 450 };
    await prisma.map.update({ where: { id: mapId }, data: { lightingEnabled: true, globalIllumination: true, fogEnabled: false, wallSegments: [door] } });
    const opened = waitForEvent<{ segment: { type: string } }>(gm, 'wall:updated');
    player.emit('wall:update', { mapId, segment: { ...door, type: 'door-open' } });
    expect((await opened).segment.type).toBe('door-open');
  });
});

describe('what else reads the tokens', () => {
  const PICTURE = () => `/api/assets/tokens/${assetId}`;
  beforeEach(async () => {
    await prisma.map.update({ where: { id: mapId }, data: { tokens: toJson(listOf(HERO(), { ...WOLF(), imageUrl: PICTURE() })) } });
  });

  /** The map's tokens as an archive of the campaign with no other map carries them. */
  async function archivedTokens(): Promise<Array<{ id: string; imageUrl: unknown }>> {
    await prisma.map.deleteMany({ where: { campaignId, id: { not: mapId } } });
    const res = await agents.gm.get(`/api/campaigns/${campaignId}/export`).buffer(true).parse((r, done) => {
      const chunks: Buffer[] = [];
      r.on('data', (chunk: Buffer) => { chunks.push(chunk); });
      r.on('end', () => done(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    const file = (await readZip(res.body)).find((entry) => entry.path.startsWith('maps/') && entry.path.endsWith('.json'));
    if (!file) throw new Error('No map in the archive');
    return JSON.parse(file.data.toString()).tokens;
  }

  it('the archive carries them', async () => {
    expect(idsOf(await archivedTokens())).toEqual(IDS);
  });

  it.each([['a number', 7], ['an object', { url: 'x' }], ['a list', ['x']], ['true', true], ['null', null]])(
    'the archive carries a token whose picture is %s, with no picture',
    async (_what, imageUrl) => {
      await prisma.map.update({ where: { id: mapId }, data: { tokens: toJson([HERO(), { ...WOLF(), imageUrl }]) } });
      expect((await archivedTokens()).map((t) => [t.id, t.imageUrl])).toEqual([['hero', ''], ['wolf', '']]);
      expect(await storedList()).toEqual([HERO(), { ...WOLF(), imageUrl }]);
    }
  );

  it('a saved session state holds them', async () => {
    expect(idsOf((await captureGameState(campaignId)).tokens)).toEqual(IDS);
  });

  it('a picture on a token is found', async () => {
    expect(await canReadAssetById(assetId, playerId, false)).toBe(true);
    expect(await usedByOthersThan(assetId, gmId)).toBe(true);
    expect((await findUses(assetId)).length).toBeGreaterThan(0);
  });

  // Deleting a picture is for good, so the whole list is asked, not only the
  // tokens in it.
  it('a picture named only by an entry with no position is still in use', async () => {
    await prisma.map.update({ where: { id: mapId }, data: { name: 'Attic', tokens: toJson(listOf(HERO(), { id: 'lost', name: 'Lost', imageUrl: PICTURE() })) } });
    expect(await findUses(assetId)).toContainEqual(expect.objectContaining({ kind: 'token', name: 'Attic', count: 1 }));
    // Nobody is sent such an entry, so a player has no picture to fetch for it.
    expect(await canReadAssetById(assetId, playerId, false)).toBe(false);
  });

  it('a picture on a token of a map being prepared counts as in the campaign', async () => {
    const prepared = await newMap();
    await prisma.map.update({ where: { id: prepared }, data: { tokens: toJson(listOf({ ...WOLF(), imageUrl: PICTURE() })) } });
    await prisma.map.update({ where: { id: mapId }, data: { tokens: toJson(listOf(HERO())) } });
    expect(await canReferenceAsset(PICTURE(), playerId, null, campaignId)).toBe(true);
    await prisma.map.delete({ where: { id: prepared } });
  });

  it("a character's new picture reaches its token, and the list is kept", async () => {
    expect((await agents.gm.put(`/api/characters/${characterId}`).send({ tokenImageUrl: PICTURE() })).status).toBe(200);
    expect(await storedList()).toEqual(listOf({ ...HERO(), imageUrl: PICTURE() }, { ...WOLF(), imageUrl: PICTURE() }));
  });
});
