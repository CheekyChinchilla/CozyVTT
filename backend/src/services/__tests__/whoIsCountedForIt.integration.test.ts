/**
 * What the server does once a member has changed something is counted as that
 * member's where it waits. Counted as each map's or each file's own, one
 * member with a hundred maps had a hundred senders there, each with a single
 * change that nobody could have give way.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { prisma } from '../../config/database';
import { cleanupCampaigns, cleanupUsers, createTestCampaign, createTestUser } from '../../__tests__/helpers/db';
import { takeRows } from '../../__tests__/helpers/lockWaits';
import { keepWhatIsThere } from '../assetGrounds';
import { changesWaiting, changeThatWaits, RowHeld, WAITING_AT_ONCE } from '../changeThatWaits';
import { NOT_MADE, notMade } from '../../utils/refused';
import { repaintTokensSoon } from '../characterPictures';

let gm: string;
let campaignId: string;
const characters = [1, 2, 3].map(() => randomUUID());

beforeAll(async () => {
  gm = (await createTestUser({ email: `${randomUUID()}@test.dev` })).id;
  campaignId = (await createTestCampaign(gm)).id;
  await prisma.campaignMembership.create({ data: { userId: gm, campaignId, role: 'GM' } });
  for (const characterId of characters) {
    const token = { id: randomUUID(), name: 'Smith', characterId, imageUrl: '/old.png', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token', visible: true };
    await prisma.map.create({ data: { name: 'Map', campaignId, width: 10, height: 10, gridSize: 50, imageUrl: '', baseLayerUrl: '', annotations: [], tokens: [token] } });
  }
});
afterAll(async () => {
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gm]);
  await prisma.$disconnect();
});
afterEach(() => { jest.restoreAllMocks(); });

/** Once so many changes wait. */
const until = async (so: () => boolean | Promise<boolean>) => {
  for (let tries = 0; !(await so()) && tries < 200; tries += 1) await new Promise((resolve) => { setTimeout(resolve, 15); });
  expect(await so()).toBe(true);
};
/** A change of `sender`'s that meets a row someone has, once: whether it was made. */
const change = (sender: string) => {
  let met = false;
  return changeThatWaits(sender, async () => {
    if (met) return 'made';
    met = true;
    throw new RowHeld();
  }).catch(notMade);
};

it('counts a character\'s new picture as whose it is on each map, which keep nobody out', async () => {
  jest.replaceProperty(WAITING_AT_ONCE, 'all', 3);
  const maps = takeRows(prisma, (tx) => tx.$queryRaw`SELECT id FROM "Map" WHERE "campaignId" = ${campaignId} FOR UPDATE`);
  try {
    await maps.taken();
    for (const characterId of characters) repaintTokensSoon({ characterId, picture: '/new.png', userId: gm, isOwner: false });
    await until(() => changesWaiting() === 3);
    expect(await change('someone else')).toBe('made');
  } finally {
    await maps.letGo();
  }
  // The one that gave way is made at its next try.
  await until(async () => (await prisma.map.findMany({ where: { campaignId } })).every(({ tokens }) => JSON.stringify(tokens).includes('/new.png')));
  expect(changesWaiting()).toBe(0);
});

it('counts the row of a file that was replaced as whose change of it was not stored', async () => {
  jest.replaceProperty(WAITING_AT_ONCE, 'each', 2);
  let isHeld = true;
  const kept: string[] = [];
  const keeping = ['one', 'two'].map((assetId) => keepWhatIsThere({ userId: gm, assetId }, async () => {
    if (isHeld) throw new RowHeld();
    kept.push(assetId);
  }, {}));
  await until(() => changesWaiting() === 2);
  expect([await change(gm), await change('someone else')]).toEqual([NOT_MADE.yours, 'made']);
  isHeld = false;
  await Promise.all(keeping);
  expect(kept.sort()).toEqual(['one', 'two']);
});
