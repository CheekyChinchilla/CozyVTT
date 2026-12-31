/**
 * Explored-memory reports are written at most once a second per map and
 * player, and not at all when they add nothing.
 *
 * Each report read and rewrote the player's whole memory of the map, a
 * boolean per grid cell, even when every cell in it was already remembered,
 * and sent the whole memory back. Ten a second of those on a large map is a
 * steady stream of large writes. The ceiling was ten reports a second per
 * player, which two open tabs of one player, each reporting every 300 ms,
 * come close to; a report past it was dropped, and the cells in it were never
 * remembered, since the page does not send them again.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { prisma } from '../../config/database';
import { askedWhileHeld } from '../../__tests__/helpers/lockWaits';
import { soon } from '../../__tests__/helpers/soon';
import { createWsTestServer, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { restored } from '../../__tests__/helpers/restored';
import { SIGN_IN_ASKED } from '../../services/signedIn';
import { backgroundWork } from '../../utils/backgroundWork';
import { forgetUnwrittenReveals } from '../handlers/exploration';
import * as mapAccess from '../mapAccess';

jest.setTimeout(30000);

const runId = randomUUID().slice(0, 8);

let server: WsTestServer;
let gmId: string;
let playerId: string;
let campaignId: string;
let mapId: string;
let gmCookie: string;
let playerCookie: string;

type StateEvent = { mapId: string; userId: string; cells: number[] };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The cells the player's stored memory of the map holds. */
async function remembered(): Promise<number[]> {
  const row = await prisma.mapExploration.findUnique({ where: { mapId_userId: { mapId, userId: playerId } } });
  const revealed = (row?.explored as { revealed?: boolean[] } | null)?.revealed ?? [];
  return revealed.flatMap((on, i) => (on ? [i] : []));
}

beforeAll(async () => {
  const [gm, player] = await Promise.all(
    ['dm', 'player'].map((name) =>
      prisma.user.create({ data: { email: `explorewrites-${name}-${runId}@test.cozyvtt.local`, passwordHash: 'not-used-by-socket-auth', displayName: `Explore ${name}` } })
    )
  );
  gmId = gm.id;
  playerId = player.id;
  const campaign = await prisma.campaign.create({ data: { name: `Explore writes ${runId}`, ownerId: gmId, vibeSettings: {} } });
  campaignId = campaign.id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  const map = await prisma.map.create({
    data: {
      campaignId, name: 'Explore Writes Map', imageUrl: '/api/assets/maps/none', baseLayerUrl: '/api/assets/maps/none',
      width: 30, height: 30, gridSize: 50, tokens: [], annotations: [], lightingEnabled: true, explorationEnabled: true,
    },
  });
  mapId = map.id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  server = await createWsTestServer();
  [gmCookie, playerCookie] = await Promise.all([server.loginAs(gmId), server.loginAs(playerId)]);
});

afterAll(async () => {
  await server?.close();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId } });
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.user.deleteMany({ where: { id: { in: [gmId, playerId] } } });
  await prisma.$disconnect();
});

