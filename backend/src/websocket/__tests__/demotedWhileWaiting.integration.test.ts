/**
 * A change is judged by the role its sender has when it is made.
 *
 * An event waits for the other changes of its map before it writes. The role
 * was asked as it arrived and never again, so a GM who handed the seat over
 * while their edit stood in the line still made it, as the GM. Each such event
 * now ends as the same one from the member they have become.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import type { Socket } from 'socket.io-client';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { askedWhileHeld } from '../../__tests__/helpers/lockWaits';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { backgroundWork } from '../../utils/backgroundWork';
import { withMapsLocked, writersWaitingFor } from '../../utils/mapTokens';
import { toJson } from '../../utils/prisma-json';
import { applyRoleToLiveSockets } from '../utils';

jest.setTimeout(20000);

let server: WsTestServer;
let gmId: string;
let playerId: string;
let campaignId: string;
let mapId: string;
let sender: Socket;
let player: Socket;

const WALL = { id: randomUUID(), x1: 100, y1: 100, x2: 200, y2: 100, type: 'wall' };
const DOOR = { id: randomUUID(), x1: 200, y1: 100, x2: 250, y2: 100, type: 'door-closed' };
const LOCKED = { id: randomUUID(), x1: 300, y1: 100, x2: 350, y2: 100, type: 'door-locked' };
const LIGHT = { id: randomUUID(), x: 100, y: 100, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true };
const TOKEN = { id: randomUUID(), name: 'Rook', position: { x: 2, y: 2 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: null };
const DRAWING = { kind: 'line', color: '#3d8bd9', width: 4, points: [[100, 100], [200, 200]] };
const DRAWING_ID = randomUUID();

beforeAll(async () => {
  const stamp = Date.now();
  gmId = (await createTestUser({ email: `demoted-gm-${stamp}@test.cozyvtt.local`, displayName: 'GM' })).id;
  playerId = (await createTestUser({ email: `demoted-player-${stamp}@test.cozyvtt.local`, displayName: 'Player' })).id;
  campaignId = (await createTestCampaign(gmId, { name: `Demoted ${stamp}` })).id;
  await prisma.campaignMembership.createMany({
    data: [{ userId: gmId, campaignId, role: 'GM', characterIds: [] }, { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] }],
  });
  server = await createWsTestServer();
  sender = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
  player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
});

beforeEach(async () => {
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Demoted', imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: toJson([TOKEN]), annotations: [],
      fogEnabled: false, wallSegments: toJson([WALL, DOOR, LOCKED]), lights: toJson([LIGHT]),
      drawings: { create: { id: DRAWING_ID, authorId: gmId, ...DRAWING, kind: 'line', layer: 'MARKUP', audience: 'GM', sortKey: 1 } },
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId, status: 'ACTIVE', playersMayDraw: false } });
});

afterEach(async () => {
  for (const socket of [sender, player]) socket.offAny();
  await backgroundWork.finished();
  await become('GM');
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.delete({ where: { id: mapId } });
});

afterAll(async () => {
  for (const socket of [sender, player]) socket?.disconnect();
  await server?.close();
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

/** The sender's role, as the routes that change one leave it. */
async function become(role: 'GM' | 'PLAYER' | 'SPECTATOR'): Promise<void> {
  await prisma.campaignMembership.update({ where: { userId_campaignId: { userId: gmId, campaignId } }, data: { role } });
  await applyRoleToLiveSockets(gmId, campaignId, role);
}

type Event = [event: string, data: object, acknowledged: boolean];

/** What an event is answered: through its acknowledgement, or as `error` where it takes none. */
async function answerOf(socket: Socket, [event, data, acknowledged]: Event): Promise<unknown> {
  if (acknowledged) return socket.timeout(4000).emitWithAck(event, { mapId, ...data });
  const refused = waitForEvent<{ message: string }>(socket, 'error', 4000);
  socket.emit(event, { mapId, ...data });
  return refused;
}

/** Send `event` as the GM, and take the seat away while it waits for the map. */
async function answerWhenDemoted(event: Event, role: 'PLAYER' | 'SPECTATOR' = 'PLAYER'): Promise<unknown> {
  let letGo!: () => void;
  const free = new Promise<void>((resolve) => { letGo = resolve; });
  let holding!: Promise<void>;
  await new Promise<void>((resolve) => { holding = withMapsLocked([mapId], () => { resolve(); return free; }); });
  try {
    const answer = answerOf(sender, event);
    for (let tries = 0; writersWaitingFor(mapId) === 0; tries += 1) {
      if (tries > 300) throw new Error('the event never reached the line of its map');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await become(role);
    letGo();
    return await answer;
  } finally {
    letGo();
    await holding;
  }
}

const everything = async () => {
  const { updatedAt: _updatedAt, ...map } = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, include: { drawings: true } });
  return map;
};

const GM_EVENTS: Event[] = [
  ['wall:add', { segment: { ...WALL, id: randomUUID() } }, true],
  ['wall:remove', { segmentId: WALL.id }, false],
  ['wall:update', { segment: { ...WALL, x2: 400 } }, false],
  ['wall:update', { segment: { ...LOCKED, type: 'door-open' } }, false],
  ['walls:replace', { segments: [WALL] }, true],
  ['light:add', { light: { ...LIGHT, id: randomUUID() } }, true],
  ['light:remove', { lightId: LIGHT.id }, false],
  ['light:update', { light: { ...LIGHT, dimRadius: 6 } }, false],
  ['lights:replace', { lights: [] }, false],
  ['fog:operation', { operation: { op: 'reveal_all' } }, false],
  ['drawing:add', { drawing: DRAWING }, true],
  ['drawing:remove', { drawingId: DRAWING_ID }, true],
  ['drawing:clear', { layer: 'MARKUP' }, true],
  ['spirit_layer.token.toggle', { tokenId: TOKEN.id, visible: false }, false],
  ['token.move.end', { tokenId: TOKEN.id, x: 5, y: 5 }, false],
  ['initiative.set', { tokenId: TOKEN.id, value: 12 }, false],
  ['initiative.roll', { tokenId: TOKEN.id }, false],
];

