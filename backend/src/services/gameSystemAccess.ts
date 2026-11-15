/**
 * Who may use an installed game system package, and the check that a new
 * sheet was held to the package its row holds.
 *
 * An enabled package is anyone's who is signed in: it is listed, its
 * definition and starting sheets are served, and a campaign, a character or
 * a template may be made on it. A disabled one is left out of the list and
 * answered as a package that is not installed, except to the people whose
 * sheets need it: the owner of a character on it, a member or the owner of
 * a campaign on it, and a platform administrator.
 */

import type { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { heldPackage, type HeldPackage, type SystemEntry } from '../game-systems/registry';

/** What the reader is known by: their id, and their platform role as their session holds it. */
export interface SystemReader {
  userId: string;
  platformRole?: string;
}

/**
 * Whether this reader is served a held package's definition and starting
 * sheets: anyone for an enabled one; for a disabled one, someone with a
 * character or a campaign on it, or an administrator.
 */
export async function mayReadPackage(reader: SystemReader, held: HeldPackage): Promise<boolean> {
  if (held.enabled) return true;
  if (reader.platformRole === 'ADMIN') return true;
  const { userId } = reader;
  const gameSystem = held.entry.id;
  if ((await prisma.character.findFirst({ where: { userId, gameSystem }, select: { id: true } })) !== null) return true;
  if ((await prisma.campaignMembership.findFirst({ where: { userId, campaign: { gameSystem } }, select: { id: true } })) !== null) return true;
  return (await prisma.campaign.findFirst({ where: { ownerId: userId, gameSystem }, select: { id: true } })) !== null;
}

/** What a write answers, with 409, when the package was replaced while it was being made. */
export const GAME_SYSTEM_CHANGED = {
  error: 'Conflict',
  code: 'GAME_SYSTEM_CHANGED',
  message: 'This game system was updated while your change was being saved. Nothing was saved. Try again.',
} as const;

/** Thrown inside a transaction to undo a write made on a package that was replaced meanwhile. */
export class GameSystemChanged extends Error {}

/**
 * Inside the transaction that has just written a new character or template
 * of `entry`'s system: throws GameSystemChanged, which undoes the write,
 * unless the row still holds the package the sheet was checked against.
 *
 * An update of a package is held back while sheets are on it, wherever it
 * would change what they hold or show players a part that was the GM's. A
 * first sheet arriving beside such an update was checked, and had its
 * GM-only parts kept or dropped, by the package the update replaced. The
 * write holds the row from being changed until it commits, so the checksum
 * read after it is the one the sheet lives under. Nothing is asked for a
 * system that is no package.
 */
export async function holdToLoadedPackage(tx: Prisma.TransactionClient, entry: SystemEntry): Promise<void> {
  if (entry.kind !== 'package') return;
  const held = heldPackage(entry.id);
  const row = await tx.installedGameSystem.findUnique({ where: { id: entry.id }, select: { checksum: true } });
  // The registry may have loaded the row again meanwhile; the same package then has the same checksum.
  if (row === null || held === undefined || held.entry.checksum !== entry.checksum || row.checksum !== held.rowChecksum) {
    throw new GameSystemChanged();
  }
}
