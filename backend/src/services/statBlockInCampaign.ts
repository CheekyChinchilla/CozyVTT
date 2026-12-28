/**
 * A creature's stat block as a campaign takes it, wherever one is written:
 * a creature, a token template or a token, made or changed by a request,
 * or copied from one stored. A stat block may name its campaign's own
 * package, a disabled one included, and no other (namesAnotherPackage in
 * game-systems/registry.ts), as a creature row may (routes/creatures.ts).
 *
 * - A request's stat block naming another package has the label taken away
 *   before it is checked, so values under it are refused as values under no
 *   system are, and one without values is stored naming none: the same
 *   answer for a package installed, disabled or not, as for an id nobody
 *   installed.
 * - A copy into a campaign not on the package, and the next write of a
 *   stat block stored with another package's label before that rule, take
 *   the label away and write its values into its notes and further traits
 *   (statBlockWithValuesAsText in services/campaignImportContent.ts), as a
 *   removal and an archive import do.
 * - Values nothing here can check (checksCreatureValues in
 *   validators/statBlock.ts) that a request sends back exactly as the row
 *   holds them, under the label it is read by, are kept as stored and not
 *   checked: a save from a page that sends them back is not refused for
 *   values it did not change. Changed, they are refused.
 *
 * A write of a stat block labelled with its campaign's package holds to
 * that package, as a sheet's write does (holdToLoadedPackage in
 * services/gameSystemAccess.ts): in its transaction, before any map's lock,
 * it takes the package row's share lock (holdToPackage), which an update or
 * a restore holding the row waits for, and the other way about; and it is
 * refused with 409 GAME_SYSTEM_CHANGED where the row is no longer the one
 * the request was checked against. A save sends `systemChecksum`, the
 * package definition its editor drew the stat block with, and `drawnFrom`,
 * the fingerprint of the stat block as its editor took it
 * (utils/rules/statBlockFingerprint.ts), and is refused the same way where
 * the checksum is not the package's now (refuseDrawnEarlier). Whatever it
 * names, it is refused where it holds a value under a part, column or row
 * the package has no place for, which the check would drop; and, unless it
 * was drawn from the stat block as stored now, where it would lose what
 * that stat block holds, read once the package is held (refuseLosing): a
 * value the stored block holds and the save leaves out, or text an update
 * wrote after the stored block's notes, or in its "Values (part N)"
 * traits, that the save does not carry. That catches a script, an older
 * page, and a page that holds the new definition but still the table's
 * copy from before the update.
 *
 * A write waits for the package row at most PACKAGE_ROW_WAIT_MS, trying
 * again from outside its transaction while a change holds it
 * (untilPackageFree), so it holds no connection or map's turn while it
 * waits; a wait that runs out, or that the database ends as a deadlock, is
 * answered as the package being busy (statBlockConflict). Its transaction
 * is given GUARDED_TRANSACTION_MS.
 */

import { isDeepStrictEqual } from 'util';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { prisma } from '../config/database';
import type { MapMember } from '../websocket/mapAccess';
import { refuseWhereARestoreOvertook, untilFree } from './changeThatWaits';
import { holdToGm, writeAsGm } from './gmNow';
import { heldPackage, namesAnotherPackage, statBlockEntry } from '../game-systems/registry';
import { droppedBy } from '../game-systems/creatureValues';
import type { SystemPackage } from '../utils/rules/packageDefinition';
import { PACKAGE_CHECKSUM_PATTERN } from '../validators/game-systems/sheetLimits';
import { GAME_SYSTEM_BUSY, GAME_SYSTEM_CHANGED, GameSystemChanged } from './gameSystemAccess';
import { lockWaitRanOut } from '../utils/errors';
import { STAT_BLOCK_FINGERPRINT_PATTERN, statBlockFingerprint } from '../utils/rules/statBlockFingerprint';
import { normaliseGameSystem } from '../legacy/gameSystemAliases';
import { isBuiltInSystemId } from '../utils/rules/systemRules';
import { issueMessages } from '../validators/issueMessages';
import { checksCreatureValues, storedStatBlockCopy } from '../validators/statBlock';
import { statBlockWithValuesAsText } from './campaignImportContent';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const own = (value: unknown, key: string): value is Record<string, unknown> => isRecord(value) && Object.prototype.hasOwnProperty.call(value, key);

