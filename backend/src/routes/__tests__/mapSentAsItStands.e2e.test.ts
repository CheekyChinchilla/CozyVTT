/**
 * The map every page is sent after an edit is the map as it stands when it
 * is sent.
 *
 * An edit used to send the row it had written. Two edits close together could
 * send theirs in the other order, and a page went back to the older map: its
 * fog tool then numbered squares of a size the map no longer had. And one
 * failed read while the map was being sent left every page on the map before
 * the edit, with nothing but a line in the log.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import type { Socket } from 'socket.io-client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createWsTestServer, waitForEvent, expectNoEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import * as spiritLayer from '../../utils/spirit-layer';

jest.setTimeout(20000);

const app = createTestApp();
let server: WsTestServer;
let gmId: string;
let playerId: string;
let campaignId: string;
let tableMapId: string;
let preparedMapId: string;
let agent: ReturnType<typeof request.agent>;
let gm: Socket;
let player: Socket;

beforeAll(async () => {
  const stamp = Date.now();
  const gmUser = await createTestUser({ email: `stands-gm-${stamp}@test.cozyvtt.local`, displayName: 'GM' });
  const playerUser = await createTestUser({ email: `stands-player-${stamp}@test.cozyvtt.local`, displayName: 'Player' });
  gmId = gmUser.id;
  playerId = playerUser.id;
  campaignId = (await createTestCampaign(gmId, { name: `Stands ${stamp}` })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  const made = (name: string) => prisma.map.create({
    data: { campaignId, name, imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: [], annotations: [], fogEnabled: false },
  });
  tableMapId = (await made('Table')).id;
  preparedMapId = (await made('Prepared')).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: tableMapId } });
  agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: gmUser.email, password: TEST_PASSWORD })).status).toBe(200);
  server = await createWsTestServer();
  gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
  player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
});

beforeEach(() => prisma.map.updateMany({ where: { campaignId }, data: { width: 10, height: 10 } }));
afterEach(() => { jest.restoreAllMocks(); });

afterAll(async () => {
  gm?.disconnect();
  player?.disconnect();
  await server?.close();
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

const edit = async (mapId: string, change: object) => {
  const res = await agent.put(`/api/campaigns/${campaignId}/maps/${mapId}`).send(change);
  expect(res.status).toBe(200);
};
type Changed = { mapData: { width: number } };
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** The widths of every map a page is sent, in the order they come. */
function widthsSentTo(socket: Socket): number[] {
  const widths: number[] = [];
  socket.on('map.changed', (sent: Changed) => widths.push(sent.mapData.width));
  return widths;
}

it('is never followed by an older one, when two edits are told at once', async () => {
  const widths = [widthsSentTo(gm), widthsSentTo(player)];
  // The first edit's telling is under way when the second edit is made.
  const visibility = spiritLayer.getSpiritVisibilityBatch;
  let second: Promise<void> | undefined;
  jest.spyOn(spiritLayer, 'getSpiritVisibilityBatch').mockImplementationOnce(async (...args) => {
    second = edit(tableMapId, { width: 14 });
    await pause(400);
    return visibility(...args);
  });
  await edit(tableMapId, { width: 12 });
  await second;
  await pause(200);
  expect(widths.map((of) => of.at(-1))).toEqual([14, 14]);
});

it('is the map as it stands, a change saved since the edit included', async () => {
  const visibility = spiritLayer.getSpiritVisibilityBatch;
  jest.spyOn(spiritLayer, 'getSpiritVisibilityBatch').mockImplementationOnce(async (...args) => {
    await prisma.map.update({ where: { id: tableMapId }, data: { width: 16 } });
    return visibility(...args);
  });
  const told = waitForEvent<Changed>(player, 'map.changed');
  await edit(tableMapId, { width: 12 });
  expect((await told).mapData.width).toBe(16);
});

it('is sent again when a read for it fails once', async () => {
  jest.spyOn(spiritLayer, 'getSpiritVisibilityBatch').mockRejectedValueOnce(new Error('the database is busy'));
  const told = Promise.all([waitForEvent<Changed>(gm, 'map.changed'), waitForEvent<Changed>(player, 'map.changed')]);
  await edit(tableMapId, { width: 12 });
  expect((await told).map((sent) => sent.mapData.width)).toEqual([12, 12]);
});

it('leaves the edit saved and answered when the reads go on failing', async () => {
  jest.spyOn(spiritLayer, 'getSpiritVisibilityBatch').mockRejectedValue(new Error('the database is down'));
  const nothing = expectNoEvent(player, 'map.changed', 900);
  await edit(tableMapId, { width: 12 });
  await nothing;
  expect((await prisma.map.findUniqueOrThrow({ where: { id: tableMapId } })).width).toBe(12);
});

// The squares a player's page still holds would show another place of the map.
it('has its covered fog told again when a read for it fails once', async () => {
  await prisma.map.update({ where: { id: tableMapId }, data: { fogEnabled: true } });
  const reading = jest.spyOn(server.io, 'in').mockImplementationOnce(() => { throw new Error('not now'); });
  const told = waitForEvent<{ fogCols: number; revealedCells: number[] }>(player, 'fog:cells');
  await edit(tableMapId, { width: 12 });
  expect(await told).toMatchObject({ fogCols: 12, revealedCells: [] });
  expect(reading).toHaveBeenCalled();
  await prisma.map.update({ where: { id: tableMapId }, data: { fogEnabled: false } });
});

describe('a map the table is not on', () => {
  it('is told to the GM again when a read for it fails once', async () => {
    const reading = jest.spyOn(server.io, 'in').mockImplementationOnce(() => { throw new Error('not now'); });
    const told = waitForEvent<{ mapId: string; width: number }>(gm, 'map:settings:updated');
    await edit(preparedMapId, { width: 12 });
    expect(await told).toMatchObject({ mapId: preparedMapId, width: 12 });
    expect(reading).toHaveBeenCalled();
  });
});
