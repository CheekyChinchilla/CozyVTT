/**
 * Deleting a campaign, and the files only it uses.
 *
 * A campaign's files move to the personal library of whoever uploaded each
 * when the campaign is deleted. The person deleting it may instead ask for
 * the files only the campaign uses to be deleted with it. A file is one of
 * those when:
 *
 * - they could delete it in the Asset Library now (mayRemoveAsset), so who
 *   may delete what does not change;
 * - everything that uses it goes with the campaign: its maps and the tokens
 *   on them, its creatures and token templates, and its own settings. A
 *   character outlives the campaign, a character template is everyone's,
 *   and another campaign's map is not this one's, so each keeps the file;
 * - no document shows it and no other campaign has it shared, which the
 *   uses above do not cover. Documents not read yet are read for the
 *   pictures they show first: every one of the campaign's members and the
 *   files' uploaders, and while any of those is still to be read no file is
 *   offered or deleted (as mayRemoveAsset holds an uploader to); others'
 *   as far as one request reads, as the Asset Library's delete does.
 *
 * What uses the files is read again by the deletion, so a file that came to
 * be used elsewhere after the list was shown moves to its uploader as the
 * others do. That is a long look, taken for all the files at once before the
 * deletion has any row; once it has them it looks only at what has changed
 * since (namedElsewhereSince). The rows go with the campaign in one
 * transaction and the files after it commits.
 */

import { Prisma, type Asset, type AssetType } from '@prisma/client';
import { prisma } from '../config/database';
import { namedElsewhereSince, thisMoment, usedOutsideCampaign } from './assetUsage';
import { mayRemoveAsset } from './assetRemoval';
import { changeThatWaits, gaveUp } from './changeThatWaits';
import { deleteFilesOf } from './filesOfDeletedRows';
import { isAdminNow } from './permissions';
import { isHeldAsAdmin } from './platformAdmins';
import { readSomeUnreadDocuments, readUnreadDocumentsBy, type NamedUnkept } from './sharedDocumentPictures';
import logger from '../utils/logger';

/** A file the person deleting a campaign may have deleted with it. */
export interface DeletableCampaignFile {
  id: string;
  name: string;
  type: AssetType;
}

export interface CampaignFilesOnDeletion {
  /** The files only the campaign uses that the caller may delete. */
  files: DeletableCampaignFile[];
  /** How many other files of the campaign would move to their uploaders. */
  kept: number;
}

/** Of the campaign's `files`, those that nothing uses which stays when it goes, by what documentsRead read just before (`unkept`) too. */
async function onlyItsOwn(campaignId: string, files: CampaignFile[], unkept: NamedUnkept): Promise<CampaignFile[]> {
  const usedElsewhere = await usedOutsideCampaign(campaignId, files.map((f) => f.id));
  return files.filter(({ id }) => !usedElsewhere.has(id) && ![...unkept.values()].some((named) => named.has(id)));
}

/**
 * Read the documents most likely to show one of the campaign's files, its
 * members' and the files' uploaders', for the pictures they show: null where
 * any of them is still to be read. Other documents are read as far as one
 * request does, and the answer is what those name that are not read after it.
 */
async function documentsRead(campaignId: string, files: CampaignFile[], viewerId: string): Promise<NamedUnkept | null> {
  const members = await prisma.campaignMembership.findMany({ where: { campaignId }, select: { userId: true } });
  const writers = [...members.map((m) => m.userId), ...files.flatMap((f) => (f.uploadedById ? [f.uploadedById] : []))];
  if ((await readUnreadDocumentsBy(writers)) === 'some-unread') return null;
  return readSomeUnreadDocuments({ ownerId: viewerId, campaignIds: [campaignId], othersToo: true });
}

type CampaignFile = Pick<Asset, 'id' | 'name' | 'type' | 'scope' | 'uploadedById' | 'campaignId'>;