/** The game system of the campaign `campaignId`; null for none, or no such campaign. */
export async function campaignSystemOf(campaignId: string): Promise<string | null> {
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { gameSystem: true } });
  return campaign?.gameSystem ?? null;
}

/**
 * A stat block naming another package as one naming none: the label it
 * named written into its notes as "Game system: <label>", and its values
 * after it by their stored keys, as an archive import writes those of a
 * package not installed, so the notes read the same whether that package
 * is installed here or not, and a label an older version kept as any text
 * is not lost.
 */
function withoutPackage(statBlock: Record<string, unknown>): Record<string, unknown> {
  return statBlockWithValuesAsText(statBlock, null, { labelLine: true }).statBlock;
}

/**
 * The stat block a request sends, as it is checked in a campaign on
 * `campaignSystem`; `stored` is the one the row holds now (none for a new
 * row). Anything but a stat block naming another package is checked as it
 * is sent. One that sends back the label the row holds is a stat block
 * stored before the rule, and is converted (withoutPackage); any other has
 * its label taken away.
 */
export function requestedStatBlock(raw: unknown, campaignSystem: string | null, stored: unknown = undefined): unknown {
  if (!isRecord(raw) || !namesAnotherPackage(raw.gameSystem, campaignSystem)) return raw;
  if (isRecord(stored) && stored.gameSystem === raw.gameSystem) return withoutPackage(raw);
  const { gameSystem: _label, ...rest } = raw;
  return rest;
}

/**
 * A stored stat block as a copy of it is stored in a campaign on
 * `campaignSystem` (storedStatBlockCopy), converted first where it names
 * another package (withoutPackage).
 */
export function statBlockCopyIn(statBlock: unknown, campaignSystem: string | null): unknown {
  if (isRecord(statBlock) && namesAnotherPackage(statBlock.gameSystem, campaignSystem)) return storedStatBlockCopy(withoutPackage(statBlock));
  return storedStatBlockCopy(statBlock);
}

/** A request body as a route checks it, and the stat block the check keeps as the route stores it. */
export interface StatBlockRequest {
  body: unknown;
  stored<T>(checked: T): T;
  /** What the request names it was drawn on (`systemChecksum`, `drawnFrom`); each undefined where it names none. */
  drawn: DrawnOn;
  /** The 400 answer for a `systemChecksum` or `drawnFrom` that no such text can be; null where both are as they may be. */
  refused: typeof BAD_SYSTEM_CHECKSUM | typeof BAD_DRAWN_FROM | null;
}

/**
 * How long a write waits for a change of the package to let go of its row,
 * in milliseconds: inside the five seconds a route's transaction is given,
 * so a wait that runs out is answered as the change being busy.
 */
export const PACKAGE_ROW_WAIT_MS = 4_000;

/** How long a write that found the package's row held pauses, holding nothing, before it tries again. */
const PACKAGE_ROW_PAUSE_MS = 100;

/** A change of the package holds its row: the write's transaction is undone, and tried again from outside it (untilPackageFree). */
export class PackageRowBusy extends Error {
  constructor() {
    super('A change of the game system package holds its row');
  }
}

/**
 * How long a transaction of a write that holds to its package is given, in
 * milliseconds: room for three waits of PACKAGE_ROW_WAIT_MS in a row (the
 * package's row, then a creature's or a template's row, or up to two
 * maps) and the write itself, so a wait that runs out is answered as busy
 * and two that do not end in the write, never in the transaction's own
 * time running out. `keepInStep.test.ts` holds it to that.
 */
export const GUARDED_TRANSACTION_MS = 3 * PACKAGE_ROW_WAIT_MS + 3_000;

