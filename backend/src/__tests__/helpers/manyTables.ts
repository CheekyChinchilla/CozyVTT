/**
 * Many tables at once, each on a large lit map of its own, with their GM and
 * one player connected to each: what one person who makes campaigns can have
 * the server work on at the same time.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import { createTestApp } from './test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from './db';
import { createWsTestServer, type WsTestServer } from './websocket-test-server';
import { Listener, token } from './foggedTable';
import { toJson } from '../../utils/prisma-json';
import { forgetLights } from '../../websocket/lightsHeld';
import { asPage, campaignSockets } from '../../websocket/utils';

const [SIDE, CELL] = [60, 50];
/** The player's token on each map, and one of the GM's beside it. */
export const [MINE, RAT] = ['mine', 'rat'];
/** A closed door on each map that the player's token sees. */
const DOOR = randomUUID();

export interface OneTable { campaignId: string; mapId: string; gm: Listener; player: Listener }
export interface ManyTables {
  server: WsTestServer;
  app: ReturnType<typeof createTestApp>;
  gmId: string;
  playerId: string;
  tables: OneTable[];
  /** The GM's signed-in REST caller, and the player's. */
  rest: Record<'gm' | 'player', ReturnType<typeof request.agent>>;
  /** Put every map back, with walls no sight has been cast among, and forget what was sent before. */
  set(over?: Record<string, unknown>): Promise<void>;
  close(): Promise<void>;
}

let corners = 0;
/** Enough walls and tokens that a map is some hundred kilobytes of its own. */
function largeMap(over: Record<string, unknown> = {}) {
  corners += 1;
  return {
    width: SIDE, height: SIDE, gridSize: CELL, gridType: 'square', fogEnabled: false, lightingEnabled: true, globalIllumination: true, lights: [],
    fogData: toJson({ fogCols: SIDE, fogRows: SIDE, cellPx: CELL, revealed: Array.from({ length: SIDE * SIDE }, () => false) }),
    wallSegments: toJson(Array.from({ length: 300 }, (_, w) => ({
      id: w === 0 ? DOOR : `wall-${w}`, x1: 5 * w, y1: 200 + (corners % 500), x2: 5 * w + 30, y2: 230 + (corners % 500), type: w === 0 ? 'door-closed' : 'wall',
    }))),
    tokens: toJson([
      token(MINE, 10, 10, { controlledBy: over.controlledBy }), token(RAT, 12, 10),
      ...Array.from({ length: 400 }, (_, i) => token(`crowd-${i}`, i % SIDE, 20 + (i % 30))),
    ]),
  };
}

export async function manyTables(label: string, count: number): Promise<ManyTables> {
  const app = createTestApp();
  const [gmUser, playerUser] = await Promise.all(['gm', 'player'].map((who) => createTestUser({ email: `${label}-${who}-${randomUUID().slice(0, 8)}@test.cozyvtt.local` })));
  const server = await createWsTestServer();
  const [gmCookie, playerCookie] = [await server.loginAs(gmUser.id), await server.loginAs(playerUser.id)];
  const tables: OneTable[] = [];
  for (let i = 0; i < count; i += 1) {
    const campaign = await createTestCampaign(gmUser.id, { name: `${label} ${i}` });
    await prisma.campaignMembership.createMany({ data: [
      { userId: gmUser.id, campaignId: campaign.id, role: 'GM', characterIds: [] },
      { userId: playerUser.id, campaignId: campaign.id, role: 'PLAYER', characterIds: [] },
    ] });
    const map = await prisma.map.create({ data: { campaignId: campaign.id, name: `Map ${i}`, imageUrl: '', baseLayerUrl: '', annotations: [], ...largeMap({ controlledBy: playerUser.id }) } });
    await prisma.campaign.update({ where: { id: campaign.id }, data: { currentMapId: map.id, status: 'ACTIVE' } });
    tables.push({
      campaignId: campaign.id, mapId: map.id,
      gm: new Listener(await server.connectAndAuth(gmCookie, campaign.id)),
      player: new Listener(await server.connectAndAuth(playerCookie, campaign.id)),
    });
  }
  const signedIn = async (email: string) => {
    const agent = request.agent(app);
    const res = await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD });
    if (res.status !== 200) throw new Error(`sign-in answered ${res.status}`);
    return agent;
  };
  return {
    server, app, gmId: gmUser.id, playerId: playerUser.id, tables,
    rest: { gm: await signedIn(gmUser.email), player: await signedIn(playerUser.email) },
    async set(over = {}) {
      for (const { mapId } of tables) await prisma.map.update({ where: { id: mapId }, data: { ...largeMap({ controlledBy: playerUser.id }), ...over } });
      for (const { campaignId, gm, player } of tables) {
        gm.clear();
        player.clear();
        // None has been sent a light of the map as it now is, whatever the test before this one sent or did not.
        for (const connection of await campaignSockets(server.io, campaignId)) forgetLights(asPage(connection));
      }
    },
    async close() {
      await server.close();
      const ids = tables.map(({ campaignId }) => campaignId);
      await prisma.campaign.updateMany({ where: { id: { in: ids } }, data: { currentMapId: null } });
      await prisma.map.deleteMany({ where: { campaignId: { in: ids } } });
      await cleanupCampaigns(ids);
      await cleanupUsers([gmUser.id, playerUser.id]);
      await prisma.$disconnect();
    },
  };
}
