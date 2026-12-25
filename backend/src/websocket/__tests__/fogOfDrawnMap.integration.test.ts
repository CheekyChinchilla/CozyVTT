/**
 * A fog operation names squares by number, row by row, on the map the GM's
 * page drew. It says which map that was, as a report of explored ground does,
 * and one of a map that has changed since is not applied: its numbers are
 * other squares now, which players would be shown. The page that sent it had
 * not heard of the change and has already drawn it, so that page alone is
 * sent the fog and the map as they are.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import type { Socket } from 'socket.io-client';
import { prisma } from '../../config/database';
import { createWsTestServer, expectNoEvent, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';

jest.setTimeout(20000);

const DRAWN = { width: 10, height: 10, imageCellSize: 70.4, imageOffsetX: 26, imageOffsetY: 0 };

let server: WsTestServer;
let gmId: string;
let campaignId: string;
let mapId: string;
let playerId: string;
let gm: Socket;
let otherGm: Socket;
let player: Socket;

beforeAll(async () => {
  const run = randomUUID().slice(0, 8);
  gmId = (await prisma.user.create({ data: { email: `fog-drawn-${run}@test.cozyvtt.local`, passwordHash: 'not-used-by-socket-auth', displayName: 'Fog drawn GM' } })).id;
  campaignId = (await prisma.campaign.create({ data: { name: `Fog drawn ${run}`, ownerId: gmId, vibeSettings: {} } })).id;
  playerId = (await prisma.user.create({ data: { email: `fog-drawn-player-${run}@test.cozyvtt.local`, passwordHash: 'not-used-by-socket-auth', displayName: 'Fog drawn player' } })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  server = await createWsTestServer();
  gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
  otherGm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
  player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
});

beforeEach(async () => {
  // At most ten operations a second are taken of one user.
  await new Promise((resolve) => setTimeout(resolve, 400));
  mapId = (await prisma.map.create({
    data: { campaignId, name: 'Fogged', imageUrl: '', baseLayerUrl: '', gridSize: 50, tokens: [], annotations: [], fogEnabled: true, ...DRAWN },
  })).id;
  await tableIsOn(mapId);
});

const tableIsOn = (id: string | null) => prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: id } });

afterAll(async () => {
  for (const socket of [gm, otherGm, player]) socket?.disconnect();
  await server?.close();
  await tableIsOn(null);
  await prisma.map.deleteMany({ where: { campaignId } });
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.user.deleteMany({ where: { id: { in: [gmId, playerId] } } });
  await prisma.$disconnect();
});

/** The map's fog with every square open. */
const OPEN = { cellPx: 50, fogCols: 10, fogRows: 10, revealed: Array.from({ length: 100 }, () => true) };

type Changed = { mapId: string; mapData: Record<string, unknown> };
type Updated = { fogState: { revealed: boolean[] } };
const reveal = { op: 'reveal', cells: [12] };
const stored = async () => (await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).fogData;

/** Starts noting the fog and the maps a page is sent; answers their events in order. */
function orderOn(socket: Socket): () => string[] {
  const names: string[] = [];
  const note = (name: string) => { if (['fog:updated', 'fog:cells', 'map.changed', 'map:settings:updated'].includes(name)) names.push(name); };
  socket.onAny(note);
  return () => { socket.offAny(note); return names; };
}

// A page or script from before the operation said which map it was of says none of it.
it.each<[string, Record<string, unknown>]>([
  ['says which map it was drawn from', DRAWN],
  ['says part of it', { width: 10 }],
  ['says nothing of it', {}],
])('takes one that %s', async (_what, drawn) => {
  const updated = waitForEvent<Updated>(gm, 'fog:updated');
  gm.emit('fog:operation', { mapId, operation: reveal, ...drawn });
  expect((await updated).fogState.revealed.flatMap((open, cell) => (open ? [cell] : []))).toEqual([12]);
});

