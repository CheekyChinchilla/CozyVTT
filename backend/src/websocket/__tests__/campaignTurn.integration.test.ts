/**
 * Changes of one campaign's row take their turn before they take a connection.
 *
 * Each is made in a transaction that waits for the row. Many sent together,
 * by one GM at the live table, each held one of the pool's few connections
 * while it waited, and every other table waited with them.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import type { Socket } from 'socket.io-client';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { askedWhileHeld } from '../../__tests__/helpers/lockWaits';
import { createWsTestServer, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { prisma as appPrisma } from '../../config/database';
import { campaignChangesWaitingFor } from '../../services/gmNow';

jest.setTimeout(20000);

let server: WsTestServer;
let gm: Socket;
let gmId: string;
let campaignId: string;

beforeAll(async () => {
  const stamp = Date.now();
  gmId = (await createTestUser({ email: `turn-gm-${stamp}@test.cozyvtt.local`, displayName: 'GM' })).id;
  campaignId = (await createTestCampaign(gmId, { name: `Turns ${stamp}` })).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
  await prisma.campaign.update({
    where: { id: campaignId },
    data: { status: 'ACTIVE', vibeSettings: { enabled: true, periods: [{ name: 'dusk', hue: '#AA5500', filter: 'brightness(0.9)', audio: null }] } },
  });
  server = await createWsTestServer();
  gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
});

afterAll(async () => {
  gm?.disconnect();
  await server?.close();
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
});

const EVENTS: [event: string, data: object, answer: string][] = [
  ['vibe.update', { period: 'dusk' }, 'vibe.updated'],
  ['spirit_layer.toggle', { visible: true }, 'spirit_layer.toggled'],
  ['atmosphere.effect.set', { effect: 'rain' }, 'atmosphere.effect.updated'],
  ['atmosphere.audio.set', { assetId: null }, 'atmosphere.audio.updated'],
  ['dice.clearHistory', {}, 'dice.historyCleared'],
];
const TIMES = 2;
const SENT = EVENTS.length * TIMES;

it('holds one connection however many changes of a campaign are sent at once', async () => {
  const told: string[] = [];
  gm.onAny((event: string) => { told.push(event); });
  const opened = jest.spyOn(appPrisma, '$transaction');
  let held = 0;
  await askedWhileHeld(prisma, {
    lock: (tx) => tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${campaignId} FOR UPDATE`,
    ask: async () => {
      for (let n = 0; n < TIMES; n += 1) for (const [event, data] of EVENTS) gm.emit(event, data);
    },
    meanwhile: async () => {
      // Every one sent has either opened its transaction or is in the line.
      for (let tries = 0; opened.mock.calls.length + campaignChangesWaitingFor(campaignId) < SENT; tries += 1) {
        if (tries > 400) throw new Error(`only ${opened.mock.calls.length + campaignChangesWaitingFor(campaignId)} of ${SENT} arrived`);
        await new Promise((resolve) => { setTimeout(resolve, 10); });
      }
      held = opened.mock.calls.length;
    },
  });
  expect(held).toBe(1);

  // And each is made once the row is free.
  const unanswered = () => EVENTS.filter(([, , answer]) => told.filter((event) => event === answer).length < TIMES).map(([event]) => event);
  for (let tries = 0; unanswered().length > 0 && tries < 400; tries += 1) await new Promise((resolve) => { setTimeout(resolve, 10); });
  opened.mockRestore();
  expect(unanswered()).toEqual([]);
  expect(told).not.toContain('error');
  expect(campaignChangesWaitingFor(campaignId)).toBe(0);
});
