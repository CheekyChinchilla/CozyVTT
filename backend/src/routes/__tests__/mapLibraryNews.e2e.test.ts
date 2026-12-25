/**
 * The GM's other pages hear of every map made in the campaign, as they hear
 * of one edited or deleted, so an open Map Library lists it.
 *
 * A new map is one the table is not on, which is the GM's alone: no player
 * and nobody in another campaign is told of it. An archive is always a
 * campaign of its own, with nobody in it yet to tell.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import type { Socket as ClientSocket } from 'socket.io-client';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupCampaigns, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';

jest.setTimeout(30000);

/** A 1x1 PNG, enough for the importer to decode and store. */
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const UVTT = Buffer.from(JSON.stringify({
  format: 0.3,
  resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 10, y: 10 }, pixels_per_grid: 140 },
  line_of_sight: [], objects_line_of_sight: [], portals: [], lights: [],
  environment: { baked_lighting: false, ambient_light: '00000000' },
  image: PNG_BASE64,
}));

type Sent = [string, unknown][];
const app = createTestApp();
let server: WsTestServer;
let gmId: string;
let playerId: string;
let otherGmId: string;
let campaignId: string;
let otherCampaignId: string;
let rest: ReturnType<typeof request.agent>;
/** The GM's two pages, a player of the campaign, the GM of another one, and the first GM's page on that other campaign. */
let pages: Record<'gm' | 'gmToo' | 'player' | 'otherGm' | 'gmElsewhere', ClientSocket>;

const maps = (path = '') => `/api/campaigns/${campaignId}/maps${path}`;

beforeAll(async () => {
  const stamp = randomUUID().slice(0, 8);
  const [gm, player, otherGm] = await Promise.all(['gm', 'player', 'other'].map((name) =>
    createTestUser({ email: `library-${name}-${stamp}@test.cozyvtt.local`, displayName: name })));
  [gmId, playerId, otherGmId] = [gm.id, player.id, otherGm.id];
  campaignId = (await createTestCampaign(gmId, { name: `Library ${stamp}` })).id;
  otherCampaignId = (await createTestCampaign(otherGmId, { name: `Other library ${stamp}` })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: otherGmId, campaignId: otherCampaignId, role: 'GM', characterIds: [] },
      { userId: gmId, campaignId: otherCampaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  rest = request.agent(app);
  expect((await rest.post('/api/auth/login').send({ email: gm.email, password: TEST_PASSWORD })).status).toBe(200);
  server = await createWsTestServer();
  const page = async (userId: string, campaign: string) => server.connectAndAuth(await server.loginAs(userId), campaign);
  pages = {
    gm: await page(gmId, campaignId),
    gmToo: await page(gmId, campaignId),
    player: await page(playerId, campaignId),
    otherGm: await page(otherGmId, otherCampaignId),
    gmElsewhere: await page(gmId, otherCampaignId),
  };
});

afterAll(async () => {
  await server?.close();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.asset.deleteMany({ where: { uploadedById: gmId } });
  await cleanupCampaigns([campaignId, otherCampaignId]);
  await cleanupUsers([gmId, playerId, otherGmId]);
  await prisma.$disconnect();
});

/** What each page is sent while `act` runs, and for a while after. */
async function sentWhile<T>(act: () => Promise<T>): Promise<{ answer: T; sent: Record<keyof typeof pages, Sent> }> {
  const listening = Object.entries(pages).map(([name, socket]) => {
    const got: Sent = [];
    const keep = (event: string, data: unknown) => { got.push([event, data]); };
    socket.onAny(keep);
    return { name, got, stop: () => socket.offAny(keep) };
  });
  const answer = await act();
  await new Promise((resolve) => { setTimeout(resolve, 400); });
  for (const { stop } of listening) stop();
  return { answer, sent: Object.fromEntries(listening.map(({ name, got }) => [name, got])) as Record<keyof typeof pages, Sent> };
}

/** The settings event a GM's page is sent of a map as it is stored. */
async function newsOf(mapId: string): Promise<Sent> {
  const row = await prisma.map.findUniqueOrThrow({ where: { id: mapId } });
  const { name, imageUrl, baseLayerUrl, spiritLayerUrl, width, height, gridSize, gridType, distanceUnit, distancePerCell, feetPerSquare, diagonalRule } = row;
  const { imageCellSize, imageOffsetX, imageOffsetY } = row;
  const { lightingEnabled, fogEnabled, globalIllumination, explorationEnabled } = row;
  return [['map:settings:updated', {
    mapId, name, imageUrl, baseLayerUrl, spiritLayerUrl, width, height, gridSize, imageCellSize, imageOffsetX, imageOffsetY,
    gridType, distanceUnit, distancePerCell, feetPerSquare, diagonalRule, updatedAt: row.updatedAt.toISOString(),
    lightingEnabled, fogEnabled, globalIllumination, explorationEnabled,
  }]];
}

const importUvtt = () => rest.post(maps('/import-uvtt')).attach('file', UVTT, 'cellar.uvtt');
/** A map of the campaign, once the pages have heard of it: they are told after the import is answered. */
const importedMap = async (): Promise<{ id: string; imageUrl: string }> => (await sentWhile(async () => importUvtt())).answer.body.map;

describe('a map made in the campaign', () => {
  it.each([
    ['created', async () => {
      const { imageUrl } = await importedMap();
      return () => rest.post(maps()).send({ name: 'Attic', imageUrl, width: 12, height: 9, gridSize: 50, gridType: 'none' });
    }],
    ['imported from a Universal VTT file', async () => importUvtt],
  ])("is told to each of the GM's pages there when it is %s, and to nobody else", async (_how, ready) => {
    const make = await ready();
    const { answer, sent } = await sentWhile(async () => make());
    expect([answer.status, answer.body]).toEqual([201, answer.body]);
    const news = await newsOf(answer.body.map.id);
    expect(sent).toEqual({ gm: news, gmToo: news, player: [], otherGm: [], gmElsewhere: [] });
  });

  it('is told to nobody when it is refused', async () => {
    const { answer, sent } = await sentWhile(async () => rest.post(maps()).send({ name: 'No picture', width: 5, height: 5 }));
    expect(answer.status).toBe(400);
    expect(Object.values(sent).flat()).toEqual([]);
  });
});

describe('what else changes the list', () => {
  let mapId: string;
  beforeEach(async () => { mapId = (await importedMap()).id; });

  it("tells each of the GM's pages, and nobody else, of a rename and of a deletion", async () => {
    const renamed = await sentWhile(async () => rest.put(maps(`/${mapId}`)).send({ name: 'Cold cellar' }));
    expect(renamed.answer.status).toBe(200);
    const news = await newsOf(mapId);
    expect(renamed.sent).toEqual({ gm: news, gmToo: news, player: [], otherGm: [], gmElsewhere: [] });
    const deleted = await sentWhile(async () => rest.delete(maps(`/${mapId}`)));
    expect(deleted.answer.status).toBe(200);
    const gone: Sent = [['map.deleted', { mapId }]];
    expect(deleted.sent).toEqual({ gm: gone, gmToo: gone, player: [], otherGm: [], gmElsewhere: [] });
  });

  it("tells them in map.changed of a rename of the table's own map", async () => {
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
    const heard = waitForEvent<{ mapData: { id: string; name: string } }>(pages.gmToo, 'map.changed');
    expect((await rest.put(maps(`/${mapId}`)).send({ name: 'Warm cellar' })).status).toBe(200);
    expect((await heard).mapData).toMatchObject({ id: mapId, name: 'Warm cellar' });
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  });
});