/** The campaign's files the caller could delete in the Asset Library now. */
async function filesTheyMayRemove(files: CampaignFile[], viewer: { userId: string; isAdmin: boolean }): Promise<CampaignFile[]> {
  const allowed: CampaignFile[] = [];
  for (const file of files) {
    if ((await mayRemoveAsset(file, viewer.userId, viewer.isAdmin)).allowed) allowed.push(file);
  }
  return allowed;
}

function campaignFiles(campaignId: string): Promise<CampaignFile[]> {
  return prisma.asset.findMany({
    where: { campaignId, scope: 'CAMPAIGN' },
    select: { id: true, name: true, type: true, scope: true, uploadedById: true, campaignId: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
}

/** What deleting the campaign could take with it, for the caller. */
export async function campaignFilesOnDeletion(
  campaignId: string,
  viewer: { userId: string; isAdmin: boolean }
): Promise<CampaignFilesOnDeletion> {
  const files = await campaignFiles(campaignId);
  const deletable: DeletableCampaignFile[] = [];
  const unkept = await documentsRead(campaignId, files, viewer.userId);
  if (unkept === null) return { files: deletable, kept: files.length };
  for (const { id, name, type } of await onlyItsOwn(campaignId, await filesTheyMayRemove(files, viewer), unkept)) deletable.push({ id, name, type });
  return { files: deletable, kept: files.length - deletable.length };
}

/**
 * How long the deletion may take. `timeout`: to look at what uses the files,
 * and to go on asking for what someone else has; one that has not all it needs
 * by then deletes nothing, and says so before the bundled proxy stops waiting
 * after 60 seconds. `maxWait`: for a connection. `workMs`: once it has its
 * rows, for the deletion itself, which nobody else holds up: a large
 * campaign's cascade is a long write, and one that was cut off could never be
 * made. The proxy may answer 504 while that goes on.
 */
export const CAMPAIGN_DELETION = { maxWait: 5_000, timeout: 40_000, workMs: 120_000 };

/** Thrown where the caller may not delete the campaign by the time the deletion has its row, or there is none any more. Nothing has changed. */
export class NotDeleted extends Error {
  constructor(readonly why: 'gone' | 'not-theirs') {
    super('The campaign was not deleted');
  }
}

/** What decides which of the campaign's files the caller may delete, beside the files themselves (mayRemoveAsset). */
export async function standingOf(db: Prisma.TransactionClient, campaignId: string, viewer: { userId: string; isAdmin: boolean }) {
  const membership = await db.campaignMembership.findUnique({ where: { userId_campaignId: { userId: viewer.userId, campaignId } }, select: { role: true } });
  return { isAdmin: await isAdminNow(db, viewer.userId, viewer.isAdmin), role: membership?.role };
}

/**
 * Delete the campaign. Of the files named in `deleteFiles`, those only it
 * uses and the caller may delete are deleted with it; every other file of
 * the campaign moves to its uploader's personal library. An id that is not
 * one of the campaign's files is ignored. Answers how many files went.
 *
 * It takes every row it changes or deletes at once, for that change alone, and
 * waits for them holding nothing (changeThatWaits). It gives up at
 * CAMPAIGN_DELETION's limit with nothing deleted. Throws NotDeleted where the
 * caller is neither its owner nor an administrator by then. One who still is,
 * but has lost a role that let them delete its files, deletes none.
 * `stillSentBy` is asked then too, and throws where the caller may not send
 * the request any more (holdToSignIn in middleware/oneAfterAnother.ts). Both
 * are asked again once all of it is deleted: what goes with the campaign, its
 * messages and rolls among it, can be somebody's for a long while.
 */
export async function deleteCampaignAndFiles(
  campaignId: string,
  viewer: { userId: string; isAdmin: boolean },
  deleteFiles: readonly string[],
  stillSentBy?: (tx: Prisma.TransactionClient) => Promise<void>,
): Promise<{ deletedFiles: number }> {
  const asked = new Set(deleteFiles);
  const until = Date.now() + CAMPAIGN_DELETION.timeout;
  // Decided before the transaction: it reads every table that can name a file
  // and may read older documents for the pictures they show, which is no work
  // to hold a lock for.
  const mayGo: string[] = [];
  const moment = await thisMoment();
  const judged = await standingOf(prisma, campaignId, viewer);
  if (asked.size > 0) {
    const files = await campaignFiles(campaignId);
    const unkept = await documentsRead(campaignId, files, viewer.userId);
    if (unkept !== null) {
      const theirs = await filesTheyMayRemove(files.filter((f) => asked.has(f.id)), { userId: viewer.userId, isAdmin: judged.isAdmin });
      mayGo.push(...(await onlyItsOwn(campaignId, theirs, unkept)).map(({ id }) => id));
      if (Date.now() > until) throw gaveUp('What uses the campaign\'s files took too long to read');
    }
  }

  const gone = await changeThatWaits(viewer.userId, async (tx, waitForTheRest) => {
    // An asset written into the campaign holds a share lock on this row
    // until it commits, so none lands between the reads and the delete.
    const [campaign] = await tx.$queryRaw<{ ownerId: string }[]>`SELECT "ownerId" FROM "Campaign" WHERE id = ${campaignId} FOR UPDATE`;
    await stillSentBy?.(tx);
    if (!campaign) throw new NotDeleted('gone');
    // Their role in it stays what it is from here on.
    await tx.$queryRaw`SELECT id FROM "CampaignMembership" WHERE "campaignId" = ${campaignId} AND "userId" = ${viewer.userId} FOR UPDATE`;
    const now = await standingOf(tx, campaignId, viewer);
    if (campaign.ownerId !== viewer.userId && !now.isAdmin) throw new NotDeleted('not-theirs');
    // Everything of the campaign's that something else changes for long: its
    // files, and what an update of its game system rewrites.
    for (const table of ['Asset', 'Map', 'Character', 'CreatureTemplate', 'TokenTemplate']) {
      await tx.$queryRaw`SELECT id FROM ${Prisma.raw(`"${table}"`)} WHERE "campaignId" = ${campaignId} ORDER BY id FOR UPDATE`;
    }
    await waitForTheRest();
    const may = now.isAdmin === judged.isAdmin && now.role === judged.role ? mayGo : [];
    let doomed: Array<Pick<Asset, 'id' | 'filePath' | 'thumbnailPath'>> = [];
    if (may.length > 0) {
      const usedByNow = await namedElsewhereSince(moment, campaignId, may, tx);
      doomed = await tx.asset.findMany({
        where: { id: { in: may.filter((id) => !usedByNow.has(id)) }, campaignId, scope: 'CAMPAIGN' },
        orderBy: { id: 'asc' },
        select: { id: true, filePath: true, thumbnailPath: true },
      });
      await tx.asset.deleteMany({ where: { id: { in: doomed.map((f) => f.id) } } });
    }
    await tx.asset.updateMany({ where: { campaignId, scope: 'CAMPAIGN' }, data: { scope: 'USER', campaignId: null } });
    await tx.campaign.delete({ where: { id: campaignId } });
    const isOwner = campaign.ownerId === viewer.userId;
    // Last, so that the row of their account is held for a moment.
    if ((!isOwner || (now.isAdmin && doomed.length > 0)) && !(await isHeldAsAdmin(tx, viewer.userId))) {
      throw isOwner ? gaveUp('Its owner is no administrator any more, as whom its files were theirs to delete') : new NotDeleted('not-theirs');
    }
    await stillSentBy?.(tx);
    return doomed;
  }, { ...CAMPAIGN_DELETION, until });

  let deletedFiles = 0;
  for (const file of gone) {
    if (!(await deleteFilesOf(file))) {
      logger.warn('The files of a deleted campaign are not all deleted, as a restore began', { campaignId, left: gone.length - deletedFiles });
      break;
    }
    deletedFiles += 1;
  }
  return { deletedFiles };
}
