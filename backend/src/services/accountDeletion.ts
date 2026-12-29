/**
 * Deleting an account, from the account itself or by an admin.
 *
 * What the person leaves behind: their dice rolls stay, owned by no one (the
 * database sets the column to null), as their chat messages already do, and
 * so do the files they uploaded into a campaign, so a campaign's history and
 * its own art survive them. Documents they shared into a campaign stay
 * shared. Their memberships, characters, notes and the rest go with them.
 *
 * Their personal files go too: the avatar always, and any other personal
 * upload that nothing uses and no campaign has shared, row and file. A
 * personal file a map, token, template, creature or campaign setting still
 * names, or a campaign has shared, stays, owned by no one, like a campaign's
 * files. A file with no uploader grants nobody reading through its uses, so
 * one whose every use is in a single campaign the account was in becomes that
 * campaign's own, in the deletion's transaction. Only the account's own
 * campaigns can be given a file: anyone who could read it could name it in a
 * campaign of theirs, and take it that way. One used anywhere else stays
 * personal, readable by admins alone, and the activity log names it so an
 * admin can move it. Where each
 * file is used is read before the transaction (personalUploadUses). The rows are
 * deleted with the account; the files are removed by removePersonalFiles,
 * which the routes start once the account's sessions have ended and the answer
 * is on its way (removePersonalFilesAfterwards), since working out which may
 * go costs several queries a file.
 *
 * A campaign needs an owner and a GM. One they own while someone else sits as
 * its GM passes to that GM. One whose GM seat is theirs, owned by them or not,
 * or one they own with nobody in the GM seat, stops the deletion until they
 * hand the GM seat over or delete the campaign; nothing is changed then.
 */