/** What a route answers, with 400, for a `systemChecksum` no checksum can be. */
export const BAD_SYSTEM_CHECKSUM = {
  error: 'Validation Error',
  message: 'systemChecksum must be the checksum GET /api/game-systems lists the package by',
} as const;

/** What a route answers, with 400, for a `drawnFrom` no fingerprint can be. */
export const BAD_DRAWN_FROM = {
  error: 'Validation Error',
  message: 'drawnFrom must be the fingerprint of the stat block the save was drawn from',
} as const;

/** What a save names it was drawn on: the package's definition (`systemChecksum`) and the stat block as the editor took it (`drawnFrom`, its fingerprint). */
export interface DrawnOn {
  drawnWith: string | undefined;
  drawnFrom: string | undefined;
}

/** A field a body names as `pattern` holds it; undefined where it names none, and `bad` where it names something else. */
function namedField(body: Record<string, unknown>, key: string, pattern: RegExp): string | undefined | 'bad' {
  if (!own(body, key)) return undefined;
  const value = body[key];
  return typeof value === 'string' && pattern.test(value) ? value : 'bad';
}

/** What a body names it was drawn on, and the body without those fields, which the stat block's own checks never see; with the answer for a field no such text can be. */
function withoutDrawnOn(body: Record<string, unknown>): { body: Record<string, unknown>; drawn: DrawnOn; refused: typeof BAD_SYSTEM_CHECKSUM | typeof BAD_DRAWN_FROM | null } {
  const drawnWith = namedField(body, 'systemChecksum', PACKAGE_CHECKSUM_PATTERN);
  const drawnFrom = namedField(body, 'drawnFrom', STAT_BLOCK_FINGERPRINT_PATTERN);
  const { systemChecksum: _checksum, drawnFrom: _from, ...rest } = body;
  const refused = drawnWith === 'bad' ? BAD_SYSTEM_CHECKSUM : drawnFrom === 'bad' ? BAD_DRAWN_FROM : null;
  return {
    body: rest,
    drawn: { drawnWith: drawnWith === 'bad' ? undefined : drawnWith, drawnFrom: drawnFrom === 'bad' ? undefined : drawnFrom },
    refused,
  };
}

/** What a write of a stat block in a campaign holds to: the package the campaign is on, as the registry held it when the request began. */
export interface PackageHold {
  readonly id: string;
  /** The checksum of the package's row as the registry loaded it. */
  readonly rowChecksum: string | null;
  /** The checksum of its definition, which a page names (`systemChecksum`). */
  readonly checksum: string;
  readonly definition: SystemPackage;
  /** The schema its creatures' values are held to (registry.ts's PackageCreatureEntry). */
  readonly valuesSchema: z.ZodType;
}

/** The hold of a campaign on `campaignSystem`: its package where the registry holds one with creatures; null for any other. */
export function packageHold(campaignSystem: string | null | undefined): PackageHold | null {
  const held = heldPackage(campaignSystem);
  if (held === undefined || held.entry.creatures === null) return null;
  return {
    id: held.entry.id, rowChecksum: held.rowChecksum, checksum: held.entry.checksum, definition: held.entry.definition, valuesSchema: held.entry.creatures.valuesSchema,
  };
}

/** Whether a stat block is labelled with the package of `hold`. */
export function labelledFor(hold: PackageHold | null, statBlock: unknown): hold is PackageHold {
  return hold !== null && isRecord(statBlock) && own(statBlock, 'gameSystem') && (normaliseGameSystem(statBlock.gameSystem) ?? statBlock.gameSystem) === hold.id;
}

/** Bounds every lock wait of `tx` to PACKAGE_ROW_WAIT_MS for the rest of it, so one that runs out is answered as busy, never as the transaction's own time running out. */
async function boundLockWaits(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${PACKAGE_ROW_WAIT_MS}ms'`);
}