beforeEach(async () => {
  // A fresh second for the writes and for the ceiling.
  await server.quiet();
  forgetUnwrittenReveals();
  await prisma.mapExploration.deleteMany({ where: { mapId } });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('exploration:reveal', () => {
  it('writes a burst of reports once, the next a second later, and loses none of their cells', async () => {
    const player = await server.connectAndAuth(playerCookie, campaignId);
    const states: StateEvent[] = [];
    player.on('exploration:state', (d: StateEvent) => states.push(d));
    const writes = jest.spyOn(prisma, '$transaction');

    for (let i = 0; i < 10; i += 1) player.emit('exploration:reveal', { mapId, cells: [i] });
    await server.quiet();

    expect(writes.mock.calls.length).toBeLessThanOrEqual(2);
    expect(await remembered()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(states[states.length - 1].cells).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    player.disconnect();
  });

  it('keeps no square past the edge of the map, not even until the next write', async () => {
    const player = await server.connectAndAuth(playerCookie, campaignId);
    const looked = jest.spyOn(prisma.mapExploration, 'findUnique');

    player.emit('exploration:reveal', { mapId, cells: [30 * 30, 30 * 30 + 1, 4_000_000_000] });
    await server.quiet();
    expect(looked).not.toHaveBeenCalled();

    player.emit('exploration:reveal', { mapId, cells: [30 * 30 - 1, 30 * 30] });
    await server.quiet();
    expect(await remembered()).toEqual([30 * 30 - 1]);
    player.disconnect();
  });

  it('remembers nothing for a browser that signed out while its reports waited, and all that the player’s other browser sent', async () => {
    jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0);
    const other = await server.connectAndAuth(playerCookie, campaignId);
    /** What is remembered once a browser of the player's own has signed out while the write of `cells`, and of what `also` sends, waits. */
    const rememberedOf = async (cells: number[], also: () => void = () => undefined) => {
      const cookie = await server.loginAs(playerId);
      const leaving = await server.connectAndAuth(cookie, campaignId);
      await askedWhileHeld(prisma, {
        lock: (tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}), hashtext(${playerId}))`,
        ask: async () => {
          leaving.emit('exploration:reveal', { mapId, cells });
          // A cell both report is its newest reporter's, and two connections' reports come in any order.
          await sleep(100);
          also();
        },
        meanwhile: () => server.logout(cookie),
      });
      await backgroundWork.finished();
      leaving.disconnect();
      return remembered();
    };
    // Written at once, so what comes within the second is written together.
    other.emit('exploration:reveal', { mapId, cells: [0] });
    await server.quiet();
    expect(await rememberedOf([1, 2, 5], () => { other.emit('exploration:reveal', { mapId, cells: [5, 6] }); })).toEqual([0, 5, 6]);
    expect(await rememberedOf([3, 4])).toEqual([0, 5, 6]);
    other.disconnect();
  });

  it('writes and sends nothing for cells already remembered', async () => {
    const player = await server.connectAndAuth(playerCookie, campaignId);
    player.emit('exploration:reveal', { mapId, cells: [1, 2, 3] });
    await server.quiet();
    const writes = jest.spyOn(prisma, '$transaction');

    const quiet = server.silent(player, 'exploration:state');
    player.emit('exploration:reveal', { mapId, cells: [1, 2, 3] });
    await quiet();

    expect(writes).toHaveBeenCalledTimes(0);
    player.disconnect();
  });

  it("keeps every report from two of a player's tabs reporting at once", async () => {
    const first = await server.connectAndAuth(playerCookie, campaignId);
    const second = await server.connectAndAuth(playerCookie, campaignId);

    // Each tab every 70 ms for a second: 28 reports between them, more than
    // two tabs send at the page's 300 ms pace, and past the old ceiling of ten.
    for (let i = 0; i < 14; i += 1) {
      first.emit('exploration:reveal', { mapId, cells: [100 + i] });
      second.emit('exploration:reveal', { mapId, cells: [200 + i] });
      await sleep(70);
    }
    await server.quiet();

    const cells = await remembered();
    for (let i = 0; i < 14; i += 1) {
      expect(cells).toContain(100 + i);
      expect(cells).toContain(200 + i);
    }
    first.disconnect();
    second.disconnect();
  });

  // So a shutdown, and the end of a test file, let it be written first.
  it('counts a report waiting to be written as work under way until it is written', async () => {
    const player = await server.connectAndAuth(playerCookie, campaignId);
    player.emit('exploration:reveal', { mapId, cells: [7] });
    await server.quiet();
    player.emit('exploration:reveal', { mapId, cells: [8] });
    await soon(() => backgroundWork.underWay.includes('explored ground written'));

    expect(backgroundWork.underWay).toContain('explored ground written');
    await backgroundWork.finished();
    expect(await remembered()).toEqual([7, 8]);
    player.disconnect();
  });

  it.each([
    ['are not written to the database a restore puts in its place, and what is seen after it is', false, [7, 9]],
    ['are written where the restore failed', true, [7, 8, 9]],
  ])('reports still waiting to be written %s', async (_what, fails, held) => {
    const player = await server.connectAndAuth(playerCookie, campaignId);
    player.emit('exploration:reveal', { mapId, cells: [7] });
    await server.quiet();
    player.emit('exploration:reveal', { mapId, cells: [8] });
    await soon(() => backgroundWork.underWay.includes('explored ground written'));
    await restored(() => { if (!fails) forgetUnwrittenReveals(); }, fails);
    player.emit('exploration:reveal', { mapId, cells: [9] });
    await server.quiet();

    expect(await remembered()).toEqual(held);
    expect(backgroundWork.underWay).toEqual([]);
    player.disconnect();
  });

  it.each([
    ['is dropped where that replaced the database, and what is seen after it is written', false, [9]],
    ['is written where that failed', true, [8, 9]],
  ])('a report whose sender was still being looked up when a restore ran %s', async (_what, fails, held) => {
    const player = await server.connectAndAuth(playerCookie, campaignId);
    const { roleSince } = mapAccess;
    let goOn = () => {};
    const isAsked = new Promise<void>((resolve) => {
      jest.spyOn(mapAccess, 'roleSince').mockImplementationOnce(async (...asked) => {
        resolve();
        await new Promise<void>((go) => { goOn = go; });
        return roleSince(...asked);
      });
    });
    player.emit('exploration:reveal', { mapId, cells: [8] });
    await isAsked;
    await restored(() => { if (!fails) forgetUnwrittenReveals(); }, fails);
    goOn();
    await server.quiet();
    player.emit('exploration:reveal', { mapId, cells: [9] });
    await server.quiet();

    expect(await remembered()).toEqual(held);
    expect(backgroundWork.underWay).toEqual([]);
    player.disconnect();
  });

  it('tries a report no more that was refused in the restored database', async () => {
    const player = await server.connectAndAuth(playerCookie, campaignId);
    player.emit('exploration:reveal', { mapId, cells: [7] });
    await server.quiet();
    player.emit('exploration:reveal', { mapId, cells: [8] });
    await soon(() => backgroundWork.underWay.includes('explored ground written'));
    await restored();
    await server.quiet();

    expect(backgroundWork.underWay).toEqual([]);
    expect(await remembered()).toEqual([7]);
    player.disconnect();
  });

  it('forgets reports still waiting to be written when the GM resets the map', async () => {
    const player = await server.connectAndAuth(playerCookie, campaignId);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    player.emit('exploration:reveal', { mapId, cells: [7] });
    await server.quiet();
    player.emit('exploration:reveal', { mapId, cells: [8] });
    // Queued by now, and not due to be written for most of a second. (A
    // report that reaches the server after the reset is written, as it should
    // be: the player saw those cells after it.)
    await soon(() => backgroundWork.underWay.includes('explored ground written'));
    gm.emit('exploration:reset', { mapId });
    await server.quiet();

    expect(await remembered()).toEqual([]);
    player.disconnect();
    gm.disconnect();
  });
});
