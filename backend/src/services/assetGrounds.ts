// ============================================
// What a change of a file is judged by, and whether it still is so
//
// A delete, a move or a save of a file waits for whoever holds its row: the
// deletion of its campaign holds it for as long as that takes, and gives the
// file back to its uploader. Who may change it is a longer question than can
// be asked with the row held: it may read older documents from disk
// (mayRemoveAsset). So what that question goes by is read before it is asked,
// and again once the row is held, and where the two differ the request is
// judged again (judgedAgain.ts).
//
// What others use the file for is read apart, and only once it is all that is
// left to ask (noteOthersUses): an uploader who is refused for a reason of
// their own is told nothing by how long that took of a use they are not sent.
// ============================================

import type { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import logger from '../utils/logger';
import { mapsWithTokensNaming } from '../utils/tokensInBrief';
import { documentsThatMayShow, findUses, usedByATemplate } from './assetUsage';
import { changeThatWaits, refuseWhereARestoreOvertook, type TimeToWait } from './changeThatWaits';
import { JudgedByWhatWas } from './judgedAgain';
import { isAdminNow } from './permissions';

/** Who asked to change a file, and what for. */
export interface AssetChange {
  assetId: string;
  userId: string;
  /** Whether they are judged as an administrator. */
  isAdmin: boolean;
  /** The campaign it is to go to, for a move into one. */
  into?: string;
  /** Whether it goes from where it is, which a use of it can stop (mayRemoveAsset). */
  removes: boolean;
  /** Throws where whoever asked may not send the request any more (holdToSignIn in middleware/oneAfterAnother.ts). */
  stillSentBy: (tx: Prisma.TransactionClient) => Promise<void>;
}

/** What a change was judged by. */
export interface AssetGrounds {
  readonly change: AssetChange;
  readonly read: string;
  /** What uses the file, where the change was judged by that too. */
  uses: string | null;
}

/** What uses the file, and whose each use is: what usedByOthersThan goes by. */
async function usesOf(db: Prisma.TransactionClient, assetId: string): Promise<string> {
  const asset = await db.asset.findUnique({ where: { id: assetId } });
  if (!asset) return 'gone';
  const uses = (await findUses(assetId, db)).map(({ kind, campaignId, ownerId }) => `${kind} ${campaignId} ${ownerId}`);
  const holders = new Set<string>();
  if (uses.some((use) => use.startsWith('token '))) {
    for await (const { naming } of mapsWithTokensNaming([assetId], db)) for (const { controlledBy } of naming) holders.add(`${controlledBy}`);
  }
  const documents = await documentsThatMayShow(asset, db);
  return JSON.stringify([uses.sort(), [...holders].sort(), documents.map((d) => d.id).sort()]);
}

async function readGrounds(db: Prisma.TransactionClient, { assetId, userId, isAdmin, into, removes }: AssetChange): Promise<string> {
  const asset = await db.asset.findUnique({ where: { id: assetId }, select: { scope: true, campaignId: true, uploadedById: true, tags: true } });
  if (!asset) return 'gone';
  const user = await db.user.findUnique({ where: { id: userId }, select: { globalAssetManager: true } });
  // Ends in no id: they have one membership of each campaign.
  // Every campaign of theirs where a use of the file can stop it: what uses it is told to them by the names in those they run (assetUsageFor).
  const roles = await db.campaignMembership.findMany({
    where: { userId, ...(removes ? {} : { campaignId: { in: [asset.campaignId, into].flatMap((id) => id ?? []) } }) }, select: { campaignId: true, role: true }, orderBy: { campaignId: 'asc' },
  });
  const admin = await isAdminNow(db, userId, isAdmin);
  return JSON.stringify([asset, admin, user, roles, removes ? await usedByATemplate(assetId, db) : null]);
}

/** What `change` is to be judged by. Read before anything else is, so nothing it is judged by can have changed unseen. */
export async function groundsFor(change: AssetChange): Promise<AssetGrounds> {
  return { change, read: await readGrounds(prisma, change), uses: null };
}

/** Judge the change by what others use the file for too. Awaited before that is asked (mayRemoveAsset). */
export async function noteOthersUses(judged: AssetGrounds): Promise<void> {
  judged.uses = await usesOf(prisma, judged.change.assetId);
}

/**
 * Ask that the change still is to be answered as it was judged, before it is
 * refused with what uses the file: finding that out goes through every map and
 * can take many seconds. Throws what `stillSentBy` does, or JudgedByWhatWas.
 */
export async function stillAsJudged({ change, read }: AssetGrounds): Promise<void> {
  await change.stillSentBy(prisma);
  if ((await readGrounds(prisma, change)) !== read) throw new JudgedByWhatWas();
}

/**
 * Make a change of the file with its row held, as it was judged. Throws
 * JudgedByWhatWas, having changed nothing, where what it was judged by is not
 * so any more.
 */
export function changeAsJudged<T>({ change, read, uses }: AssetGrounds, make: (tx: Prisma.TransactionClient) => Promise<T>, time?: TimeToWait): Promise<T> {
  return changeThatWaits(change.userId, async (tx) => {
    // The campaign it goes to first, which the write would wait for otherwise, and in the order the deletion of a campaign takes the two.
    if (change.into !== undefined) {
      const campaign = await tx.$queryRaw<unknown[]>`SELECT id FROM "Campaign" WHERE id = ${change.into} FOR KEY SHARE`;
      if (campaign.length === 0) throw new JudgedByWhatWas();
    }
    await tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${change.assetId} FOR UPDATE`;
    await change.stillSentBy(tx);
    if ((await readGrounds(tx, change)) !== read) throw new JudgedByWhatWas();
    if (uses !== null && (await usesOf(tx, change.assetId)) !== uses) throw new JudgedByWhatWas();
    return make(tx);
  }, time);
}

/**
 * changeAsJudged for one that ends with new contents in the file's place
 * (`place`), which its transaction does not undo. So a restore that has begun
 * by then stops it before that, and one that begins later stops nothing: where
 * that fails, the row still says what the file is.
 */
export function saveAsJudged<T>(judged: AssetGrounds, make: (tx: Prisma.TransactionClient) => Promise<T>, place: () => Promise<void>, time: TimeToWait): Promise<T> {
  return changeAsJudged(judged, async (tx) => {
    const made = await make(tx);
    refuseWhereARestoreOvertook();
    await place();
    return made;
  }, { ...time, notUndone: true });
}

/** Write the row of a file whose new contents are in place, though the change that put them there was not stored. Counted as one of whose change it was, and never refused. Never throws. */
export async function keepWhatIsThere({ assetId, userId }: Pick<AssetChange, 'assetId' | 'userId'>, write: (tx: Prisma.TransactionClient) => Promise<unknown>, time: TimeToWait): Promise<void> {
  await changeThatWaits(userId, write, { ...time, neverRefused: true }).catch((error: unknown) => {
    logger.error('A file was replaced and its row still says what was there before', { err: error, assetId });
  });
}
