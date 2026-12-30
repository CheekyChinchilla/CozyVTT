/**
 * Reset Explored Areas is not undone by a player's memory being written at
 * that moment.
 *
 * A write of a player's explored memory reads the row and writes it back
 * with the new cells, holding that player's lock. The reset took no lock, so
 * a write that had read the old row before the reset deleted it wrote the
 * old memory back after, and the player kept every area the GM had just
 * cleared. The reset now takes each player's lock before it deletes, so a
 * write in flight finishes first and is deleted with the rest.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { prisma } from '../../config/database';
import { LIVE_CHANGE } from '../../services/changeThatWaits';
import { NOT_MADE } from '../../utils/refused';
import { readFog, toJson } from '../../utils/prisma-json';
import { takeRows, untilBlockedBy, waitingFor } from '../../__tests__/helpers/lockWaits';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { soon } from '../../__tests__/helpers/soon';

jest.setTimeout(30000);

const runId = randomUUID().slice(0, 8);

let server: WsTestServer;
let gmId: string;
let playerId: string;
let campaignId: string;
let mapId: string;
let gmCookie: string;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const memory = (cells: number[]) => ({ cellPx: 50, cols: 4, rows: 4, revealed: Array.from({ length: 16 }, (_, i) => cells.includes(i)) });

beforeAll(async () => {
  const [gm, player] = await Promise.all(['dm', 'player'].map((name) =>
    prisma.user.create({ data: { email: `explorerace-${name}-${runId}@test.cozyvtt.local`, passwordHash: 'not-used-by-socket-auth', displayName: `Race ${name}` } })));
  gmId = gm.id;
  playerId = player.id;
  campaignId = (await prisma.campaign.create({ data: { name: `Explore race ${runId}`, ownerId: gmId, vibeSettings: {} } })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Race', imageUrl: '/api/assets/maps/none', baseLayerUrl: '/api/assets/maps/none',
      width: 4, height: 4, gridSize: 50, tokens: [], annotations: [], lightingEnabled: true, explorationEnabled: true,
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  server = await createWsTestServer();
  gmCookie = await server.loginAs(gmId);
});

afterAll(async () => {
  await server?.close();
  await prisma.mapExploration.deleteMany({ where: { mapId } });
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId } });
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.user.deleteMany({ where: { id: { in: [gmId, playerId] } } });
  await prisma.$disconnect();
});

it('deletes a memory written while the reset was asked for', async () => {
  await prisma.mapExploration.create({ data: { mapId, userId: playerId, explored: toJson(memory([0, 1, 2])) } });
  const gm = await server.connectAndAuth(gmCookie, campaignId);
  const resetDone = waitForEvent(gm, 'exploration:state', 10000);

  // A write of the player's memory under way: it has read the old row and
  // holds the player's lock while the GM resets.
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}), hashtext(${playerId}))`;
    const row = await tx.mapExploration.findUniqueOrThrow({ where: { mapId_userId: { mapId, userId: playerId } } });
    gm.emit('exploration:reset', { mapId });
    await pause(500);
    const explored = row.explored as { revealed: boolean[] };
    explored.revealed[3] = true;
    await tx.mapExploration.upsert({
      where: { mapId_userId: { mapId, userId: playerId } },
      create: { mapId, userId: playerId, explored: toJson(explored) },
      update: { explored: toJson(explored) },
    });
  });
  await resetDone;

  expect(await prisma.mapExploration.findUnique({ where: { mapId_userId: { mapId, userId: playerId } } })).toBeNull();
});

it('says so where a write keeps the memory for longer than the reset may wait, and leaves what was explored and what was just reported', async () => {
  await prisma.mapExploration.create({ data: { mapId, userId: playerId, explored: toJson({ ...memory([0, 1]), fogCols: 4, fogRows: 4 }) } });
  const [gm, player] = [await server.connectAndAuth(gmCookie, campaignId), await server.connectAndAuth(await server.loginAs(playerId), campaignId)];
  const hold = takeRows(prisma, (tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}), hashtext(${playerId}))`);
  const pid = await hold.taken();
  let limited: jest.ReplaceProperty<number> | undefined;
  try {
    player.emit('exploration:reveal', { mapId, cells: [5] });
    await untilBlockedBy(prisma, pid, 'the report');
    // The reset's limit alone: the report goes on waiting.
    limited = jest.replaceProperty(LIVE_CHANGE, 'timeout', 700);
    const refused = waitForEvent(gm, 'error');
    gm.emit('exploration:reset', { mapId });
    expect(await refused).toEqual({ message: NOT_MADE.tooLong });
    // The report asks again now and then, for a moment each time.
    let waits = await waitingFor(prisma, pid);
    for (let tries = 0; tries < 20 && waits.length > 0; tries += 1) {
      await pause(20);
      waits = await waitingFor(prisma, pid);
    }
    expect(waits).toEqual([]);
  } finally {
    limited?.restore();
    await hold.letGo();
  }
  const reported = async () => readFog((await prisma.mapExploration.findUniqueOrThrow({ where: { mapId_userId: { mapId, userId: playerId } } })).explored)?.revealed;
  await soon(async () => (await reported())?.[5] === true);
  expect(await reported()).toEqual(memory([0, 1, 5]).revealed);
});

it('writes what was reported once the memory is free, also where that took longer than a change may wait', async () => {
  await prisma.mapExploration.deleteMany({ where: { mapId } });
  await prisma.mapExploration.create({ data: { mapId, userId: playerId, explored: toJson({ ...memory([0, 1]), fogCols: 4, fogRows: 4 }) } });
  const player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
  const limited = jest.replaceProperty(LIVE_CHANGE, 'timeout', 200);
  const hold = takeRows(prisma, (tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}), hashtext(${playerId}))`);
  const pid = await hold.taken();
  player.emit('exploration:reveal', { mapId, cells: [5] });
  await untilBlockedBy(prisma, pid, 'the report');
  await pause(500);
  limited.restore();
  await hold.letGo();
  const reported = async () => readFog((await prisma.mapExploration.findUniqueOrThrow({ where: { mapId_userId: { mapId, userId: playerId } } })).explored)?.revealed;
  await soon(async () => (await reported())?.[5] === true);
  expect(await reported()).toEqual(memory([0, 1, 5]).revealed);
});
