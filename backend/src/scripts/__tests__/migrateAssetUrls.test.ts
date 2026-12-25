/**
 * The migrate-asset-urls script's token step against a real database.
 *
 * It rewrites each map's whole token list, and may be run while people play,
 * so it reads and writes the list with the map's lock held, as every change
 * of a token does. Read before the lock, the list it wrote back would put a
 * token moved meanwhile where it was.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { prisma, createTestUser, createTestCampaign, cleanupCampaigns, cleanupUsers } from '../../__tests__/helpers/db';
import { withMapsLocked, writersWaitingFor } from '../../utils/mapTokens';
import { toJson } from '../../utils/prisma-json';
import { migrateTokenAssetUrls } from '../migrate-asset-urls';

const PICTURE = '3f0c1c9e-5a0b-4f6e-9d5e-2b1c7a4d8e90';
const token = (x: number, imageUrl: unknown) => ({
  id: 'hero', name: 'Hero', imageUrl, position: { x, y: 1 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: null,
  rotation: 0, conditions: [], metadata: {},
});
const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

let userId: string;
let campaignId: string;
let mapId: string;
const tokensNow = async () => (await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } })).tokens;

beforeAll(async () => {
  userId = (await createTestUser({ displayName: 'Picture paths' })).id;
  campaignId = (await createTestCampaign(userId, { name: 'Picture paths' })).id;
  mapId = (await prisma.map.create({
    data: { campaignId, name: 'Hall', imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, annotations: [], tokens: [] },
  })).id;
});
beforeEach(() => { jest.spyOn(console, 'log').mockImplementation(() => undefined); });
afterEach(() => { jest.restoreAllMocks(); });
afterAll(async () => {
  await prisma.map.deleteMany({ where: { campaignId } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([userId]);
  await prisma.$disconnect();
});

it('gives a token picture its full path, and keeps the rest of the list', async () => {
  const others = [null, token(4, 7), token(5, `/api/assets/tokens/${PICTURE}`)];
  await prisma.map.update({ where: { id: mapId }, data: { tokens: toJson([token(1, PICTURE), ...others]) } });
  expect(await migrateTokenAssetUrls({ id: mapId })).toBe(1);
  expect(await tokensNow()).toEqual([token(1, `/api/assets/tokens/${PICTURE}`), ...others]);
});

it('waits for a move under way on the map, and keeps it', async () => {
  await prisma.map.update({ where: { id: mapId }, data: { tokens: toJson([token(1, PICTURE)]) } });
  let holding!: () => void;
  const held = new Promise<void>((resolve) => { holding = resolve; });
  let waited = false;
  const move = withMapsLocked([mapId], async (tx) => {
    holding();
    for (let tries = 0; tries < 40 && !waited; tries++) {
      await pause(50);
      waited = writersWaitingFor(mapId) > 0;
    }
    await tx.map.update({ where: { id: mapId }, data: { tokens: toJson([token(6, PICTURE)]) } });
  });
  await held;
  const changed = await migrateTokenAssetUrls({ id: mapId });
  await move;
  expect({ waited, changed }).toEqual({ waited: true, changed: 1 });
  expect(await tokensNow()).toEqual([token(6, `/api/assets/tokens/${PICTURE}`)]);
});
