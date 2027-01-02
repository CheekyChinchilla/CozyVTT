/**
 * A drop past the edge of a map the GM made smaller during the drag.
 *
 * The drop is refused under the map's lock, where the map's size is read.
 * The mover's screen has already drawn it, and the frames carried the token
 * to everyone watching, so each of them is told where the token is, as the
 * map holds it then.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { prisma } from '../../config/database';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { sessionOf, untilBlockedBy } from '../../__tests__/helpers/lockWaits';
import { readTokens } from '../../utils/prisma-json';

jest.setTimeout(20000);

const runId = randomUUID().slice(0, 8);
const email = (name: string) => `edge-${name}-${runId}@test.cozyvtt.local`;

let server: WsTestServer;
let gmId: string;
let playerId: string;
let otherId: string;
let campaignId: string;
let mapId: string;
let gmCookie: string;
let playerCookie: string;
let otherCookie: string;

const OWN = 'own-token';
const NPC = 'npc-token';

type Moved = { tokenId: string; mapId: string; x: number; y: number; movedBy: string | null };

const token = (id: string, controlledBy: string | null, position = { x: 1, y: 1 }) => ({
  id, name: id, imageUrl: '', position, size: { width: 1, height: 1 }, layer: 'token', visible: true,
  controlledBy, rotation: 0, conditions: [], metadata: {},
});

const positionOf = async (id: string) => {
  const row = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } });
  return readTokens(row.tokens).find((t) => t.id === id)?.position;
};

beforeAll(async () => {
  const [gm, player, other] = await Promise.all(
    ['gm', 'player', 'other'].map((name) =>
      prisma.user.create({ data: { email: email(name), passwordHash: 'not-used-by-socket-auth', displayName: `Edge ${name}` } })
    )
  );
  gmId = gm.id;
  playerId = player.id;
  otherId = other.id;
  const campaign = await prisma.campaign.create({ data: { name: `Edge ${runId}`, ownerId: gmId, vibeSettings: {}, status: 'ACTIVE' } });
  campaignId = campaign.id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: otherId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  const map = await prisma.map.create({
    data: {
      campaignId, name: 'Edge Map', imageUrl: '/api/assets/maps/none', baseLayerUrl: '/api/assets/maps/none',
      width: 20, height: 20, gridSize: 50, fogEnabled: false, annotations: [], tokens: [token(OWN, playerId), token(NPC, null)],
    },
  });
  mapId = map.id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  server = await createWsTestServer();
  [gmCookie, playerCookie, otherCookie] = await Promise.all([server.loginAs(gmId), server.loginAs(playerId), server.loginAs(otherId)]);
});

beforeEach(async () => {
  await prisma.map.update({ where: { id: mapId }, data: { width: 20, height: 20, tokens: [token(OWN, playerId), token(NPC, null)] } });
});

afterAll(async () => {
  await server?.close();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId } });
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.user.deleteMany({ where: { id: { in: [gmId, playerId, otherId] } } });
  await prisma.$disconnect();
});

describe('a drop past the edge of a map made smaller during the drag', () => {
  it('is refused, and a player\'s token is put back for the mover, the GM and a player who watched', async () => {
    const player = await server.connectAndAuth(playerCookie, campaignId);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const other = await server.connectAndAuth(otherCookie, campaignId);
    const framedGm = waitForEvent<Moved>(gm, 'token.moved');
    const framedOther = waitForEvent<Moved>(other, 'token.moved');
    player.emit('token.move.start', { tokenId: OWN, mapId });
    player.emit('token.move', { tokenId: OWN, mapId, x: 14, y: 4 });
    expect((await framedGm).x).toBe(14);
    expect((await framedOther).x).toBe(14);

    await prisma.map.update({ where: { id: mapId }, data: { width: 10 } });
    const denial = waitForEvent<{ message: string }>(player, 'error');
    const toMover = waitForEvent<Moved>(player, 'token.moved');
    const toGm = waitForEvent<Moved>(gm, 'token.moved');
    const toOther = waitForEvent<Moved>(other, 'token.moved');
    player.emit('token.move.end', { tokenId: OWN, mapId, x: 15, y: 4 });

    const back = { tokenId: OWN, mapId, x: 1, y: 1, movedBy: null };
    expect((await denial).message).toBe('Token position out of bounds');
    expect(await toMover).toEqual(back);
    expect(await toGm).toEqual(back);
    expect(await toOther).toEqual(back);
    expect(await positionOf(OWN)).toEqual({ x: 1, y: 1 });
    [player, gm, other].forEach((s) => s.disconnect());
  });

  it('puts a GM\'s token back for the GM and a player who watched', async () => {
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(playerCookie, campaignId);
    const framed = waitForEvent<Moved>(player, 'token.moved');
    gm.emit('token.move.start', { tokenId: NPC, mapId });
    gm.emit('token.move', { tokenId: NPC, mapId, x: 4, y: 14 });
    expect((await framed).y).toBe(14);

    await prisma.map.update({ where: { id: mapId }, data: { height: 10 } });
    const toGm = waitForEvent<Moved>(gm, 'token.moved');
    const toPlayer = waitForEvent<Moved>(player, 'token.moved');
    gm.emit('token.move.end', { tokenId: NPC, mapId, x: 4, y: 15 });

    const back = { tokenId: NPC, mapId, x: 1, y: 1, movedBy: null };
    expect(await toGm).toEqual(back);
    expect(await toPlayer).toEqual(back);
    [gm, player].forEach((s) => s.disconnect());
  });

  // The map is made smaller, and the token moved, after the drop was sent
  // and before it is judged: the handler has read the map as it was and
  // waits for the map's lock, which this test holds. Where the token is
  // put back is the place read under the lock.
  it('puts the token back where the map holds it once the drop has the lock, not where it was when the drop arrived', async () => {
    const player = await server.connectAndAuth(playerCookie, campaignId);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const framed = waitForEvent<Moved>(gm, 'token.moved');
    player.emit('token.move.start', { tokenId: OWN, mapId });
    player.emit('token.move', { tokenId: OWN, mapId, x: 14, y: 4 });
    await framed;

    const toMover = waitForEvent<Moved>(player, 'token.moved');
    const toGm = waitForEvent<Moved>(gm, 'token.moved');
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}))`;
      player.emit('token.move.end', { tokenId: OWN, mapId, x: 15, y: 4 });
      await untilBlockedBy(prisma, await sessionOf(tx), 'The drop');
      await tx.map.update({ where: { id: mapId }, data: { width: 10, tokens: [token(OWN, playerId, { x: 3, y: 2 }), token(NPC, null)] } });
    }, { timeout: 15_000 });

    expect(await toMover).toMatchObject({ x: 3, y: 2, movedBy: null });
    expect(await toGm).toMatchObject({ x: 3, y: 2, movedBy: null });
    [player, gm].forEach((s) => s.disconnect());
  });

  it('tells a mover with no drag recorded where the token is', async () => {
    const player = await server.connectAndAuth(playerCookie, campaignId);
    const toMover = waitForEvent<Moved>(player, 'token.moved');
    player.emit('token.move.end', { tokenId: OWN, mapId, x: 99, y: 4 });
    expect(await toMover).toEqual({ tokenId: OWN, mapId, x: 1, y: 1, movedBy: null });
    player.disconnect();
  });
});
