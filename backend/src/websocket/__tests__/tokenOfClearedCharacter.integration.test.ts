/**
 * The tokens of a character that is in no campaign any more.
 *
 * Taking a member out clears the campaign on their characters and leaves the
 * characters' tokens on the maps, still naming them
 * (services/campaignMembers.ts). The migration
 * `clear_campaign_of_former_members_characters` leaves the characters of
 * members taken out before then the same. Such a token is the table's: it loads,
 * moves and rolls as any other does, the sheet it names is not read for it, and
 * no other token can be given that character.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import type { Socket } from 'socket.io-client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestCampaign, createTestUser, cleanupCampaigns, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createWsTestServer, waitForEvent, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { toJson } from '../../utils/prisma-json';
import { clearState } from '../initiativeState';

jest.setTimeout(30_000);

const app = createTestApp();
type Agent = ReturnType<typeof request.agent>;
type Stored = { id: string; characterId: string | null; position: { x: number; y: number }; initiative?: number | null };
interface Rolled { expression: string; result: number }
interface State { combatants: { tokenId: string; initiative: number | null }[] }

let server: WsTestServer;
const agents: Record<'gm' | 'player' | 'former', Agent> = { gm: request.agent(app), player: request.agent(app), former: request.agent(app) };
const ids: Record<'gm' | 'player' | 'former', string> = { gm: '', player: '', former: '' };
let campaignId: string;
let characterId: string;
let pictureId: string;
const PORTRAIT = randomUUID();
const maps: Record<'shown' | 'prepared', { mapId: string; tokenId: string }> = { shown: { mapId: '', tokenId: randomUUID() }, prepared: { mapId: '', tokenId: randomUUID() } };
const sockets: Socket[] = [];

beforeAll(async () => {
  server = await createWsTestServer();
  for (const who of ['gm', 'player', 'former'] as const) {
    const user = await createTestUser({ displayName: who });
    ids[who] = user.id;
    expect((await agents[who].post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  }
  campaignId = (await createTestCampaign(ids.gm, { name: 'Tokens left' })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { status: 'ACTIVE', gameSystem: 'FIFTH_EDITION' } });
  await prisma.campaignMembership.createMany({
    data: [{ campaignId, userId: ids.gm, role: 'GM', characterIds: [] }, { campaignId, userId: ids.player, role: 'PLAYER', characterIds: [] }],
  });
  // The player's own picture, which the former member's character was given.
  pictureId = (await prisma.asset.create({
    data: { type: 'TOKEN', scope: 'USER', uploadedById: ids.player, filename: 'p.png', originalName: 'p.png', mimeType: 'image/png', fileSize: 1, filePath: `uploads/${PORTRAIT}.png`, name: 'Portrait', tags: [] },
  })).id;
  characterId = (await prisma.character.create({
    data: { userId: ids.former, name: 'Maren', gameSystem: 'FIFTH_EDITION', data: { stats: { dexterity: { score: 18, modifier: 4 } } }, tokenImageUrl: `/api/assets/tokens/${pictureId}` },
  })).id;
  for (const [name, map] of Object.entries(maps)) {
    const token = {
      id: map.tokenId, characterId, name: 'Maren', imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token', visible: true,
      controlledBy: ids.former, rotation: 0, conditions: [], metadata: {},
    };
    map.mapId = (await prisma.map.create({
      data: { campaignId, name, imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: toJson([token]), annotations: [], fogEnabled: false },
    })).id;
  }
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: maps.shown.mapId } });
});

afterEach(() => { for (const socket of sockets.splice(0)) socket.disconnect(); clearState(campaignId); });

afterAll(async () => {
  await server.close();
  await prisma.asset.deleteMany({ where: { id: pictureId } });
  await prisma.character.deleteMany({ where: { id: characterId } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers(Object.values(ids));
  await prisma.$disconnect();
});

const joined = async (who: 'gm' | 'player') => {
  const socket = await server.connectAndAuth(await server.loginAs(ids[who]), campaignId);
  sockets.push(socket);
  return socket;
};
const tokenOn = async ({ mapId, tokenId }: { mapId: string; tokenId: string }, who: Agent): Promise<Stored | undefined> => {
  const { status, body } = await who.get(`/api/campaigns/${campaignId}/maps/${mapId}`);
  expect(status).toBe(200);
  return (body as { map: { tokens: Stored[] } }).map.tokens.find(({ id }) => id === tokenId);
};

it('are sent with the map they are on, the character they name included', async () => {
  expect(await tokenOn(maps.shown, agents.gm)).toMatchObject({ characterId, position: { x: 1, y: 1 } });
  expect(await tokenOn(maps.prepared, agents.gm)).toMatchObject({ characterId });
  expect(await tokenOn(maps.shown, agents.player)).toMatchObject({ id: maps.shown.tokenId, position: { x: 1, y: 1 } });
});

it('are moved by the GM, at the table and on a map being prepared', async () => {
  const [gm, player] = [await joined('gm'), await joined('player')];
  const errors: unknown[] = [];
  gm.on('error', (error: unknown) => errors.push(error));
  const { mapId, tokenId } = maps.shown;
  const moved = waitForEvent<{ tokenId: string }>(player, 'token.moved');
  gm.emit('token.move.end', { tokenId, mapId, x: 4, y: 3 });
  expect((await moved).tokenId).toBe(tokenId);
  expect((await agents.gm.put(`/api/campaigns/${campaignId}/maps/${maps.prepared.mapId}/tokens/${maps.prepared.tokenId}`).send({ position: { x: 6, y: 2 } })).status).toBe(200);
  expect((await tokenOn(maps.shown, agents.gm))?.position).toEqual({ x: 4, y: 3 });
  expect((await tokenOn(maps.prepared, agents.gm))?.position).toEqual({ x: 6, y: 2 });
  expect(errors).toEqual([]);
});

it('roll a plain d20 for initiative: the sheet is not read', async () => {
  const gm = await joined('gm');
  const errors: unknown[] = [];
  gm.on('error', (error: unknown) => errors.push(error));
  const { mapId, tokenId } = maps.shown;
  const added = waitForEvent<State>(gm, 'initiative.state');
  gm.emit('initiative.add', { tokenId, mapId });
  await added;
  const [rolled, placed] = [waitForEvent<Rolled>(gm, 'dice.rolled'), waitForEvent<State>(gm, 'initiative.state')];
  gm.emit('initiative.roll', { tokenId, mapId });
  const { expression, result } = await rolled;
  expect(expression).toBe('1d20');
  expect((await placed).combatants).toEqual([expect.objectContaining({ tokenId, initiative: result })]);
  expect(errors).toEqual([]);
});

it('give the character to no other token', async () => {
  const { status, body } = await agents.gm.post(`/api/campaigns/${campaignId}/maps/${maps.shown.mapId}/tokens`)
    .send({ name: 'Second', characterId, position: { x: 2, y: 2 }, size: { width: 1, height: 1 }, layer: 'token' });
  expect({ status, body: body as unknown }).toEqual({ status: 400, body: { error: 'Validation Error', message: 'The character this token stands for is not in this campaign' } });
});

it('do not make a picture of the character’s one the table may see', async () => {
  expect((await agents.gm.get(`/api/assets/${pictureId}`)).status).toBe(404);
  expect([403, 404]).toContain((await agents.gm.get(`/api/assets/tokens/${pictureId}`)).status);
});