import type { AssetType, Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { FILES_IN_A_LOOK, findUsesOfEach, isAssetInUse, type FoundUse } from './assetUsage';
import { writeSystemLog } from './systemLog';
import logger from '../utils/logger';
import { destroyUserLoginSessions } from './sessionStore';
import { holdToAdmin, isOnlyAdmin, type Asker } from './platformAdmins';
import { holdToPassword, type ConfirmedAccount } from './confirmIdentity';
import { changeThatWaits, theServerFor } from './changeThatWaits';
import { deleteFilesOf } from './filesOfDeletedRows';

/**
 * A campaign that stops a deletion, with the other members its GM seat could
 * go to, so an admin can hand it over (the GM transfer route lets an admin
 * do that) or delete it, and a user who will not cannot keep their account
 * that way.
 */
export interface BlockingCampaign {
  id: string;
  name: string;
  members: { userId: string; displayName: string; role: string }[];
}

/** A personal upload of the person being deleted, read before the row goes. */
export interface PersonalAsset {
  id: string;
  type: AssetType;
}

/**
 * A kept personal file left personal, and why: used in a campaign the account
 * was not in, outside a campaign, or in several of its campaigns.
 */
interface LeftPersonal {
  id: string;
  name: string;
  usedIn: 'notTheirs' | 'outside' | 'several';
}

/** How the activity log says where a file left personal is used. */
const USED_IN: Record<LeftPersonal['usedIn'], string> = {
  notTheirs: 'in a campaign the account was not in',
  outside: 'outside a campaign',
  several: 'in more than one campaign',
};

/**
 * `personal` lists the account's personal uploads, for removePersonalFiles
 * to delete the ones nothing uses once the account's sessions have ended.
 */
export type AccountDeletion =
  | { deleted: true; campaignIds: string[]; personal: PersonalAsset[] }
  | { deleted: false; refused: 'runsCampaigns'; runs: BlockingCampaign[] }
  | { deleted: false; refused: 'onlyAdmin' };

/**
 * How long the deletion may take. `timeout`: to look at what uses the
 * account's files, and to go on asking for what someone else has; one that
 * has not all it needs by then deletes nothing, and says so before the
 * bundled proxy stops waiting. `maxWait`: for a connection. `workMs`: for the
 * deletion itself, where little of its time is left once it has its rows.
 */
export const ACCOUNT_DELETION = { maxWait: 10_000, timeout: 30_000, workMs: 5_000 };

/**
 * How long the removal of a deleted account's own files goes on asking for
 * those someone else has, all of them together (removePersonalFiles). Nobody
 * waits for its answer, so that is longer than anything keeps a file's row,
 * the deletion of a campaign with its 120 seconds included. `onceMs`: how
 * long it asks for each the first time, so that one that is held keeps none
 * of the others.
 */
export const FILE_REMOVAL = { onceMs: 100, maxWait: 5_000, timeout: 300_000, workMs: 5_000 };

/** Add to `known` the uses of those of `assetIds` it lacks that count at deletion, as far as one can look by `until`: the account's own characters go with it. */
async function addUsesAtDeletion(known: Map<string, FoundUse[]>, assetIds: readonly string[], userId: string, until: number, db?: Prisma.TransactionClient): Promise<void> {
  const unknown = assetIds.filter((id) => !known.has(id));
  for (let n = 0; n < unknown.length && Date.now() <= until; n += FILES_IN_A_LOOK) {
    for (const [id, uses] of await findUsesOfEach(unknown.slice(n, n + FILES_IN_A_LOOK), db)) {
      known.set(id, uses.filter((u) => !(u.kind === 'character' && u.ownerId === userId)));
    }
  }
}

/**
 * Where each of an account's personal uploads but the avatar is used, read
 * before the deletion's transaction, since a look through every map's tokens
 * is no work to hold a lock for. It has the deletion's time, and stops when
 * that is over: the deletion is not begun then. A use added
 * or removed between this read and the transaction is not seen: the file is
 * then left personal, or given to a campaign that used it a moment before,
 * and removePersonalFiles checks again before it deletes anything.
 */
async function personalUploadUses(userId: string, until: number): Promise<Map<string, FoundUse[]>> {
  const uploads = await prisma.asset.findMany({
    where: { uploadedById: userId, scope: 'USER', type: { not: 'AVATAR' } },
    select: { id: true },
  });
  const uses = new Map<string, FoundUse[]>();
  await addUsesAtDeletion(uses, uploads.map(({ id }) => id), userId, until);
  return uses;
}

/**
 * Delete an account, as `by` asks, who has it or is an administrator, unless
 * it is the instance's only admin's (services/platformAdmins) or runs a
 * campaign. One serializable transaction
 * (utils/serializable.ts), so an admin removed at the same moment, or a GM
 * seat handed over meanwhile, is seen before anything is written. Where
 * someone has a row it needs, such as a file in a campaign that is being
 * deleted, it waits holding nothing (changeThatWaits) and gives up at
 * ACCOUNT_DELETION's limit, with nothing changed. One its owner confirmed
 * (`confirmed`) needs the account to have the same password still
 * (holdToPassword). Whether `by` may still send it is asked once the rows are
 * deleted, which it undoes where they may not, or once it is refused.
 */
export async function deleteAccount(userId: string, by: Asker, confirmed?: ConfirmedAccount): Promise<AccountDeletion> {
  type Inside =
    | Exclude<AccountDeletion, { deleted: true }>
    | (Extract<AccountDeletion, { deleted: true }> & { email: string; leftPersonal: LeftPersonal[] });
  const until = Date.now() + ACCOUNT_DELETION.timeout;
  const usesRead = await personalUploadUses(userId, until);
  const deletion = async (tx: Prisma.TransactionClient, waitForTheRest: () => Promise<void>): Promise<Inside> => {
    if (confirmed) await holdToPassword(tx, confirmed);
    const account = await tx.user.findUnique({ where: { id: userId }, select: { platformRole: true, email: true } });
    if (account?.platformRole === 'ADMIN' && (await isOnlyAdmin(userId, tx))) {
      return { deleted: false, refused: 'onlyAdmin' };
    }

    // The campaigns they own, and the ones whose GM seat is theirs.
    const theirs = await tx.campaign.findMany({
      where: { OR: [{ ownerId: userId }, { memberships: { some: { userId, role: 'GM' } } }] },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        ownerId: true,
        memberships: { orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }], select: { userId: true, role: true, user: { select: { displayName: true } } } },
      },
    });
    const gmOf = (c: (typeof theirs)[number]) => c.memberships.find((m) => m.role === 'GM')?.userId;
    const owned = theirs.filter((c) => c.ownerId === userId);
    const runs = theirs
      .filter((c) => gmOf(c) === userId || (c.ownerId === userId && gmOf(c) === undefined))
      .map((c) => ({
        id: c.id,
        name: c.name,
        members: c.memberships
          .filter((m) => m.userId !== userId)
          .map((m) => ({ userId: m.userId, displayName: m.user.displayName, role: m.role })),
      }));
    if (runs.length > 0) return { deleted: false, refused: 'runsCampaigns', runs };

    // What of theirs something else may have for long: the campaigns that
    // pass to their GM, and every file they uploaded, which loses its owner.
    await tx.$queryRaw`SELECT id FROM "Campaign" WHERE "ownerId" = ${userId} ORDER BY id FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "Asset" WHERE "uploadedById" = ${userId} ORDER BY id FOR UPDATE`;
    await waitForTheRest();

    // Every campaign left here has a GM other than this user.
    for (const campaign of owned) {
      const gm = gmOf(campaign);
      if (gm !== undefined) await tx.campaign.update({ where: { id: campaign.id }, data: { ownerId: gm } });
    }
    // Documents they shared into a campaign stay shared: the share passes to
    // the campaign's GM, or to its owner when the GM seat is empty.
    // Owned campaigns have just passed to their GM above.
    const shares = await tx.campaignDocument.findMany({
      where: { linkedById: userId },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        campaign: { select: { ownerId: true, memberships: { where: { role: 'GM' }, orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }], select: { userId: true } } } },
      },
    });
    for (const share of shares) {
      const gm = share.campaign.memberships[0]?.userId;
      const heir = gm !== undefined && gm !== userId ? gm : share.campaign.ownerId;
      if (heir !== userId) await tx.campaignDocument.update({ where: { id: share.id }, data: { linkedById: heir } });
    }

    // The campaigns they were in, read before the cascade removes the rows.
    const campaignIds = (await tx.campaignMembership.findMany({ where: { userId }, orderBy: { id: 'asc' }, select: { campaignId: true } }))
      .map((m) => m.campaignId);
    // Their personal uploads, read while the rows still name them.
    const uploads = await tx.asset.findMany({
      where: { uploadedById: userId, scope: 'USER' },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, type: true, name: true },
    });
    // A file a campaign uses or has shared is kept. Its uses stop granting
    // reading once it has no uploader, so one used in a single campaign of
    // theirs becomes that campaign's. Their own characters go with the
    // account and do not count. A share counts as a use where it was shared.
    const theirCampaigns = new Set([...campaignIds, ...owned.map((c) => c.id)]);
    const links = await tx.campaignDocument.findMany({
      where: { assetId: { in: uploads.map((u) => u.id) } },
      select: { assetId: true, campaignId: true },
    });
    const personal: PersonalAsset[] = [];
    const leftPersonal: LeftPersonal[] = [];
    const moves = new Map<string, string[]>();
    // Those uploaded since the read are read here.
    const uses = new Map(usesRead);
    await addUsesAtDeletion(uses, uploads.flatMap(({ id, type }) => (type === 'AVATAR' ? [] : [id])), userId, Infinity, tx);
    for (const asset of uploads) {
      if (asset.type !== 'AVATAR') {
        const where = new Set<string | null>(uses.get(asset.id)?.map((u) => u.campaignId));
        for (const link of links) if (link.assetId === asset.id) where.add(link.campaignId);
        const [only] = where;
        if (where.size === 1 && only && theirCampaigns.has(only)) {
          moves.set(only, [...(moves.get(only) ?? []), asset.id]);
          continue;
        }
        if (where.size > 0) {
          const notTheirs = [...where].some((id) => id !== null && !theirCampaigns.has(id));
          leftPersonal.push({ id: asset.id, name: asset.name, usedIn: notTheirs ? 'notTheirs' : where.has(null) ? 'outside' : 'several' });
        }
      }
      personal.push({ id: asset.id, type: asset.type });
    }
    for (const [campaignId, ids] of moves) {
      await tx.asset.updateMany({ where: { id: { in: ids } }, data: { scope: 'CAMPAIGN', campaignId } });
    }
    await tx.user.delete({ where: { id: userId } });
    // Their sign-ins end with the row, in the same transaction: the guards
    // read the session, so a deleted admin's other device would otherwise
    // keep the role until the session expired. Last, since every request of
    // theirs writes its session's row as it is answered, on a connection of
    // the session store's, and would wait there for what the row waited for.
    await destroyUserLoginSessions(userId, undefined, tx);
    return { deleted: true, campaignIds, personal, leftPersonal, email: account?.email ?? '' };
  };
  return changeThatWaits(by.id, async (tx, waitForTheRest) => {
    const outcome = await deletion(tx, waitForTheRest);
    // An administrator who deletes someone else's account still is one, and
    // whoever asked is signed in still, asked last so that nothing of theirs
    // waits for what the deletion waits for. Asked of one that is refused too:
    // its answer names campaigns and who is in them.
    if (by.id === userId) await by.stillSentBy(tx, { bySnapshot: true });
    else await holdToAdmin(tx, by, { bySnapshot: true });
    return outcome;
  }, { ...ACCOUNT_DELETION, until, serializable: true }).then(async (result) => {
    if (!result.deleted) return result;
    // They could still sign in while the deletion waited, which it did not see.
    await destroyUserLoginSessions(userId).catch((error: unknown) => {
      logger.error('Account deleted, but a sign-in made meanwhile may not have ended', { err: error, userId });
    });
    // Written once the deletion has committed: a retried transaction would
    // otherwise write each line again.
    for (const file of result.leftPersonal) {
      await writeSystemLog({
        level: 'WARNING',
        message: `Kept "${file.name}", a personal file of the deleted account ${result.email}, with no owner: it is used ${
          USED_IN[file.usedIn]
        }, so only an admin can see it until it is moved`,
        context: { assetId: file.id },
      });
    }
    return { deleted: true, campaignIds: result.campaignIds, personal: result.personal };
  });
}

