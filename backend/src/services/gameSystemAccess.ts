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
import { heldPackage, systemEntry, type HeldPackage, type SystemEntry } from '../game-systems/registry';
import { Refused } from '../utils/refused';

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
  return held.enabled || readsAsDisabled(reader, held.entry.id);
}

/**
 * Whether this reader would be served a disabled package of the id
 * `gameSystem`: an administrator, or someone with a character or a
 * campaign on it. Asked of any id, installed or not, it makes the same
 * reads, so a route that asks it for every id that is not an enabled
 * package does the same work for a disabled one as for one nobody
 * installed.
 */
export async function readsAsDisabled(reader: SystemReader, gameSystem: string): Promise<boolean> {
  if (reader.platformRole === 'ADMIN') return true;
  const { userId } = reader;
  if ((await prisma.character.findFirst({ where: { userId, gameSystem }, select: { id: true } })) !== null) return true;
  if ((await prisma.campaignMembership.findFirst({ where: { userId, campaign: { gameSystem } }, select: { id: true } })) !== null) return true;
  return (await prisma.campaign.findFirst({ where: { ownerId: userId, gameSystem }, select: { id: true } })) !== null;
}

/**
 * What a change of a package, and a write that holds to one, answers with
 * 409 when something being saved held a row or a map it waited for past its
 * time, or the database ended the wait as a deadlock (lockWaitRanOut in
 * utils/errors.ts). Nothing was written; the same request may be sent again.
 */
export const GAME_SYSTEM_BUSY = {
  status: 409,
  error: 'Conflict',
  message: 'Something on this game system is being saved right now. Nothing was changed. Try again in a moment.',
} as const;

/** What a write answers, with 409, when the package was replaced while it was being made. */
export const GAME_SYSTEM_CHANGED = {
  status: 409,
  error: 'Conflict',
  code: 'GAME_SYSTEM_CHANGED',
  message: 'This game system was updated while your change was being saved. Nothing was saved. Try again.',
} as const;

/**
 * What a save answers, with 409, when its sheet was drawn on a game system
 * package that was removed after the page opened it, or with a version an
 * update has replaced since. The code is GAME_SYSTEM_CHANGED's.
 */
export const DRAWN_ON_AN_EARLIER_SYSTEM = {
  error: 'Conflict',
  code: GAME_SYSTEM_CHANGED.code,
  message: 'The game system of this sheet was updated or removed after it was opened. Nothing was saved. Open the sheet again to go on.',
} as const;

/** A stored character or template, as far as what its sheet was drawn on is concerned. */
interface DrawnRow {
  gameSystem: string | null;
  /** The package its sheet was converted from when that was removed (convertedFrom); null where it was not. */
  cameFrom: string | null;
}

/**
 * Whether a save's sheet was drawn on what the row is on now, by what the
 * save names: the system (undefined when it names none) and, for a package,
 * the checksum of the definition (undefined when it names none).
 * `earlier` when it names the package the row was converted from when that
 * package was removed, or a checksum other than the loaded package's: the
 * page opened the sheet before the change. `anotherSystem` when it names a
 * system the row was never on, which no save may change. `current`
 * otherwise, and for whatever the save leaves out.
 */
export function drawnOn(row: DrawnRow, gameSystem: string | null | undefined, checksum: string | undefined): 'current' | 'earlier' | 'anotherSystem' {
  if (gameSystem !== undefined && gameSystem !== row.gameSystem) {
    return row.gameSystem === null && gameSystem !== null && row.cameFrom === gameSystem ? 'earlier' : 'anotherSystem';
  }
  if (checksum === undefined) return 'current';
  const entry = systemEntry(row.gameSystem);
  return entry.kind === 'package' && entry.checksum !== checksum ? 'earlier' : 'current';
}

/** Thrown inside a transaction to undo a write made on a package that was replaced meanwhile. */
export class GameSystemChanged extends Refused {
  constructor() { super(GAME_SYSTEM_CHANGED); }
}

/**
 * Inside the transaction that has just written a new character or template
 * of `entry`'s system: throws GameSystemChanged, which undoes the write,
 * unless the row still holds the package the sheet was checked against.
 *
 * An update of a package brings every sheet on it to the new version in its
 * transaction, and a sheet made beside it is not among them: it was
 * checked, and had its GM-only parts kept or dropped, by the package the
 * update replaced. The
 * write holds the row from being changed until it commits, so the checksum
 * read after it is the one the sheet lives under. Nothing is asked for a
 * system that is no package. With `enabled`, a row disabled meanwhile
 * throws too, for a write that may name only an enabled package.
 */
export async function holdToLoadedPackage(tx: Prisma.TransactionClient, entry: SystemEntry, options: { enabled?: boolean } = {}): Promise<void> {
  if (entry.kind !== 'package') return;
  const held = heldPackage(entry.id);
  const row = await tx.installedGameSystem.findUnique({ where: { id: entry.id }, select: { checksum: true, enabled: true } });
  // The registry may have loaded the row again meanwhile; the same package then has the same checksum.
  if (row === null || held === undefined || held.entry.checksum !== entry.checksum || row.checksum !== held.rowChecksum) {
    throw new GameSystemChanged();
  }
  if (options.enabled === true && !row.enabled) throw new GameSystemChanged();
}
