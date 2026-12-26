/**
 * Who may delete or move a campaign asset, when documents stored before
 * what documents show was kept are still unread (mayRemoveAsset).
 *
 * Other requests read such documents too, a few at a time, at any moment.
 * A verdict taken while a document showing the asset was unread must not
 * stand once that document has been read, by this request or another.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { takeUnreadDocuments } from '../../__tests__/helpers/lockWaits';
import * as assetUsage from '../assetUsage';
import { readSomeUnreadDocuments } from '../sharedDocumentPictures';
import { mayRemoveAsset } from '../assetRemoval';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-asset-removal-'));
const userIds: string[] = [];
const campaignIds: string[] = [];
let campaignId = '';
let gmId = '';
let formerGmId = '';

beforeAll(async () => {
  const stamp = Date.now();
  gmId = (await createTestUser({ email: `removal-dm-${stamp}@test.invalid` })).id;
  formerGmId = (await createTestUser({ email: `removal-former-${stamp}@test.invalid` })).id;
  userIds.push(gmId, formerGmId);
  campaignId = (await createTestCampaign(gmId, { name: `Removal ${stamp}` })).id;
  campaignIds.push(campaignId);
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: formerGmId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
});

afterEach(async () => {
  jest.restoreAllMocks();
  await prisma.asset.updateMany({ where: { campaignId, type: 'DOCUMENT', picturesReadAt: null }, data: { picturesReadAt: new Date() } });
});

afterAll(async () => {
  await prisma.asset.deleteMany({ where: { campaignId: { in: campaignIds } } });
  await cleanupCampaigns(campaignIds);
  await cleanupUsers(userIds);
  await prisma.$disconnect();
  fs.rmSync(DIR, { recursive: true, force: true });
});

/** A map picture the former GM uploaded into the campaign. */
async function picture() {
  const filename = `p-${Date.now()}-${Math.random().toString(36).slice(2)}.png`;
  return prisma.asset.create({
    data: {
      type: 'MAP', scope: 'CAMPAIGN', campaignId, uploadedById: formerGmId, filename, originalName: filename,
      mimeType: 'image/png', fileSize: 1, filePath: path.join(DIR, filename), name: 'p',
    },
    select: { id: true, scope: true, uploadedById: true, campaignId: true },
  });
}

/** A handout of the GM's in the campaign stored before what documents show was kept. */
async function storedBefore(content: string): Promise<{ id: string; filePath: string }> {
  const filename = `d-${Date.now()}-${Math.random().toString(36).slice(2)}.md`;
  const filePath = path.join(DIR, filename);
  fs.writeFileSync(filePath, content);
  return prisma.asset.create({
    data: {
      type: 'DOCUMENT', scope: 'CAMPAIGN', campaignId, uploadedById: gmId, filename, originalName: filename,
      mimeType: 'text/markdown', fileSize: Buffer.byteLength(content), filePath, name: filename,
    },
    select: { id: true, filePath: true },
  });
}

it('refuses when another request reads the handout between the look at the templates and the reading', async () => {
  const art = await picture();
  await storedBefore(`![Map](/api/assets/maps/${art.id})`);

  const real = assetUsage.usedByATemplate;
  jest.spyOn(assetUsage, 'usedByATemplate').mockImplementation(async (assetId) => {
    const verdict = await real(assetId);
    // Another request's read of the campaign's documents finishes now.
    await readSomeUnreadDocuments({ campaignIds: [campaignId] });
    return verdict;
  });

  expect(await mayRemoveAsset(art, formerGmId, false)).toEqual({ allowed: false, reason: 'used-by-others' });
});

it('refuses while another request is reading the handout', async () => {
  const art = await picture();
  const handout = await storedBefore(`![Map](/api/assets/maps/${art.id})`);
  // Another test file's server may read it too, and cannot say it did while its row is taken.
  const row = await takeUnreadDocuments(prisma, [handout.id]);

  // Another request picks the handout and holds it while its file opens.
  const realOpen = fs.promises.open.bind(fs.promises);
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let opened = () => {};
  const isOpen = new Promise<void>((resolve) => { opened = resolve; });
  let reads = 0;
  jest.spyOn(fs.promises, 'open').mockImplementation(async (target, ...rest) => {
    if (path.resolve(String(target)) === path.resolve(handout.filePath)) {
      reads += 1;
      opened();
      await held;
    }
    return realOpen(target, ...rest);
  });
  const other = readSomeUnreadDocuments({ campaignIds: [campaignId] });
  try {
    await isOpen;
    expect(await mayRemoveAsset(art, formerGmId, false)).toEqual({ allowed: false, reason: 'documents-unread' });
    // It is the other request's to read.
    expect(reads).toBe(1);
  } finally {
    await row.letGo();
    release();
    await other;
  }
  // Once it is read, the handout itself refuses.
  expect(await mayRemoveAsset(art, formerGmId, false)).toEqual({ allowed: false, reason: 'used-by-others' });
});