/**
 * The 409 answer a route gives for what a write of a stat block that holds
 * to its package met: GAME_SYSTEM_CHANGED where the package was changed
 * since the request was checked, or the save was drawn on an earlier
 * version (GameSystemChanged); GAME_SYSTEM_BUSY where a wait for a row or a
 * map ran out, or ended as a deadlock (lockWaitRanOut, the helper a change
 * of the package answers busy by too). Null for anything else.
 */
export function statBlockConflict(error: unknown): typeof GAME_SYSTEM_CHANGED | typeof GAME_SYSTEM_BUSY | null {
  if (error instanceof GameSystemChanged) return GAME_SYSTEM_CHANGED;
  if (error instanceof PackageRowBusy || lockWaitRanOut(error)) return GAME_SYSTEM_BUSY;
  return null;
}

/**
 * Takes the share lock of the package row of `hold` in `tx`, which an update
 * or a restore holding the row waits for; to be taken before any map's
 * lock, as the change takes the row before the maps. It does not wait for a
 * change holding the row: it throws PackageRowBusy, which undoes the
 * transaction, and the write is tried again from outside it
 * (untilPackageFree), holding no connection or map's turn meanwhile. Throws
 * GameSystemChanged where the row is not the one the registry held when
 * the request began: such a change was made since, and the request was
 * checked against the version it replaced.
 */
export async function holdToPackage(tx: Prisma.TransactionClient, hold: PackageHold | null): Promise<void> {
  if (hold === null) return;
  await boundLockWaits(tx);
  let rows: { checksum: string | null }[];
  try {
    rows = await tx.$queryRaw<{ checksum: string | null }[]>`SELECT "checksum" FROM "InstalledGameSystem" WHERE "id" = ${hold.id} FOR SHARE NOWAIT`;
  } catch (error) {
    if (lockWaitRanOut(error)) throw new PackageRowBusy();
    throw error;
  }
  if (rows.length === 0 || rows[0].checksum !== hold.rowChecksum) throw new GameSystemChanged();
}

/**
 * Runs `write` as a write of a stat block, for `sender`, who must still be
 * the GM once it is written (writeAsGm, services/gmNow.ts), in the database
 * it was asked of (refuseWhereARestoreOvertook). Where it is
 * `labelled` with the package of `hold` (the stat block sent, or the one
 * stored), its transaction is given GUARDED_TRANSACTION_MS and first holds
 * to the package (holdToPackage); any other write meets no lock or refusal
 * of the package's.
 */