it.each(GM_EVENTS)('%s %j ends as a player’s once its sender is no longer the GM', async (...event) => {
  const before = await everything();
  const answer = await answerWhenDemoted(event);
  expect(answer).toEqual(await answerOf(player, event));
  await backgroundWork.finished();
  expect(await everything()).toEqual(before);
});

/** `send` an event as the GM, and take the seat away while it waits for what `lock` holds. */
async function answerWhenDemotedAtLock(send: () => Promise<unknown>, lock: (tx: Prisma.TransactionClient) => Promise<unknown>): Promise<unknown> {
  return askedWhileHeld(prisma, { lock, ask: send, meanwhile: () => become('PLAYER') });
}

const VIBES = { enabled: true, periods: [{ name: 'dawn', hue: 30, filter: '' }] };
const theCampaign = (tx: Prisma.TransactionClient) => tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${campaignId} FOR UPDATE`;
const aReportBeingWritten = (tx: Prisma.TransactionClient) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}), hashtext(${playerId}))`;

it.each<[...Event, (tx: Prisma.TransactionClient) => Promise<unknown>]>([
  ['spirit_layer.toggle', { visible: true }, false, theCampaign],
  ['vibe.update', { period: 'dawn' }, false, theCampaign],
  ['atmosphere.effect.set', { effect: 'rain' }, false, theCampaign],
  ['atmosphere.audio.set', { assetId: null }, false, theCampaign],
  ['exploration:reset', {}, false, aReportBeingWritten],
])('%s %j, which waits elsewhere, ends as a player’s once its sender is no longer the GM', async (...[event, data, acknowledged, lock]) => {
  await prisma.campaign.update({ where: { id: campaignId }, data: { vibeSettings: toJson(VIBES), currentVibe: null, spiritLayerEnabled: false } });
  await prisma.mapExploration.create({ data: { mapId, userId: playerId, explored: toJson({ fogCols: 10, fogRows: 10, cellPx: 50, revealed: Array.from({ length: 100 }, () => true) }) } });
  const stored = async () => {
    const { updatedAt: _updatedAt, ...campaign } = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId }, include: { messages: true, maps: { include: { explorations: true } } } });
    return campaign;
  };
  const before = await stored();
  const answer = await answerWhenDemotedAtLock(() => answerOf(sender, [event, data, acknowledged]), lock);
  expect(answer).toEqual(await answerOf(player, [event, data, acknowledged]));
  await backgroundWork.finished();
  expect(await stored()).toEqual(before);
});

it('dice.clearHistory, which waits for the campaign, ends the same way', async () => {
  const clear = (socket: Socket): Promise<unknown> => socket.timeout(4000).emitWithAck('dice.clearHistory');
  const cleared = () => prisma.campaign.findUniqueOrThrow({ where: { id: campaignId }, select: { rollHistoryClearedAt: true } });
  const before = await cleared();
  expect(await answerWhenDemotedAtLock(() => clear(sender), theCampaign)).toEqual(await clear(player));
  expect(await cleared()).toEqual(before);
});

it('leaves a door its sender may open as a player to them, and shows them a locked one as a player is', async () => {
  const [opened, shown]: [unknown[], unknown[]] = [[], []];
  player.on('wall:updated', ({ segment }: { segment: { type: string } }) => { opened.push(segment.type); });
  sender.on('wall:updated', ({ segment }: { segment: { id: string; type: string } }) => { if (segment.id === LOCKED.id) shown.push(segment.type); });
  await answerWhenDemoted(['wall:update', { segment: { ...LOCKED, type: 'door-open' } }, false]);
  await become('GM');
  const told = waitForEvent(player, 'wall:updated', 4000);
  await Promise.race([told, answerWhenDemoted(['wall:update', { segment: { ...DOOR, x1: 0, type: 'door-open' } }, false]).catch(() => undefined)]);
  await told;
  expect(opened).toEqual(['door-open']);
  expect(shown).toEqual(['door-closed']);
  const { wallSegments } = await prisma.map.findUniqueOrThrow({ where: { id: mapId } });
  expect((wallSegments as Array<{ id: string }>).find(({ id }) => id === DOOR.id)).toEqual({ ...DOOR, type: 'door-open' });
});

it.each<Event>([
  ['wall:update', { segment: { ...DOOR, type: 'door-open' } }, false],
  ['drawing:remove', { drawingId: DRAWING_ID }, true],
  ['drawing:clear_mine', {}, true],
  ['token.move.end', { tokenId: TOKEN.id, x: 5, y: 5 }, false],
])('%s %j ends as a spectator’s once its sender is one', async (...event) => {
  const before = await everything();
  const answer = await answerWhenDemoted(event, 'SPECTATOR');
  expect(answer).toEqual(await answerOf(sender, event));
  await backgroundWork.finished();
  expect(await everything()).toEqual(before);
});

it('changes nothing for a GM who stays one', async () => {
  const added = { ...WALL, id: randomUUID() };
  expect(await answerOf(sender, ['wall:add', { segment: added }, true])).toEqual({ ok: true });
  expect((await everything()).wallSegments).toContainEqual(added);
});