it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
  ['another width', reveal, { width: 12 }],
  ['another height', reveal, { height: 9 }],
  ['a stretched picture', reveal, { imageCellSize: null, imageOffsetX: 0 }],
  ['a picture a little to the side', reveal, { imageOffsetX: 27 }],
  ['a picture a little lower', reveal, { imageOffsetY: 1 }],
  ['another width, for the whole map', { op: 'reveal_all' }, { width: 12 }],
])('does not apply one of a map with %s, and sends the page that sent it the fog and the map as they are', async (_what, operation, odd) => {
  const answered = Promise.all([waitForEvent<Updated>(gm, 'fog:updated'), waitForEvent<Changed>(gm, 'map.changed')]);
  const quiet = Promise.all([
    expectNoEvent(gm, 'error', 500),
    ...[otherGm, player].flatMap((socket) => ['fog:updated', 'fog:cells', 'map.changed', 'map:settings:updated'].map((event) => expectNoEvent(socket, event, 500))),
  ]);
  const inOrder = orderOn(gm);
  gm.emit('fog:operation', { mapId, operation, ...DRAWN, ...odd });
  const [fog, map] = await answered;
  expect(fog.fogState.revealed).toEqual(Array.from({ length: 100 }, () => false));
  expect(map).toMatchObject({ mapId, mapData: { id: mapId, ...DRAWN, fogData: null } });
  await quiet;
  // By the new map, the page would draw the squares it still held in other places.
  expect(inOrder()).toEqual(['fog:updated', 'map.changed']);
  expect(await stored()).toBeNull();
});

// map.changed puts a page onto the map it carries, so it never carries one the table is not on.
it('sends the page what a map being prepared is drawn from, and leaves it on that map', async () => {
  await tableIsOn(null);
  await prisma.map.update({ where: { id: mapId }, data: { fogData: { ...OPEN } } });
  const answered = Promise.all([waitForEvent<Updated>(gm, 'fog:updated'), waitForEvent(gm, 'map:settings:updated')]);
  const quiet = Promise.all([expectNoEvent(gm, 'map.changed', 500), expectNoEvent(otherGm, 'map:settings:updated', 500), expectNoEvent(player, 'map:settings:updated', 500)]);
  gm.emit('fog:operation', { mapId, operation: { op: 'hide', cells: [12] }, ...DRAWN, width: 12 });
  const [fog, settings] = await answered;
  expect(fog.fogState.revealed).toEqual(OPEN.revealed);
  expect(settings).toMatchObject({ mapId, name: 'Fogged', ...DRAWN, fogEnabled: true });
  await quiet;
});

// It names no square, and left undone it would leave players seeing the map.
it('takes one that hides the whole map, whatever map it was drawn from, and sends its page the map as it is', async () => {
  await prisma.map.update({ where: { id: mapId }, data: { fogData: { ...OPEN } } });
  const updated = waitForEvent<Updated>(gm, 'fog:updated');
  const map = waitForEvent<Changed>(gm, 'map.changed');
  // The others are told of the fog, and hold the map as it is already.
  const covered = Promise.all([waitForEvent(otherGm, 'fog:updated'), waitForEvent<{ revealedCells: number[] }>(player, 'fog:cells')]);
  const noMap = Promise.all([otherGm, player].flatMap((socket) => ['map.changed', 'map:settings:updated'].map((event) => expectNoEvent(socket, event, 500))));
  gm.emit('fog:operation', { mapId, operation: { op: 'hide_all' }, ...DRAWN, width: 12, imageCellSize: null });
  expect((await covered)[1].revealedCells).toEqual([]);
  await noMap;
  expect((await map).mapData).toMatchObject(DRAWN);
  expect((await updated).fogState.revealed.some(Boolean)).toBe(false);
  expect(await stored()).toMatchObject({ revealed: Array.from({ length: 100 }, () => false) });
});

it.each<[string, Record<string, unknown>]>([
  ['text', { width: '10' }],
  ['an offset below 0', { imageOffsetX: -1 }],
  ['an object', { imageCellSize: { valueOf: 'x' } }],
])('refuses one that says something no map is: %s', async (_what, odd) => {
  const refused = waitForEvent(gm, 'error');
  gm.emit('fog:operation', { mapId, operation: reveal, ...DRAWN, ...odd });
  await refused;
  expect(await stored()).toBeNull();
});
