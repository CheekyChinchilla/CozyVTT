/**
 * What the table does with the tokens of a map stored with more than they may
 * hold together (utils/tokensHeld.ts).
 *
 * The limit refuses what makes such a map larger, and the live events are not
 * asked it: a drop, a turn in the initiative order and a token hidden or shown
 * each put a number, true or false where another was. So the game goes on, and
 * the map comes to exactly what it did.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import type { Socket as ClientSocket } from 'socket.io-client';
import { prisma } from '../../config/database';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { bytesOnceStored } from '../../utils/bytesHeld';
import { readTokens, toJson } from '../../utils/prisma-json';
import { MAX_TOKENS_BYTES } from '../../utils/tokensHeld';
import { clearState } from '../initiativeState';

jest.setTimeout(30000);

const runId = randomUUID().slice(0, 8);
const TOKEN = 'reed-0';
const token = (i: number) => ({
  id: `reed-${i}`, name: `Reed ${i}`, imageUrl: '', position: { x: i % 20, y: 1 }, size: { width: 1, height: 1 }, layer: 'token', visible: true,
  controlledBy: null, rotation: 0, conditions: [], metadata: {}, initiative: null, notes: 'w'.repeat(5000),
});

let server: WsTestServer;
let gmId: string;
let campaignId: string;
let mapId: string;
let gm: ClientSocket;

const stored = async () => (await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } })).tokens;
/** The token as it is stored once it is as `is` says, and what the map's tokens come to then. */
async function once(is: (held: ReturnType<typeof readTokens>[number]) => boolean): Promise<number> {
  for (let tries = 0; tries < 100; tries += 1) {
    const tokens = await stored();
    const held = readTokens(tokens).find(({ id }) => id === TOKEN);
    if (held && is(held)) return bytesOnceStored(tokens);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('the token was never stored so');
}

beforeAll(async () => {
  gmId = (await prisma.user.create({ data: { email: `heavy-${runId}@test.cozyvtt.local`, passwordHash: 'x', displayName: 'Heavy GM' } })).id;
  campaignId = (await prisma.campaign.create({ data: { name: `Heavy ${runId}`, ownerId: gmId, vibeSettings: {}, status: 'ACTIVE' } })).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Reedbed', imageUrl: '/api/assets/maps/none', baseLayerUrl: '/api/assets/maps/none', width: 20, height: 20,
      tokens: toJson(Array.from({ length: 430 }, (_, i) => token(i))), fogEnabled: false, annotations: [],
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  server = await createWsTestServer();
  gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
});

afterAll(async () => {
  gm?.disconnect();
  await server?.close();
  clearState(campaignId);
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId } });
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.user.deleteMany({ where: { id: gmId } });
  await prisma.$disconnect();
});

it('goes on at the table, and comes to what it did', async () => {
  const before = bytesOnceStored(await stored());
  expect(before).toBeGreaterThan(MAX_TOKENS_BYTES);

  gm.emit('token.move.end', { tokenId: TOKEN, mapId, x: 9, y: 6 });
  expect(await once(({ position }) => position.x === 9 && position.y === 6)).toBe(before);

  gm.emit('spirit_layer.token.toggle', { mapId, tokenId: TOKEN, visible: false });
  expect(await once(({ visible }) => !visible)).toBe(before);

  const added = waitForEvent(gm, 'initiative.state');
  gm.emit('initiative.add', { tokenId: TOKEN, mapId });
  await added;
  gm.emit('initiative.set', { tokenId: TOKEN, mapId, value: 14.5 });
  expect(await once(({ initiative }) => initiative === 14.5)).toBe(before);
  gm.emit('initiative.remove', { tokenId: TOKEN });
  expect(await once(({ initiative }) => initiative === null)).toBe(before);
});