export function writeHolding<T>(sender: MapMember, hold: PackageHold | null, labelled: boolean, write: (db: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  if (hold === null || !labelled) return writeAsGm(sender, write);
  return untilPackageFree(sender.userId, () => prisma.$transaction(async (tx) => {
    await holdToPackage(tx, hold);
    const written = await write(tx);
    refuseWhereARestoreOvertook();
    await holdToGm(tx, sender);
    return written;
  }, { timeout: GUARDED_TRANSACTION_MS }));
}

/**
 * Runs `attempt`, a transaction of a write of `sender`'s that holds to a package, again
 * while the package's row is held by a change of it (PackageRowBusy), a
 * pause at a time and up to PACKAGE_ROW_WAIT_MS in all, and then answers
 * that the package is busy. Between tries the write holds nothing: no
 * connection, no map's turn.
 */
export function untilPackageFree<T>(sender: string | undefined, attempt: () => Promise<T>): Promise<T> {
  return untilFree(sender, attempt, { until: Date.now() + PACKAGE_ROW_WAIT_MS, isHeld: (error) => error instanceof PackageRowBusy, pauseMs: PACKAGE_ROW_PAUSE_MS });
}

/** The 400 answer for a `systemChecksum` or `drawnFrom` no such text can be, where the save's stat block is one they are read for (labelled with the package of `hold`); null otherwise, where they are not read. */
export function drawnOnRefused(sent: StatBlockRequest, hold: PackageHold | null): typeof BAD_SYSTEM_CHECKSUM | typeof BAD_DRAWN_FROM | null {
  if (sent.refused === null) return null;
  const sentBlock = isRecord(sent.body) ? sent.body.statBlock : undefined;
  return labelledFor(hold, sentBlock) ? sent.refused : null;
}

/**
 * Takes the share lock of the rows of the packages `ids` in `tx`, before any
 * map's lock, for a write that carries stat blocks labelled with them, which
 * it reads under the map's lock (a move between maps): a change of one of
 * them waits for it, and it for the change, as holdToPackage does, which
 * leaves the tokens brought before they are read.
 */
export async function lockPackageRows(tx: Prisma.TransactionClient, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await boundLockWaits(tx);
  try {
    await tx.$queryRaw`SELECT "id" FROM "InstalledGameSystem" WHERE "id" = ANY(${[...ids]}::text[]) ORDER BY "id" FOR SHARE NOWAIT`;
  } catch (error) {
    if (lockWaitRanOut(error)) throw new PackageRowBusy();
    throw error;
  }
}

/**
 * The packages the stat blocks name, by id, in order: any label that is not
 * one of the systems CozyVTT ships (an older version's value read as its
 * new one). A stat block stored before one had to name its campaign's
 * package may name another, so a write carrying stat blocks it does not
 * check (a move between maps) holds to each package they name.
 */
export function packagesNamed(statBlocks: readonly unknown[]): string[] {
  const named = new Set<string>();
  for (const statBlock of statBlocks) {
    if (!isRecord(statBlock) || !own(statBlock, 'gameSystem') || typeof statBlock.gameSystem !== 'string') continue;
    const label = normaliseGameSystem(statBlock.gameSystem) ?? statBlock.gameSystem;
    if (label !== '' && !isBuiltInSystemId(label)) named.add(label);
  }
  return [...named].sort();
}

/** Whether a trait is one an update or a removal wrote values into: "Values (part N)". */
const valuesTrait = (trait: unknown): boolean => isRecord(trait) && typeof trait.name === 'string' && /^Values \(part \d+\)$/.test(trait.name);

/**
 * Throws GameSystemChanged where a save's stat block, labelled with the
 * package of `hold`, was drawn on another version of it: a checksum it
 * names (`drawn.drawnWith`) other than the package's; or, whatever it
 * names, a value under a part, column or row the package has no place for,
 * which the check would drop with no word (droppedBy). Checked as the
 * request comes in; what it would lose of a stored stat block is checked
 * once the package is held (refuseLosing).
 */
export function refuseDrawnEarlier(hold: PackageHold | null, sent: unknown, drawn: DrawnOn): void {
  if (!labelledFor(hold, sent)) return;
  if (drawn.drawnWith !== undefined && drawn.drawnWith !== hold.checksum) throw new GameSystemChanged();
  const values = own(sent, 'values') && isRecord(sent.values) ? sent.values : {};
  if (droppedBy(values, hold.definition)) throw new GameSystemChanged();
}

/**
 * Throws GameSystemChanged where a token placed with a stat block labelled
 * with the package of `hold` was drawn on another version of it: as
 * refuseDrawnEarlier, and, where it names no checksum, where its values
 * fail the package's check now. A stat block placed from a list read before
 * an update that narrowed a part keeps the value the update wrote out of
 * the creature, and is answered as drawn earlier, before the check would
 * refuse it with 400; the page reads the list again. One naming the loaded
 * definition is checked as before.
 */
export function refusePlacedEarlier(hold: PackageHold | null, sent: unknown, drawn: DrawnOn): void {
  refuseDrawnEarlier(hold, sent, drawn);
  if (!labelledFor(hold, sent) || drawn.drawnWith !== undefined) return;
  const values = own(sent, 'values') && isRecord(sent.values) ? sent.values : {};
  if (!hold.valuesSchema.safeParse(values).success) throw new GameSystemChanged();
}

/** What a save's stat block carries of what the stored one may hold (refuseLosing). */
export interface CarriedBySave {
  /** The keys of its values. */
  readonly values: ReadonlySet<string>;
  readonly notes: string;
  /** Its "Values (part N)" traits. One with more in it than text is none that is stored. */
  readonly traits: readonly unknown[];
}

/** What `sent` carries, where it is labelled with the package of `hold`, or null. For a save that waits, which keeps this and not the stat block as it was sent. */
export function carriedBySave(hold: PackageHold | null, sent: unknown): CarriedBySave | null {
  if (!labelledFor(hold, sent)) return null;
  const traits: readonly unknown[] = own(sent, 'traits') && Array.isArray(sent.traits) ? sent.traits : [];
  return {
    values: new Set(own(sent, 'values') && isRecord(sent.values) ? Object.keys(sent.values) : []),
    notes: own(sent, 'notes') && typeof sent.notes === 'string' ? sent.notes : '',
    traits: traits.filter((trait) => isRecord(trait) && valuesTrait(trait) && Object.values(trait).every((part) => typeof part === 'string')),
  };
}

/**
 * Throws GameSystemChanged where a save's stat block, labelled with the
 * package of `hold` (`carried`, null where it is not), would lose what the stored stat block holds (`stored`,
 * of the same package, read in the save's transaction once the package is
 * held, so nothing writes it between the check and the save): unless it
 * was drawn from that stat block (`drawn.drawnFrom` is its fingerprint), in
 * which case what it leaves out the GM took out, a value the stored block
 * holds that it leaves out, text an update wrote after the stored block's
 * notes that it does not carry, or a "Values (part N)" trait of the stored
 * block it does not carry. A page that holds the new version's definition
 * but still the table's copy from before the update is caught here, as a
 * script or an older page is.
 */
export function refuseLosing(hold: PackageHold | null, carried: CarriedBySave | null, drawn: DrawnOn, stored: unknown): void {
  if (carried === null || !labelledFor(hold, stored)) return;
  if (drawn.drawnFrom !== undefined && drawn.drawnFrom === statBlockFingerprint(stored)) return;
  const storedValues = own(stored, 'values') && isRecord(stored.values) ? stored.values : {};
  if (Object.keys(storedValues).some((key) => !carried.values.has(key))) throw new GameSystemChanged();
  const storedNotes = own(stored, 'notes') && typeof stored.notes === 'string' ? stored.notes : '';
  if (storedNotes.length > carried.notes.length && storedNotes.startsWith(carried.notes)) throw new GameSystemChanged();
  const storedTraits = own(stored, 'traits') && Array.isArray(stored.traits) ? stored.traits : [];
  if (storedTraits.some((trait: unknown) => valuesTrait(trait) && !carried.traits.some((each) => isDeepStrictEqual(each, trait)))) throw new GameSystemChanged();
}

/** What a schema, or a check like one, makes of a body. */
export type Checked<T> = { ok: true; value: T } | { ok: false; message: string };
/** A check of a body by `schema`. */
export const checkedBy = <T>(schema: z.ZodType<T>) => (body: unknown): Checked<T> => {
  const parsed = schema.safeParse(body);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, message: issueMessages(parsed.error) };
};

