/**
 * Where a token may be dropped over the socket, by how the map is laid out,
 * as over REST (tokenPositionByMapType.e2e.test.ts), and what the table is
 * told when a drop is refused.
 *
 * The frames of a drag have carried the token to every screen watching, so
 * a refused drop puts it back on each of them. A frame whose position is
 * not a finite number goes to nobody.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import type { Socket as ClientSocket } from 'socket.io-client';
import { prisma } from '../../config/database';
import { createWsTestServer, expectNoEvent, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { sessionOf, untilBlockedBy } from '../../__tests__/helpers/lockWaits';
import { readTokens } from '../../utils/prisma-json';

jest.setTimeout(30000);

const runId = randomUUID().slice(0, 8);
const OWN = 'own-token';
const HIDDEN = 'hidden-token';
const TYPES = ['square', 'none', 'hex-rows', 'hex-columns'] as const;
type GridType = (typeof TYPES)[number];
type Moved = { tokenId: string; mapId: string; x: number; y: number; movedBy: string | null; dragging?: boolean };

let server: WsTestServer;
let gmId: string;
let playerId: string;
let otherId: string;
let campaignId: string;
let mapId: string;
let gm: ClientSocket;
let player: ClientSocket;
let other: ClientSocket;

const token = (id: string, over: Record<string, unknown> = {}) => ({
  id, name: id, imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token', visible: true,
  controlledBy: null, rotation: 0, conditions: [], metadata: {}, ...over,
});
const positionOf = async (id: string) => {
  const row = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } });
  return readTokens(row.tokens).find((t) => t.id === id)?.position;
};
const layOut = (gridType: GridType) =>
  prisma.map.update({ where: { id: mapId }, data: { gridType, tokens: [token(OWN, { controlledBy: playerId }), token(HIDDEN, { visible: false })] } });
/** An event whose payload is this text, for a number JSON.stringify would not write. */
const emitRaw = (socket: ClientSocket, event: string, id: string, x: string, y: string) =>
  socket.io.engine.write(`2["${event}",{"tokenId":"${id}","mapId":"${mapId}","x":${x},"y":${y}}]`);

/** Pick the player's token up and carry it, until the GM and the other player have drawn it there. */
async function carry(): Promise<void> {
  const drawn = [gm, other].map((s) => waitForEvent<Moved>(s, 'token.moved'));
  player.emit('token.move.start', { tokenId: OWN, mapId });
  player.emit('token.move', { tokenId: OWN, mapId, x: 7, y: 4 });
  for (const frame of await Promise.all(drawn)) expect(frame).toMatchObject({ x: 7, y: 4, dragging: true });
}

beforeAll(async () => {
  const [gmUser, playerUser, otherUser] = await Promise.all(
    ['gm', 'player', 'other'].map((name) =>
      prisma.user.create({ data: { email: `drop-type-${name}-${runId}@test.cozyvtt.local`, passwordHash: 'x', displayName: `Drop ${name}` } })
    )
  );
  gmId = gmUser.id;
  playerId = playerUser.id;
  otherId = otherUser.id;
  campaignId = (await prisma.campaign.create({ data: { name: `Drop types ${runId}`, ownerId: gmId, vibeSettings: {}, status: 'ACTIVE' } })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: otherId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Causeway', imageUrl: '/api/assets/maps/none', baseLayerUrl: '/api/assets/maps/none',
      width: 10, height: 10, gridSize: 50, fogEnabled: false, annotations: [], tokens: [],
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  server = await createWsTestServer();
  [gm, player, other] = await Promise.all(
    [gmId, playerId, otherId].map(async (id) => server.connectAndAuth(await server.loginAs(id), campaignId))
  );
});

afterAll(async () => {
  await server?.close();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId } });
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.user.deleteMany({ where: { id: { in: [gmId, playerId, otherId] } } });
  await prisma.$disconnect();
});

describe('a drop a map takes', () => {
  it.each([
    ['square', { x: 3, y: 4 }, { x: 3, y: 4 }],
    ['none', { x: 3.5, y: 4.25 }, { x: 3.5, y: 4.25 }],
    ['none', { x: 3.12345, y: 4 }, { x: 3.123, y: 4 }],
    ['none', { x: 9.6, y: 0.0001 }, { x: 9, y: 0 }],
    // The second hex of the second row, and the second of the second column, of a map 10 cells high.
    ['hex-rows', { x: 1.5, y: 8.0566 }, { x: 1.5, y: 8.057 }],
    ['hex-columns', { x: 0.943, y: 7.5 }, { x: 0.943, y: 7.5 }],
    ['hex-columns', { x: 9.6, y: 0.0001 }, { x: 9, y: 0 }],
  ] as const)('on a %s map, at %j, is stored and told as %j', async (type, sent, at) => {
    await layOut(type);
    const told = [player, gm, other].map((s) => waitForEvent<Moved>(s, 'token.moved'));
    player.emit('token.move.end', { tokenId: OWN, mapId, ...sent });
    for (const moved of await Promise.all(told)) expect(moved).toMatchObject({ tokenId: OWN, ...at, movedBy: playerId });
    expect(await positionOf(OWN)).toEqual(at);
  });
});

