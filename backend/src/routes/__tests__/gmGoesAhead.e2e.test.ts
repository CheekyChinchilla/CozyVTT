/**
 * However many members have changes of a map waiting, its GM's is made after
 * a few of theirs, over REST and at the live table. Each member may have a few
 * in the line (utils/turnQueue.ts), so several of them together could keep the
 * GM's waiting for longer than a change waits.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import type { Socket } from 'socket.io-client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { mapHeld } from '../../__tests__/helpers/lockWaits';
import { createWsTestServer, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { backgroundWork } from '../../utils/backgroundWork';
import { withMapsLocked, writersWaitingFor } from '../../utils/mapTokens';
import { TURNS_BEFORE_THE_GM } from '../../utils/turnQueue';

jest.setTimeout(20000);

const app = createTestApp();
const TOKEN = {
  id: randomUUID(), name: 'Smith', imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token',
  visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {}, initiative: null,
};
let server: WsTestServer;
let gmId: string;
let campaignId: string;
let mapId: string;
let agent: ReturnType<typeof request.agent>;
let gm: Socket;

beforeAll(async () => {
  const gmUser = await createTestUser({ email: `ahead-${randomUUID()}@test.cozyvtt.local` });
  gmId = gmUser.id;
  campaignId = (await createTestCampaign(gmId)).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM' } });
  agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: gmUser.email, password: TEST_PASSWORD })).status).toBe(200);
  server = await createWsTestServer();
  gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
});
beforeEach(async () => {
  mapId = (await prisma.map.create({
    data: { campaignId, name: 'Hall', imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: [TOKEN], annotations: [] },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
});
afterEach(() => backgroundWork.finished());
afterAll(async () => {
  gm?.disconnect();
  await server?.close();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
});

const address = () => `/api/campaigns/${campaignId}/maps/${mapId}`;
/** What supertest sends once it is waited for. */
const asked = (sent: PromiseLike<{ status: number }>) => sent.then(({ status }) => { expect(status).toBe(200); });

it.each<[what: string, send: () => unknown]>([
  ['an edit of the map', () => asked(agent.put(address()).send({ name: 'Cellar' }))],
  ['an edit of a token', () => asked(agent.put(`${address()}/tokens/${TOKEN.id}`).send({ name: 'Baker' }))],
  ['a wall', () => gm.emit('wall:add', { mapId, segment: { id: randomUUID(), x1: 0, y1: 0, x2: 50, y2: 0, type: 'wall' } })],
  ['a drop', () => gm.emit('token.move.end', { mapId, tokenId: TOKEN.id, x: 4, y: 4 })],
  ['a number in the order', () => gm.emit('initiative.set', { mapId, tokenId: TOKEN.id, value: 12 })],
])('makes %s of the GM\'s after a few of the others\'', async (_what, send) => {
  const stored = async () => {
    const { name, tokens, wallSegments } = await prisma.map.findUniqueOrThrow({ where: { id: mapId } });
    return JSON.stringify([name, tokens, wallSegments]);
  };
  const before = await stored();
  const isMade: boolean[] = [];
  const { letGo } = await mapHeld(mapId);
  // Five members, with as many each as one may have in the line.
  const others = Array.from({ length: 15 }, (_, n) => withMapsLocked([mapId], async () => { isMade.push((await stored()) !== before); }, { sender: `member ${n % 5}` }));
  const sent = send();
  for (let tries = 0; writersWaitingFor(mapId) <= others.length && tries < 300; tries += 1) await new Promise((resolve) => { setTimeout(resolve, 10); });
  expect(writersWaitingFor(mapId)).toBe(others.length + 1);
  await letGo();
  await Promise.all([sent, ...others]);
  // The turn that was held is one of those before it.
  expect(isMade).toEqual(others.map((_, n) => n >= TURNS_BEFORE_THE_GM - 1));
});
