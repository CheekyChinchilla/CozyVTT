/**
 * A character's new picture is put on its tokens after the save is answered,
 * and waits for each map that is in use. A member who saves another meanwhile
 * has one waiting, the last, however many they save.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { prisma } from '../../config/database';
import { cleanupCampaigns, cleanupUsers, createTestCampaign, createTestUser } from '../../__tests__/helpers/db';
import { takeRows } from '../../__tests__/helpers/lockWaits';
import { backgroundWork } from '../../utils/backgroundWork';
import * as mapTokens from '../../utils/mapTokens';
import { changesWaiting } from '../changeThatWaits';
import { repaintTokensSoon } from '../characterPictures';

const characterId = randomUUID();
const ids = { gm: '', player: '', campaign: '', map: '' };

beforeAll(async () => {
  for (const who of ['gm', 'player'] as const) ids[who] = (await createTestUser({ email: `${randomUUID()}@test.dev` })).id;
  ids.campaign = (await createTestCampaign(ids.gm)).id;
  await prisma.campaignMembership.createMany({ data: [{ userId: ids.gm, campaignId: ids.campaign, role: 'GM' }, { userId: ids.player, campaignId: ids.campaign, role: 'PLAYER' }] });
  const token = { id: randomUUID(), name: 'Smith', characterId, imageUrl: '/old.png', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token', visible: true };
  ids.map = (await prisma.map.create({ data: { name: 'Map', campaignId: ids.campaign, width: 10, height: 10, gridSize: 50, imageUrl: '', baseLayerUrl: '', annotations: [], tokens: [token] } })).id;
});
afterAll(async () => {
  await cleanupCampaigns([ids.campaign]);
  await cleanupUsers([ids.gm, ids.player]);
  await prisma.$disconnect();
});
afterEach(() => { jest.restoreAllMocks(); });

const save = (who: 'gm' | 'player', picture: string) => repaintTokensSoon({ characterId, picture, userId: ids[who], isOwner: who === 'player' });
const picture = async () => ((await prisma.map.findUniqueOrThrow({ where: { id: ids.map } })).tokens as { imageUrl: string }[])[0].imageUrl;
/** What is saved while the first picture waits for the map. */
const whileInUse = async (first: () => void, meanwhile: () => void) => {
  const hold = takeRows(prisma, (tx) => tx.$queryRaw`SELECT id FROM "Map" WHERE id = ${ids.map} FOR UPDATE`);
  try {
    await hold.taken();
    first();
    for (let tries = 0; changesWaiting() === 0 && tries < 200; tries += 1) await new Promise((resolve) => { setTimeout(resolve, 10); });
    expect(changesWaiting()).toBe(1);
    meanwhile();
  } finally {
    await hold.letGo();
  }
  await backgroundWork.finished();
};

it('puts on the last of those a member saved while the map was in use, and none between', async () => {
  const written = jest.spyOn(mapTokens, 'withMapsLocked');
  await whileInUse(() => save('player', '/0.png'), () => { for (let n = 1; n <= 30; n += 1) save('player', `/${n}.png`); });
  expect(await picture()).toBe('/30.png');
  expect(written).toHaveBeenCalledTimes(2);
});

it('leaves the one that was saved last, whoever saved it', async () => {
  const written = jest.spyOn(mapTokens, 'withMapsLocked');
  await whileInUse(() => save('player', '/a.png'), () => { save('player', '/b.png'); save('gm', '/c.png'); save('player', '/d.png'); });
  expect(await picture()).toBe('/d.png');
  expect(written).toHaveBeenCalledTimes(3);
});

it('goes on to the next where the maps for one are never read', async () => {
  jest.replaceProperty(mapTokens.MAP_TURN_LIMITS, 'tellMs', 100);
  jest.spyOn(prisma, '$queryRaw').mockImplementationOnce((() => new Promise(() => undefined)) as never);
  save('player', '/lost.png');
  save('player', '/kept.png');
  await Promise.race([backgroundWork.finished(), new Promise((resolve) => { setTimeout(resolve, 1_500); })]);
  expect(await picture()).toBe('/kept.png');
});
