/**
 * What the pages are told of a map is never overtaken by something newer that
 * is not told in the map's turn: what a player has explored, which is written
 * and sent once a second, the GM's reset of it, and the table going to another
 * map, whose pages are told in the turn of that one.
 *
 * And explored areas are forgotten in memory only where they are deleted.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import type { Prisma } from '@prisma/client';
import type { Socket } from 'socket.io-client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createWsTestServer, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { failReadsOfTellings, whenPagesAreRead } from '../../__tests__/helpers/tellingReads';
import { prisma as appPrisma } from '../../config/database';
import { backgroundWork } from '../../utils/backgroundWork';
import { MAP_TURN_LIMITS, withMapsLocked } from '../../utils/mapTokens';
import { toJson } from '../../utils/prisma-json';
import { sendMapToGm } from '../../websocket/mapNews';
import { mapsWithUntoldNews, tellNews } from '../../websocket/shared';

jest.setTimeout(20000);

const app = createTestApp();
let server: WsTestServer;
let gmId: string;
let playerId: string;
let campaignId: string;
let mapId: string;
let nextMapId: string;
let agent: ReturnType<typeof request.agent>;
let gm: Socket;
let player: Socket;

const until = async (what: string, done: () => boolean | Promise<boolean>): Promise<void> => {
  for (let tries = 0; !(await done()); tries += 1) {
    if (tries > 500) throw new Error(`never came: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

/** A promise, and what settles it. */
function pending() {
  let settle!: () => void;
  return { promise: new Promise<void>((resolve) => { settle = resolve; }), settle };
}

beforeAll(async () => {
  const stamp = Date.now();
  const gmUser = await createTestUser({ email: `order-gm-${stamp}@test.cozyvtt.local`, displayName: 'GM' });
  const playerUser = await createTestUser({ email: `order-player-${stamp}@test.cozyvtt.local`, displayName: 'Player' });
  [gmId, playerId] = [gmUser.id, playerUser.id];
  campaignId = (await createTestCampaign(gmId, { name: `Order ${stamp}` })).id;
  await prisma.campaignMembership.createMany({
    data: [{ userId: gmId, campaignId, role: 'GM', characterIds: [] }, { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] }],
  });
  agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: gmUser.email, password: TEST_PASSWORD })).status).toBe(200);
  server = await createWsTestServer();
  gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
  player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
});

beforeEach(async () => {
  const made = async (name: string) => (await prisma.map.create({
    data: { campaignId, name, imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: [], annotations: [], explorationEnabled: true },
  })).id;
  [mapId, nextMapId] = [await made('First'), await made('Next')];
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
});

afterEach(async () => {
  jest.restoreAllMocks();
  for (const socket of [gm, player]) socket.offAny();
  await backgroundWork.finished();
});

