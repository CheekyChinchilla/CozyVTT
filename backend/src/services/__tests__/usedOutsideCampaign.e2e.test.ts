/**
 * What the database reads an address as is what the server reads it as.
 *
 * The deletion of a campaign asks the database which files anything outside it
 * uses, all in one statement, so an address is read by the statement there and
 * by extractAssetId everywhere else. A file whose address the two read apart
 * would be deleted from under whatever shows it.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { prisma, createTestCampaign, createTestUser, cleanupCampaigns, cleanupUsers } from '../../__tests__/helpers/db';
import { extractAssetId } from '../../utils/asset-urls';
import { usedOutsideCampaign } from '../assetUsage';

let userId: string;
let campaignId: string;

beforeAll(async () => {
  userId = (await createTestUser({ displayName: 'Uses' })).id;
  campaignId = (await createTestCampaign(userId, { name: 'Uses' })).id;
});

afterAll(async () => {
  await prisma.characterTemplate.deleteMany({ where: { createdById: userId } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([userId]);
  await prisma.$disconnect();
});

const ADDRESSES: Array<[string, (id: string) => string, boolean]> = [
  ['the id alone', (id) => id, true],
  ['an address', (id) => `/api/assets/maps/${id}`, true],
  ['a document\'s address', (id) => `/api/assets/documents/${id}`, true],
  ['an address with a version', (id) => `/api/assets/maps/${id}?v=3`, true],
  ['an address with a fragment', (id) => `/api/assets/audio/${id}#top`, true],
  ['an address with something after it', (id) => `/api/assets/avatars/${id}/download`, true],
  ['an address on a host', (id) => `https://table.example/api/assets/tokens/${id}`, true],
  ['an address after a line break', (id) => `\n/api/assets/tokens/${id}`, true],
  ['the first of two addresses', (id) => `/api/assets/maps/${id}/api/assets/maps/${randomUUID()}`, true],
  ['the second of two addresses', (id) => `/api/assets/maps/${randomUUID()}/api/assets/maps/${id}`, false],
  ['an address after one of no asset', (id) => `/api/assets/maps/none/api/assets/maps/${id}`, false],
  ['an address of another folder', (id) => `/api/assets/thumbnails/${id}`, false],
  ['an id in capitals', (id) => `/api/assets/maps/${id.toUpperCase()}`, false],
  ['a longer id', (id) => `/api/assets/maps/${id}0`, false],
  ['an id with a line break', (id) => `/api/assets/maps/${id}\n`, false],
  ['an id in a query', (id) => `/api/assets/maps/x?of=${id}`, false],
  ['the id between spaces', (id) => ` ${id} `, false],
];

it('reads every form of an address as the server does', async () => {
  const asked = ADDRESSES.map(([what, addressOf, names]) => {
    // A letter in every id, so that one written in capitals is another.
    const id = `a${randomUUID().slice(1)}`;
    return { what, id, address: addressOf(id), names };
  });
  await prisma.characterTemplate.createMany({
    data: asked.map(({ what, address }) => ({ name: what, gameSystem: null, createdById: userId, data: {}, tokenImageUrl: address })),
  });
  const used = await usedOutsideCampaign(campaignId, asked.map(({ id }) => id));
  const read = (by: (one: (typeof asked)[number]) => boolean) => asked.filter(by).map(({ what }) => what);
  expect(read(({ id }) => used.has(id))).toEqual(read(({ names }) => names));
  expect(read(({ id, address }) => extractAssetId(address) === id)).toEqual(read(({ names }) => names));
});

it('asks the database nothing where there is no file to ask about', async () => {
  const asks = jest.spyOn(prisma, '$queryRaw');
  expect(await usedOutsideCampaign(campaignId, [], prisma)).toEqual(new Set());
  expect(asks).not.toHaveBeenCalled();
});
