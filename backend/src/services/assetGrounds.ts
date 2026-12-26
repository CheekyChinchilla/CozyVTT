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
// ============================================

import type { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { extractAssetId } from '../utils/asset-urls';
import { tokenPictures } from '../utils/prisma-json';
import { documentsThatMayShow, findUses } from './assetUsage';
import { WAITING_TRANSACTION } from './gmNow';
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
  /** Whether it goes from where it is, which others' use of it can stop (mayRemoveAsset). */
  removes: boolean;
}

/** What a change was judged by. */
export interface AssetGrounds {
  readonly change: AssetChange;
  readonly read: string;
}

/** What uses the file, and whose each use is: what usedByOthersThan goes by. */
async function usesOf(db: Prisma.TransactionClient, asset: Parameters<typeof documentsThatMayShow>[0]): Promise<unknown> {
  const assetId = asset.id;
  const uses = (await findUses(assetId, db)).map(({ kind, campaignId, ownerId }) => `${kind} ${campaignId} ${ownerId}`);
  const maps = !uses.some((use) => use.startsWith('token ')) ? [] : await db.$queryRaw<{ tokens: Prisma.JsonValue }[]>`
    SELECT tokens FROM "Map" WHERE tokens::text LIKE ${`%${assetId}%`}`;
  const holders = maps.flatMap(({ tokens }) => tokenPictures(tokens).filter((t) => extractAssetId(t.imageUrl) === assetId).map((t) => `${t.controlledBy}`));
  const documents = await documentsThatMayShow(asset, db);
  return [uses.sort(), [...new Set(holders)].sort(), documents.map((d) => d.id).sort()];
}

async function readGrounds(db: Prisma.TransactionClient, { assetId, userId, isAdmin, into, removes }: AssetChange): Promise<string> {
  const asset = await db.asset.findUnique({ where: { id: assetId }, select: { scope: true, campaignId: true, uploadedById: true, tags: true } });
  if (!asset) return 'gone';
  const user = await db.user.findUnique({ where: { id: userId }, select: { globalAssetManager: true } });
  const roles = await db.campaignMembership.findMany({
    where: { userId, campaignId: { in: [asset.campaignId, into].flatMap((id) => id ?? []) } }, select: { campaignId: true, role: true }, orderBy: { campaignId: 'asc' },
  });
  const admin = await isAdminNow(db, userId, isAdmin);
  // Others' use of a file stops only its uploader, who does not run its campaign.
  const narrowed = removes && !admin && asset.scope === 'CAMPAIGN' && asset.uploadedById === userId
    && !roles.some((m) => m.campaignId === asset.campaignId && m.role === 'GM');
  return JSON.stringify([asset, admin, user, roles, narrowed ? await usesOf(db, { ...asset, id: assetId }) : null]);
}

/** What `change` is to be judged by. Read before anything else is, so nothing it is judged by can have changed unseen. */
export async function groundsFor(change: AssetChange): Promise<AssetGrounds> {
  return { change, read: await readGrounds(prisma, change) };
}

/**
 * Make a change of the file with its row held, as it was judged. Throws
 * JudgedByWhatWas, having changed nothing, where what it was judged by is not
 * so any more.
 */
export function changeAsJudged<T>({ change, read }: AssetGrounds, make: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  const { timeout } = WAITING_TRANSACTION;
  return prisma.$transaction(async (tx) => {
    // The database would go on waiting for the row after the client has given up on it, on a connection nobody else can use.
    await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${timeout}ms'`);
    // The campaign it goes to first, which the write would wait for otherwise, and in the order the deletion of a campaign takes the two.
    if (change.into !== undefined) {
      const campaign = await tx.$queryRaw<unknown[]>`SELECT id FROM "Campaign" WHERE id = ${change.into} FOR KEY SHARE`;
      if (campaign.length === 0) throw new JudgedByWhatWas();
    }
    await tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${change.assetId} FOR UPDATE`;
    if ((await readGrounds(tx, change)) !== read) throw new JudgedByWhatWas();
    return make(tx);
  }, WAITING_TRANSACTION);
}