afterAll(async () => {
  for (const socket of [gm, player]) socket?.disconnect();
  await server?.close();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

const memory = (cells: number[], fogCols = 10) => toJson({
  cellPx: 50, fogCols, fogRows: 10, revealed: Array.from({ length: fogCols * 10 }, (_cell, index) => cells.includes(index)),
});
const remember = (cells: number[], fogCols?: number) => prisma.mapExploration.create({ data: { mapId, userId: playerId, explored: memory(cells, fogCols) } });
const rememberedCells = async (): Promise<number[]> => {
  const row = await prisma.mapExploration.findUnique({ where: { mapId_userId: { mapId, userId: playerId } } });
  return ((row?.explored as { revealed: boolean[] } | undefined)?.revealed ?? []).flatMap((seen, index) => (seen ? [index] : []));
};

/** What the player's page holds of explored areas, by what it is sent. */
function pageOf(socket: Socket): { cells: number[]; heard: number } {
  const page = { cells: [] as number[], heard: 0 };
  socket.onAny((name: string, data?: { mapId?: string; cells?: number[] }) => {
    if (name !== 'exploration:state' || data?.mapId !== mapId) return;
    page.cells = data.cells ?? [];
    page.heard += 1;
  });
  return page;
}

/** Once every event sent so far has arrived. */
async function everythingArrived(socket: Socket): Promise<void> {
  await backgroundWork.finished();
  const pong = new Promise((resolve) => { socket.once('pong', resolve); });
  socket.emit('ping');
  await pong;
}

/** Start telling `news` of the map, and hold the answer to its last read until it is let go. */
async function heldTelling(news: Parameters<typeof tellNews>[3]): Promise<{ letGo: () => Promise<void> }> {
  const free = pending();
  const reads = whenPagesAreRead(async (read) => { const row = await read(); await free.promise; return row; }, 1);
  const telling = tellNews(server.io, campaignId, mapId, news);
  await until('its read', () => reads.calls === 1);
  // The read has its answer from before whatever comes next.
  await new Promise((resolve) => setTimeout(resolve, 50));
  return { letGo: async () => { free.settle(); await telling; } };
}

describe('explored areas', () => {
  it('a player reveals while the stored ones are told are not taken back on their page', async () => {
    await remember([5]);
    const page = pageOf(player);
    const { letGo } = await heldTelling({ explored: true });
    player.emit('exploration:reveal', { mapId, cells: [9] });
    await until('what they revealed', () => page.cells.includes(9));
    await letGo();
    await everythingArrived(player);
    expect(page.cells).toEqual([5, 9]);
  });

  it('are not shown again by a telling that read them before the GM reset them', async () => {
    await remember([5]);
    const page = pageOf(player);
    const { letGo } = await heldTelling({ explored: true });
    gm.emit('exploration:reset', { mapId });
    await until('the reset', async () => (await prisma.mapExploration.count({ where: { mapId } })) === 0);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await letGo();
    // By that telling, and by the reset's own, which had its turn after it.
    await until('both tellings', () => page.heard > 1);
    await everythingArrived(player);
    expect(page.cells).toEqual([]);
  });

  it('are not shown again by what was written of them just before the GM reset them', async () => {
    const page = pageOf(player);
    const [free, asked] = [pending(), pending()];
    const ask = appPrisma.campaign.findUnique.bind(appPrisma.campaign) as (args: never) => unknown;
    let held = false;
    // The read a memory's own telling makes, of the map the table is on.
    jest.spyOn(appPrisma.campaign, 'findUnique').mockImplementation((async (args: never) => {
      const row = await ask(args);
      if (!held && JSON.stringify(args).endsWith('"select":{"currentMapId":true}}')) {
        held = true;
        asked.settle();
        await free.promise;
      }
      return row;
    }) as never);
    player.emit('exploration:reveal', { mapId, cells: [9] });
    await asked.promise;
    gm.emit('exploration:reset', { mapId });
    await until('the reset told', () => page.heard > 0);
    free.settle();
    await everythingArrived(player);
    expect(page.cells).toEqual([]);
  });

  it('are not shown again by an answer that read them before the GM reset them', async () => {
    await remember([5]);
    const page = pageOf(player);
    const [free, asked] = [pending(), pending()];
    const ask = appPrisma.mapExploration.findUnique.bind(appPrisma.mapExploration) as (args: never) => unknown;
    jest.spyOn(appPrisma.mapExploration, 'findUnique').mockImplementationOnce((async (args: never) => {
      const row = await ask(args);
      asked.settle();
      await free.promise;
      return row;
    }) as never);
    player.emit('exploration:request', { mapId });
    await asked.promise;
    gm.emit('exploration:reset', { mapId });
    await until('the reset told', () => page.heard > 0);
    free.settle();
    await everythingArrived(player);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(page.cells).toEqual([]);
  });

  it('the GM reset are forgotten by the pages later, where they cannot be told then', async () => {
    await remember([5]);
    const page = pageOf(player);
    player.emit('exploration:request', { mapId });
    await until('what is stored', () => page.cells.length > 0);
    const failing = failReadsOfTellings();
    gm.emit('exploration:reset', { mapId });
    await until('the reset', async () => (await prisma.mapExploration.count({ where: { mapId } })) === 0);
    await until('the news kept', () => mapsWithUntoldNews().includes(mapId));
    failing.mend();
    await until('the reset told', () => page.cells.length === 0);
  });
});

describe('an edit that starts the explored areas again', () => {
  const widen = async () => { expect((await agent.put(`/api/campaigns/${campaignId}/maps/${mapId}`).send({ width: 20 })).status).toBe(200); };

  it('deletes them once after the pages have the map, though it takes a second try to tell them so', async () => {
    let reads = 0;
    whenPagesAreRead(async (read) => {
      reads += 1;
      // The map is sent, and its explored areas are to be.
      if (reads !== 2) return read();
      await remember([5], 20);
      throw new Error('the database is down');
    });
    await widen();
    await until('the second try', () => reads >= 3);
    await everythingArrived(player);
    expect(await rememberedCells()).toEqual([5]);
  });

  it('forgets nothing a player has reported where its turn ends before they are deleted', async () => {
    jest.replaceProperty(MAP_TURN_LIMITS, 'tellMs', 2000);
    // From the second on they are the telling's, which asks again while the lock is held: it lists whose memory it deletes once it has forgotten what is reported.
    let deletions = 0;
    const real = appPrisma.$transaction.bind(appPrisma) as (work: (tx: Prisma.TransactionClient) => Promise<unknown>, options?: object) => Promise<unknown>;
    jest.spyOn(appPrisma, '$transaction').mockImplementation(((work: (tx: Prisma.TransactionClient) => Promise<unknown>, options?: object) => real((tx) => {
      const explored = new Proxy(tx.mapExploration, {
        get: (target, key) => {
          if (key === 'findMany') deletions += 1;
          return Reflect.get(target, key) as unknown;
        },
      });
      return work(new Proxy(tx, { get: (target, key) => (key === 'mapExploration' ? explored : Reflect.get(target, key) as unknown) }));
    }, options)) as never);
    const [locked, free] = [pending(), pending()];
    let writing: Promise<unknown> | undefined;
    const seen = { width: 20, height: 10, imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0 };
    whenPagesAreRead(async (read) => {
      player.emit('exploration:reveal', { mapId, cells: [7], ...seen });
      await until('what they saw first', async () => (await rememberedCells()).includes(7));
      player.emit('exploration:reveal', { mapId, cells: [8], ...seen });
      writing = prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}), hashtext(${playerId}))`;
        locked.settle();
        await free.promise;
      }, { timeout: 10000 });
      await locked.promise;
      return read();
    }, 1);
    await widen();
    await until('the deletion of the telling', () => deletions >= 2);
    // Until the turn of the edit is over.
    await withMapsLocked([mapId], async () => undefined);
    free.settle();
    await writing;
    await until('what they saw next', async () => (await rememberedCells()).includes(8));
    expect(await rememberedCells()).toEqual([7, 8]);
  });
});

it('the table going to another map is the last its pages hear of which map it is on', async () => {
  const shown: unknown[] = [];
  player.onAny((name: string, data?: { mapId?: string }) => { if (name === 'map.changed') shown.push(data?.mapId); });
  const { letGo } = await heldTelling({ map: 'everyone' });
  expect((await agent.put(`/api/campaigns/${campaignId}/maps/${nextMapId}/set-current`).send()).status).toBe(200);
  await until('the next map', () => shown.includes(nextMapId));
  await letGo();
  await everythingArrived(player);
  expect(shown.at(-1)).toBe(nextMapId);
});

it('a page sent the map as it is after a fog operation of another one stays on the map the table goes to', async () => {
  const free = pending();
  let reads = 0;
  const findUnique = async (args: Parameters<typeof appPrisma.map.findUnique>[0]) => {
    const row = await appPrisma.map.findUnique(args);
    reads += 1;
    if (reads === 1) await free.promise;
    return row;
  };
  const shown: unknown[] = [];
  gm.onAny((name: string, data?: { mapId?: string }) => { if (name === 'map.changed') shown.push(data?.mapId); });
  const socket = server.io.sockets.sockets.get(gm.id ?? '');
  const sending = sendMapToGm({ map: { findUnique } } as never, socket as never, campaignId, mapId);
  await until('its read', () => reads === 1);
  expect((await agent.put(`/api/campaigns/${campaignId}/maps/${nextMapId}/set-current`).send()).status).toBe(200);
  await until('the next map', () => shown.includes(nextMapId));
  free.settle();
  await sending;
  await everythingArrived(gm);
  expect(shown.at(-1)).toBe(nextMapId);
});