/** A write with a stat block, once its body is checked: what it changes, and what is asked of the stat block as it is written (refuseLosing). */
export interface StatBlockWrite<T> {
  data: T;
  stored: StatBlockRequest['stored'];
  drawn: DrawnOn;
  /** What its stat block carries, or null where that is not labelled with the package held to. */
  carried: CarriedBySave | null;
}

/**
 * The write that `body` asks for in a campaign on `on.campaignSystem`, whose
 * package is `on.hold`: `check` makes it of the body, and `on.stored` is the
 * stat block the row holds, for a write to one. Or the message of a 400.
 * Throws GameSystemChanged as `refuseEarlier` does. A route has only what this
 * answers, and keeps nothing of the body while its write waits.
 */
export function statBlockWrite<T>(
  body: unknown,
  on: { campaignSystem: string | null; hold: PackageHold | null; stored?: unknown },
  check: (body: unknown) => Checked<T>,
  refuseEarlier: typeof refuseDrawnEarlier = refuseDrawnEarlier,
): { refused: { error: string; message: string } } | { write: StatBlockWrite<T> } {
  const sent = statBlockRequest(body, on.campaignSystem, on.stored);
  const refused = drawnOnRefused(sent, on.hold);
  if (refused !== null) return { refused };
  const statBlock = isRecord(sent.body) ? sent.body.statBlock : undefined;
  refuseEarlier(on.hold, statBlock, sent.drawn);
  const checked = check(sent.body);
  if (!checked.ok) return { refused: { error: 'Validation Error', message: checked.message } };
  const { stored, drawn } = sent;
  return { write: { data: checked.value, stored, drawn, carried: carriedBySave(on.hold, statBlock) } };
}

