/**
 * What the open pages have of a map's walls and lights when the GM seat
 * changes hands.
 *
 * A page takes them from their own events and from its own request, and the
 * map sent again leaves them as they are. So a new GM is sent every light,
 * those that are off with them, and every door's lock, and the one who gave
 * the seat away the lists a player has.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import type { Socket } from 'socket.io-client';
import { prisma } from '../../config/database';
import { toJson } from '../../utils/prisma-json';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { createTestUser, TEST_PASSWORD } from '../../__tests__/helpers/db';
import type { LightSource, WallSegment } from '../../types/walls';

jest.setTimeout(20000);

const app = createTestApp();
const runId = randomUUID().slice(0, 8);
let server: WsTestServer;
const ids: Record<'first' | 'second' | 'third', string> = { first: '', second: '', third: '' };
let campaignId: string;
let mapId: string;

const LAMP: LightSource = { id: randomUUID(), x: 300, y: 300, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true };
/** A member's own token, by the lamp. */
const tokenOf = (userId: string) => ({ id: randomUUID(), name: 'Scout', imageUrl: '', position: { x: 4, y: 12 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: userId });
const SHUTTERED: LightSource = { id: randomUUID(), x: 600, y: 300, brightRadius: 2, dimRadius: 4, color: '#66ccff', enabled: false };
const WALL: WallSegment = { id: randomUUID(), x1: 0, y1: 900, x2: 500, y2: 900, type: 'wall' };
const LOCKED: WallSegment = { id: randomUUID(), x1: 500, y1: 900, x2: 550, y2: 900, type: 'door-locked' };

beforeAll(async () => {
  for (const name of ['first', 'second', 'third'] as const) ids[name] = (await createTestUser({ displayName: `Handover ${name}` })).id;
  campaignId = (await prisma.campaign.create({ data: { name: `Handover ${runId}`, ownerId: ids.first, vibeSettings: {} } })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: ids.first, campaignId, role: 'GM', characterIds: [] },
      { userId: ids.second, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: ids.third, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Handover', imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x',
      width: 20, height: 20, gridSize: 50, tokens: toJson([ids.first, ids.third].map(tokenOf)), annotations: [], lightingEnabled: true, fogEnabled: false,
      wallSegments: toJson([WALL, LOCKED]), lights: toJson([LAMP, SHUTTERED]),
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  server = await createWsTestServer();
});

afterAll(async () => {
  await server?.close();
  await prisma.campaign.updateMany({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId } });
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.user.deleteMany({ where: { id: { in: Object.values(ids) } } });
  await prisma.$disconnect();
});

/** A page of a member's, open on the map with its lights asked for, as a page is. */
async function openPage(userId: string): Promise<Socket> {
  const page = await server.connectAndAuth(await server.loginAs(userId), campaignId);
  const answered = waitForEvent(page, 'lights:replaced');
  page.emit('lights:request', { mapId });
  await answered;
  return page;
}

/** The wall and light events and maps a page is sent from now on. */
function heard(page: Socket): Array<{ event: string; data: { segments?: WallSegment[]; lights?: LightSource[]; mapData?: { lights: LightSource[] } } }> {
  const events: ReturnType<typeof heard> = [];
  page.onAny((event: string, data) => { if (/^wall|^light|^map\.changed$/.test(event)) events.push({ event, data }); });
  return events;
}

it('gives the new GM the lights that are off and the locks, takes them from the last one, and tells nobody else of any', async () => {
  const [first, second, third] = [await openPage(ids.first), await openPage(ids.second), await openPage(ids.third)];
  const [toFirst, toSecond, toThird] = [first, second, third].map(heard);

  const agent = request.agent(app);
  const { email } = await prisma.user.findUniqueOrThrow({ where: { id: ids.first } });
  expect((await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD })).status).toBe(200);
  expect((await agent.put(`/api/campaigns/${campaignId}/gm`).send({ userId: ids.second })).status).toBe(200);
  await new Promise((resolve) => setTimeout(resolve, 300));

  expect(toSecond.map((e) => e.event)).toEqual(['walls:replaced', 'lights:replaced', 'map.changed']);
  expect(toSecond[0].data.segments).toEqual([WALL, LOCKED]);
  expect(toSecond[1].data.lights).toEqual([LAMP, SHUTTERED]);
  expect(toFirst.map((e) => e.event)).toEqual(['walls:replaced', 'lights:replaced', 'map.changed']);
  expect(toFirst[0].data.segments).toEqual([WALL, { ...LOCKED, type: 'door-closed' }]);
  expect(toFirst[1].data.lights).toEqual([LAMP]);
  expect(toThird.map((e) => e.event)).toEqual(['map.changed']);
  expect(toThird[0].data.mapData?.lights).toEqual([LAMP]);
});