describe('a drop a map refuses', () => {
  const refused: [GridType, string, string][] = [
    ['square', '3.5', '4'],
    ['square', '3', '4.0001'],
    ...TYPES.flatMap((type): [GridType, string, string][] => [
      [type, '1e999', '4'], [type, '3', '-1e999'], [type, 'null', '4'], [type, '"3"', '4'], [type, '3', '[4]'],
    ]),
  ];
  it.each(refused)('on a %s map, at %s, %s: the mover is told why, and every screen that saw the drag where the token is', async (type, x, y) => {
    await layOut(type);
    await carry();
    const denial = waitForEvent<{ message: string }>(player, 'error');
    const back = [player, gm, other].map((s) => waitForEvent<Moved>(s, 'token.moved'));
    emitRaw(player, 'token.move.end', OWN, x, y);
    expect(await denial).toEqual({ message: 'Invalid token move data' });
    for (const moved of await Promise.all(back)) expect(moved).toEqual({ tokenId: OWN, mapId, x: 1, y: 1, movedBy: null });
    expect(await positionOf(OWN)).toEqual({ x: 1, y: 1 });
  });

  it('with no drag recorded puts it back for the mover alone', async () => {
    await layOut('square');
    const quiet = [gm, other].map((s) => expectNoEvent(s, 'token.moved'));
    const back = waitForEvent<Moved>(player, 'token.moved');
    player.emit('token.move.end', { tokenId: OWN, mapId, x: 3.5, y: 4 });
    expect(await back).toEqual({ tokenId: OWN, mapId, x: 1, y: 1, movedBy: null });
    await Promise.all(quiet);
  });

  it('says nothing of a hidden token to a player', async () => {
    await layOut('square');
    const quiet = ['token.moved', 'token:appeared', 'token:disappeared', 'error'].flatMap((event) => [player, other].map((s) => expectNoEvent(s, event)));
    const back = waitForEvent<Moved>(gm, 'token.moved');
    gm.emit('token.move.start', { tokenId: HIDDEN, mapId });
    gm.emit('token.move.end', { tokenId: HIDDEN, mapId, x: 3.5, y: 4 });
    expect(await back).toMatchObject({ tokenId: HIDDEN, x: 1, y: 1 });
    await Promise.all(quiet);
  });

  it('is refused to someone who may not move the token as any drop is', async () => {
    await layOut('none');
    const denial = waitForEvent<{ message: string }>(other, 'error');
    const back = waitForEvent<Moved>(other, 'token.moved');
    emitRaw(other, 'token.move.end', OWN, '1e999', '4');
    expect((await denial).message).toMatch(/permission/);
    expect(await back).toMatchObject({ x: 1, y: 1 });
    expect(await positionOf(OWN)).toEqual({ x: 1, y: 1 });
  });

  // The drop has read the map and waits for its lock, which this test
  // holds, while the map's type changes.
  it('is judged by the type the map has under its lock', async () => {
    await layOut('none');
    await carry();
    const back = [player, gm, other].map((s) => waitForEvent<Moved>(s, 'token.moved'));
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}))`;
      player.emit('token.move.end', { tokenId: OWN, mapId, x: 3.5, y: 4 });
      await untilBlockedBy(prisma, await sessionOf(tx), 'The drop');
      await tx.map.update({ where: { id: mapId }, data: { gridType: 'square' } });
    }, { timeout: 15_000 });
    for (const moved of await Promise.all(back)) expect(moved).toMatchObject({ x: 1, y: 1, movedBy: null });
    expect(await positionOf(OWN)).toEqual({ x: 1, y: 1 });
  });
});

describe('a frame of a drag', () => {
  it.each(TYPES.flatMap((type) => [['1e999', '4'], ['3', '-1e999'], ['null', '4'], ['"NaN"', '4']].map(([x, y]) => [type, x, y] as const)))(
    'on a %s map, at %s, %s, goes to nobody', async (type, x, y) => {
      await layOut(type);
      await carry();
      // Past the 16 ms two frames are held apart by, so this one is read.
      await new Promise((resolve) => { setTimeout(resolve, 40); });
      const quiet = [player, gm, other].flatMap((s) => [expectNoEvent(s, 'token.moved'), expectNoEvent(s, 'error')]);
      emitRaw(player, 'token.move', OWN, x, y);
      await Promise.all(quiet);
      const settled = waitForEvent<Moved>(player, 'token.moved');
      player.emit('token.move.end', { tokenId: OWN, mapId, x: 2, y: 2 });
      expect(await settled).toMatchObject({ x: 2, y: 2 });
    });

  it.each(TYPES)('at a fraction on a %s map is passed on as it is sent', async (type) => {
    await layOut(type);
    await carry();
    await new Promise((resolve) => { setTimeout(resolve, 40); });
    const frames = [gm, other].map((s) => waitForEvent<Moved>(s, 'token.moved'));
    player.emit('token.move', { tokenId: OWN, mapId, x: 3.5, y: 4.25 });
    for (const frame of await Promise.all(frames)) expect(frame).toMatchObject({ x: 3.5, y: 4.25, dragging: true });
    expect(await positionOf(OWN)).toEqual({ x: 1, y: 1 });
    const settled = waitForEvent<Moved>(player, 'token.moved');
    player.emit('token.move.end', { tokenId: OWN, mapId, x: 2, y: 2 });
    await settled;
  });
});