/** A stat block's label as it is read: an older version's value as its new one; undefined for none. */
function labelOf(statBlock: Record<string, unknown>): unknown {
  const label = statBlock.gameSystem;
  if (label === undefined || label === null || label === '') return undefined;
  return normaliseGameSystem(label) ?? label;
}

/**
 * Whether `raw` names the system `stored` is read as: the same label, or,
 * for a stored block that names none, the system CozyVTT ships it is read
 * as in a campaign on `campaignSystem` (statBlockEntry), which the
 * creature editors name a stat block for when it is edited.
 */
function sameLabel(raw: Record<string, unknown>, stored: Record<string, unknown>, campaignSystem: string | null): boolean {
  const sent = labelOf(raw);
  const held = labelOf(stored);
  if (sent === held) return true;
  if (held !== undefined) return false;
  const reads = statBlockEntry(campaignSystem, stored);
  return reads.kind === 'builtIn' && reads.id === sent;
}

/**
 * The values nothing here can check that `raw` sends back exactly as
 * `stored` holds them, under the label it is read by (sameLabel);
 * undefined for anything else, and for a label of a package whose values
 * the server checks on either side.
 */
function uncheckedValuesSentBack(raw: unknown, stored: unknown, campaignSystem: string | null): { values: unknown } | undefined {
  if (!isRecord(raw) || !isRecord(stored) || !own(raw, 'values') || !own(stored, 'values')) return undefined;
  if (checksCreatureValues(raw.gameSystem) || checksCreatureValues(stored.gameSystem) || !sameLabel(raw, stored, campaignSystem)) return undefined;
  return isDeepStrictEqual(raw.values, stored.values) ? { values: stored.values } : undefined;
}

/**
 * The request body `body` as a route checks it, its stat block as
 * `requestedStatBlock` makes it, and `stored` puts back, into the stat
 * block the check keeps, the values nothing here can check that the body
 * sent back unchanged, which are held back from the check. The body as it
 * is where it sends no stat block.
 */
export function statBlockRequest(sentBody: unknown, campaignSystem: string | null, stored: unknown = undefined): StatBlockRequest {
  const asChecked = <T>(checked: T): T => checked;
  if (!isRecord(sentBody)) return { body: sentBody, stored: asChecked, drawn: { drawnWith: undefined, drawnFrom: undefined }, refused: null };
  const { body, drawn, refused } = withoutDrawnOn(sentBody);
  if (!own(body, 'statBlock')) return { body, stored: asChecked, drawn, refused };
  const raw = body.statBlock;
  const kept = isRecord(raw) && !namesAnotherPackage(raw.gameSystem, campaignSystem) ? uncheckedValuesSentBack(raw, stored, campaignSystem) : undefined;
  if (isRecord(raw) && kept !== undefined) {
    const { values: _values, ...rest } = raw;
    return {
      body: { ...body, statBlock: rest },
      stored: <T>(checked: T): T => (isRecord(checked) ? ({ ...checked, values: kept.values } as T) : checked),
      drawn,
      refused,
    };
  }
  return { body: { ...body, statBlock: requestedStatBlock(raw, campaignSystem, stored) }, stored: asChecked, drawn, refused };
}