/**
 * Delete one of them, unless something has come to use it: its row, and then
 * its files.
 */
async function removePersonalFile({ id, type }: PersonalAsset, until: number): Promise<void> {
  if (type !== 'AVATAR') {
    if (await isAssetInUse(id)) return;
    if ((await prisma.campaignDocument.count({ where: { assetId: id } })) > 0) return;
  }
  // Owned by no one now; nobody but an admin could have claimed it since.
  // One an admin put in a campaign while this waited for it stays there.
  const files = await changeThatWaits(theServerFor(id), async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${id} FOR UPDATE`;
    const where = { id, uploadedById: null, scope: 'USER' as const };
    const going = await tx.asset.findMany({ where, select: { id: true, filePath: true, thumbnailPath: true } });
    await tx.asset.deleteMany({ where });
    return going;
  }, { ...FILE_REMOVAL, until, neverRefused: true });
  for (const file of files) await deleteFilesOf(file);
}

/**
 * Delete the personal uploads of an account just deleted: the avatar, and
 * every other one nothing uses and no campaign has shared. Run after the
 * deletion, so a character that went with the account no longer counts as a
 * use, and after its sessions have ended, so the time this takes is not time
 * a deleted account can still act. Each is asked for once and deleted if
 * nobody has it, and then the ones left are waited for, up to FILE_REMOVAL.
 * The account is already gone, so nothing here fails the request: the
 * activity log names each file that could not be deleted, since only an
 * administrator is shown one with no owner.
 */
export async function removePersonalFiles(personal: PersonalAsset[]): Promise<void> {
  const givesUpAt = Date.now() + FILE_REMOVAL.timeout;
  let left = personal;
  for (const until of [() => Date.now() + FILE_REMOVAL.onceMs, () => givesUpAt]) {
    const missed: PersonalAsset[] = [];
    for (const asset of left) {
      await removePersonalFile(asset, until()).catch((error: unknown) => {
        missed.push(asset);
        logger.warn("A deleted account's personal file is not deleted yet", { err: error, assetId: asset.id });
      });
    }
    left = missed;
  }
  if (left.length === 0) return;
  logger.error('Account deleted, but its personal files could not all be removed', { left: left.map(({ id }) => id) });
  try {
    const still = await prisma.asset.findMany({ where: { id: { in: left.map(({ id }) => id) }, uploadedById: null, scope: 'USER' }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true } });
    for (const { id, name } of still) {
      await writeSystemLog({
        level: 'WARNING',
        message: `Could not delete "${name}", a personal file of a deleted account that nothing uses. It has no owner now, so only an admin can see it and delete it`,
        context: { assetId: id },
      });
    }
  } catch (error) {
    logger.error('Could not name them in the activity log', { err: error });
  }
}

/** Removals started by removePersonalFilesAfterwards that have not finished. */
const removals = new Set<Promise<void>>();

/**
 * The removals of deleted accounts' files that are still under way, which a
 * shutdown waits for (utils/shutdown.ts) so it does not stop between the
 * check and the delete.
 */
export const personalFilesBeingRemoved = {
  get count(): number {
    return removals.size;
  },

  /** Settles once none is under way: at once when none is. */
  async finished(): Promise<void> {
    while (removals.size > 0) await Promise.all([...removals]);
  },
};

/**
 * Remove the personal files of an account just deleted without making the
 * caller wait: the account is gone, so what is left is housekeeping, and a
 * person with many uploads waited on seven queries per file for an answer
 * that was already settled. Never rejects; removePersonalFiles says which it
 * could not delete, and what it had not reached when the server stopped stays
 * as assets owned by no one, which the next start names (filesWithNoOwner.ts).
 */
export function removePersonalFilesAfterwards(personal: PersonalAsset[]): void {
  if (personal.length === 0) return;
  const removal: Promise<void> = removePersonalFiles(personal)
    .catch((error: unknown) => {
      logger.error("Account deleted, but its personal files could not all be removed", { err: error });
    })
    .finally(() => {
      removals.delete(removal);
    });
  removals.add(removal);
}

/** The reason a deletion was refused, for the person or an admin. */
export function runsCampaignsMessage(runs: BlockingCampaign[], whose: 'you' | 'they'): string {
  const list = runs.map((c) => `"${c.name}"`).join(', ');
  return whose === 'you'
    ? `You run ${list}. Hand the GM seat to someone else in the campaign's settings, or delete the campaign, then delete your account.`
    : `This user runs ${list}. Hand each one's GM seat to another member, or delete it, then delete the user.`;
}
