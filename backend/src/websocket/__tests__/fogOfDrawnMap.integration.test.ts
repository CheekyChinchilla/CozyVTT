/**
 * A fog operation names squares by number, row by row, on the map the GM's
 * page drew. It says which map that was, as a report of explored ground does,
 * and one of a map that has changed since is dropped: its numbers are other
 * squares now, which players would be shown.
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
let gm: Socket;

beforeAll(async () => {
  const run = randomUUID().slice(0, 8);
  gmId = (await prisma.user.create({ data: { email: `fog-drawn-${run}@test.cozyvtt.local`, passwordHash: 'not-used-by-socket-auth', displayName: 'Fog drawn GM' } })).id;
  campaignId = (await prisma.campaign.create({ data: { name: `Fog drawn ${run}`, ownerId: gmId, vibeSettings: {} } })).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
  server = await createWsTestServer();
  gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
});

beforeEach(async () => {
  // At most ten operations a second are taken of one user.
  await new Promise((resolve) => setTimeout(resolve, 400));
  mapId = (await prisma.map.create({
    data: { campaignId, name: 'Fogged', imageUrl: '', baseLayerUrl: '', gridSize: 50, tokens: [], annotations: [], fogEnabled: true, ...DRAWN },
  })).id;
});

afterAll(async () => {
  gm?.disconnect();
  await server?.close();
  await prisma.map.deleteMany({ where: { campaignId } });
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.user.deleteMany({ where: { id: gmId } });
  await prisma.$disconnect();
});

/** The map's fog with every square open. */
const OPEN = { cellPx: 50, fogCols: 10, fogRows: 10, revealed: Array.from({ length: 100 }, () => true) };

type Updated = { fogState: { revealed: boolean[] } };
const reveal = { op: 'reveal', cells: [12] };
const stored = async () => (await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).fogData;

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
])('drops one of a map with %s, without a word', async (_what, operation, odd) => {
  const quiet = Promise.all([expectNoEvent(gm, 'fog:updated', 500), expectNoEvent(gm, 'error', 500)]);
  gm.emit('fog:operation', { mapId, operation, ...DRAWN, ...odd });
  await quiet;
  expect(await stored()).toBeNull();
});

// It names no square, and left undone it would leave players seeing the map.
it('takes one that hides the whole map, whatever map it was drawn from', async () => {
  await prisma.map.update({ where: { id: mapId }, data: { fogData: { ...OPEN } } });
  const updated = waitForEvent<Updated>(gm, 'fog:updated');
  gm.emit('fog:operation', { mapId, operation: { op: 'hide_all' }, ...DRAWN, width: 12, imageCellSize: null });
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
