/**
 * The game systems this instance holds, for the administrator's routes
 * (routes/adminGameSystems.ts): listing them, and importing, updating,
 * enabling, disabling and removing a package.
 *
 * A row is a system CozyVTT ships (`builtIn`), which nothing here changes,
 * or a package: its definition as the reader accepted it, the checksum of
 * its canonical text, its name and its version. An update keeps the
 * definition it replaces in `previousDefinition`.
 *
 * An update, and a restore of the definition an update replaced, bring
 * every character and character template on the system to the new
 * definition in their transaction: each value it has no place for moves to
 * the sheet's record of values no longer on the sheet, and each the record
 * keeps that fits again comes back (services/retiredSheetValues.ts). One
 * is refused while a character or a character template is on the system if
 * it would let everyone read a part only the GM reads now, or if a sheet's
 * record would grow past its limit. One that would drop or refuse a value a
 * stored creature may hold in its stat block is refused while a creature
 * template, a token template or a token carries a stat block labelled with
 * the system, or a creature template's row names it (storedOnSystem).
 * A system something is on is removed only once the administrator confirms
 * with its id, and what is on it is converted first, in the removal's
 * transaction (services/gameSystemRemoval.ts): its sheets become Flexible
 * ones, its campaigns have no system and its creatures name none. Each
 * decision is made
 * holding the row's lock, which a row that starts to name the system waits
 * for, so no row comes to name it between the count and the write. A stat
 * block's label is no reference and takes no lock: a creature, template or
 * token saved during an update is checked by the package it was saved
 * under, and a value the new one refuses is read as no answer. The
 * lock is waited for a few seconds at most (lockSystem), and never taken on
 * a system CozyVTT ships. A change the database gives no more time is
 * answered as one whose lock could not be taken (changeHoldingLock).
 *
 * The registry answers for a package from the entry it holds
 * (game-systems/registry.ts), so each change here is loaded into it once
 * its transaction has committed, before the route answers
 * (services/loadedGameSystems.ts): an imported package can be chosen at
 * once, a disabled one is no longer offered, an updated one checks sheets
 * by its new definition, and a removed one is held no more.
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { errorCode } from '../utils/errors';
import { toJson } from '../utils/prisma-json';
import { packageChanges, changesStoredCreatures, showsGmOnlyValues, type PackageChangeReport } from '../game-systems/packageChanges';
import { packageEntry } from '../game-systems/packageEntry';
import { readStoredPackage, readSystemPackage, type PackageIssue } from '../validators/systemPackage/read';
import type { SystemPackage } from '../validators/systemPackage/schema';
import { definitionChecksum } from '../validators/systemPackage/canonical';
import { NO_VALUES_MOVED, retireStoredSheets, type RetiredValueCounts, type SheetChange } from './retiredSheetValues';
import { PACKAGE_DESCRIPTION_MAX, PACKAGE_LABEL_MAX, PACKAGE_MAX_AUTHORS, SHEET_ID_MAX, SHEET_NAME_MAX } from '../validators/game-systems/sheetLimits';
import { cutText } from '../utils/cutText';
import { reloadAfterChange } from './loadedGameSystems';
import { WalkTimedOut, paceUntil, walkDeadline, type Pace } from './walkPace';
import {
  anythingOn, convertForRemoval, countRemoval, somethingOn, type ConvertedCampaign, type RemovalCounts,
} from './gameSystemRemoval';
import type { ConversionSource, ConvertedRecord } from '../game-systems/packageConversion';
import { provenOpenPartIds } from '../game-systems/gmOnlyMarks';

/** How many rows of each kind name a system. */
export interface GameSystemCounts {
  campaigns: number;
  characters: number;
  characterTemplates: number;
  creatures: number;
}

/** A system as the routes answer with it. Never its definition. */
export interface GameSystemRow {
  id: string;
  builtIn: boolean;
  enabled: boolean;
  /** Null for a system CozyVTT ships, as are the version and the checksum. */
  name: string | null;
  version: string | null;
  authors: string[];
  licenceName: string | null;
  description: string | null;
  checksum: string | null;
  /** The administrator who imported it; null for a system CozyVTT ships, and once that account is deleted. */
  importedBy: { id: string; displayName: string } | null;
  importedAt: Date;
  updatedAt: Date;
  counts: GameSystemCounts;
  /** The version of the definition its last update replaced, which a restore puts back; null before any update and for a system CozyVTT ships. */
  previousVersion: string | null;
}

/** A starting sheet of a package. */
export interface StartingSheet {
  key: string;
  name: string;
  description: string;
  data: Record<string, unknown>;
}

/** A package file that was read and accepted. */
export interface AcceptedPackage {
  definition: SystemPackage;
  checksum: string;
  startingSheets: StartingSheet[];
}

export type PackageFileResult = { ok: true; accepted: AcceptedPackage } | { ok: false; issues: PackageIssue[] };

/** A package the reader accepted, with its registry entry built and its starting sheets taken from it. */
function acceptedWith(definition: SystemPackage, checksum: string): PackageFileResult {
  const built = packageEntry(definition);
  if (!built.ok) return { ok: false, issues: built.issues };
  const startingSheets = built.entry.templates.all().map(({ key, name, description, data }) => ({ key, name, description, data }));
  return { ok: true, accepted: { definition, checksum, startingSheets } };
}

/**
 * A package file's bytes read (validators/systemPackage), and its registry
 * entry built, so that whatever is stored is a package the registry can
 * hold. Never throws.
 */
export function readPackageFile(bytes: Buffer): PackageFileResult {
  const read = readSystemPackage(bytes);
  if (!read.ok) return { ok: false, issues: read.issues };
  return acceptedWith(read.definition, read.checksum);
}

/**
 * A definition a row keeps (its previous one), read as a stored package is
 * and built into an entry as a file is; null when either refuses it.
 */
function acceptedStored(definition: Prisma.JsonValue | null): AcceptedPackage | null {
  if (definition === null) return null;
  const read = readStoredPackage(definition);
  if (!read.ok) return null;
  try {
    const result = acceptedWith(read.definition, definitionChecksum(read.definition));
    return result.ok ? result.accepted : null;
  } catch {
    return null;
  }
}

const ROW_SELECT = {
  id: true,
  builtIn: true,
  enabled: true,
  name: true,
  version: true,
  checksum: true,
  createdAt: true,
  updatedAt: true,
  importedBy: { select: { id: true, displayName: true } },
  _count: { select: { campaigns: true, characters: true, characterTemplates: true, creatureTemplates: true } },
} satisfies Prisma.InstalledGameSystemSelect;

type SelectedRow = Prisma.InstalledGameSystemGetPayload<{ select: typeof ROW_SELECT }>;

/** What a row's answer takes from its definitions. */
interface Described {
  authors: string[];
  licenceName: string | null;
  description: string | null;
  previousVersion: string | null;
}

const NOT_DESCRIBED: Described = { authors: [], licenceName: null, description: null, previousVersion: null };

/** What a row's answer takes from `definition`, the one it holds, and the version of the one before it. */
const describedBy = (definition: SystemPackage, previousVersion: string | null = null): Described => ({
  authors: definition.authors ?? [],
  licenceName: definition.licence.name,
  description: definition.description ?? null,
  previousVersion: cut(previousVersion, VERSION_SHOWN_MAX),
});

type Db = Prisma.TransactionClient;

/** The longest a row's version and checksum are answered: three numbers of five digits with dots, and a SHA-256 in hex. */
const VERSION_SHOWN_MAX = 20;
const CHECKSUM_SHOWN_MAX = 64;

const cut = (text: string | null, max: number): string | null => (text === null ? null : text.slice(0, max));

/**
 * The authors, licence name and description of each package, read from the
 * definition inside the database: a definition can be 1 MB, and a list
 * never loads one.
 *
 * A row may have been written by hand, so each value is held to its type
 * and to the format's limits where it is read, and nothing larger leaves
 * the database: authors are the first PACKAGE_MAX_AUTHORS texts of a list,
 * each cut to a label's length; the licence name and the description are
 * texts, cut to theirs. Anything of another type is answered as none. The
 * version of the previous definition is read the same way, cut to a
 * version's length.
 */
async function describedRows(db: Db, id?: string): Promise<Map<string, Described>> {
  const only = id === undefined ? Prisma.empty : Prisma.sql`AND "id" = ${id}`;
  const rows = await db.$queryRaw<{ id: string; authors: unknown; licenceName: unknown; description: unknown; previousVersion: unknown }[]>`
    SELECT "id",
           CASE WHEN jsonb_typeof("definition"->'authors') = 'array' THEN (
             SELECT jsonb_agg(left(author.value #>> '{}', ${PACKAGE_LABEL_MAX}) ORDER BY author.at)
             FROM (
               SELECT entry.value, entry.at
               FROM jsonb_array_elements("definition"->'authors') WITH ORDINALITY AS entry(value, at)
               WHERE jsonb_typeof(entry.value) = 'string'
               ORDER BY entry.at
               LIMIT ${PACKAGE_MAX_AUTHORS}
             ) AS author
           ) END AS "authors",
           CASE WHEN jsonb_typeof("definition"->'licence'->'name') = 'string'
             THEN left("definition"->'licence'->>'name', ${PACKAGE_LABEL_MAX}) END AS "licenceName",
           CASE WHEN jsonb_typeof("definition"->'description') = 'string'
             THEN left("definition"->>'description', ${PACKAGE_DESCRIPTION_MAX}) END AS "description",
           CASE WHEN jsonb_typeof("previousDefinition"->'version') = 'string'
             THEN left("previousDefinition"->>'version', ${VERSION_SHOWN_MAX}) END AS "previousVersion"
    FROM "InstalledGameSystem"
    WHERE "definition" IS NOT NULL ${only}`;
  const text = (value: unknown, max: number): string | null => (typeof value === 'string' ? value.slice(0, max) : null);
  return new Map(rows.map((row) => [row.id, {
    authors: Array.isArray(row.authors)
      ? row.authors.filter((author): author is string => typeof author === 'string').slice(0, PACKAGE_MAX_AUTHORS).map((author) => author.slice(0, PACKAGE_LABEL_MAX))
      : [],
    licenceName: text(row.licenceName, PACKAGE_LABEL_MAX),
    description: text(row.description, PACKAGE_DESCRIPTION_MAX),
    previousVersion: text(row.previousVersion, VERSION_SHOWN_MAX),
  }]));
}

function answerRow(row: SelectedRow, described: Described): GameSystemRow {
  return {
    id: row.id,
    builtIn: row.builtIn,
    enabled: row.enabled,
    name: cut(row.name, PACKAGE_LABEL_MAX),
    version: cut(row.version, VERSION_SHOWN_MAX),
    ...described,
    checksum: cut(row.checksum, CHECKSUM_SHOWN_MAX),
    importedBy: row.importedBy,
    importedAt: row.createdAt,
    updatedAt: row.updatedAt,
    counts: {
      campaigns: row._count.campaigns,
      characters: row._count.characters,
      characterTemplates: row._count.characterTemplates,
      creatures: row._count.creatureTemplates,
    },
  };
}

/** Every system: the ones CozyVTT ships first, then the packages, each group by id. */
export async function listGameSystems(): Promise<GameSystemRow[]> {
  const [rows, described] = await prisma.$transaction(async (tx) => [
    await tx.installedGameSystem.findMany({ select: ROW_SELECT, orderBy: [{ builtIn: 'desc' }, { id: 'asc' }] }),
    await describedRows(tx),
  ] as const);
  return rows.map((row) => answerRow(row, described.get(row.id) ?? NOT_DESCRIBED));
}

/** One row as the routes answer with it; `described` when the caller holds its definition. */
async function rowOf(db: Db, id: string, described?: Described): Promise<GameSystemRow | null> {
  const row = await db.installedGameSystem.findUnique({ where: { id }, select: ROW_SELECT });
  if (row === null) return null;
  return answerRow(row, described ?? (await describedRows(db, id)).get(id) ?? NOT_DESCRIBED);
}

/**
 * A stored definition as a package, or null when it is not one the reader
 * accepts: a row written by hand, or by a version whose format this one
 * does not read.
 */
function storedPackage(definition: Prisma.JsonValue | null): SystemPackage | null {
  if (definition === null) return null;
  // Read as the row holds it: its text written out again may be longer than a file may be.
  const read = readStoredPackage(definition);
  return read.ok ? read.definition : null;
}

/** How long an update, an enable or disable, or a removal waits for a system's row before it gives up. */
export const SYSTEM_LOCK_WAIT_MS = 3000;

const LOCK_RETRY_MS = 100;

const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Takes the row's lock for the rest of the transaction. A campaign,
 * character, template or creature that starts to name the system waits for
 * it, as does another update or removal.
 *
 * The other way about, a transaction still open that has made such a row
 * holds the lock off, and may for minutes (a campaign's import). The lock is
 * asked for without waiting, again and again for SYSTEM_LOCK_WAIT_MS, and
 * then given up as `busy`, so a route answers in a few seconds whatever
 * else is open. `gone` when there is no such row.
 */
async function lockSystem(tx: Db, id: string): Promise<'held' | 'gone' | 'busy'> {
  const until = Date.now() + SYSTEM_LOCK_WAIT_MS;
  for (;;) {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "InstalledGameSystem" WHERE "id" = ${id} FOR UPDATE SKIP LOCKED`;
    if (locked.length > 0) return 'held';
    // No row, or one something else holds: a plain read tells which.
    if ((await tx.installedGameSystem.count({ where: { id } })) === 0) return 'gone';
    if (Date.now() + LOCK_RETRY_MS > until) return 'busy';
    await pause(LOCK_RETRY_MS);
  }
}

/**
 * Whether a system of that id is installed, and whether CozyVTT ships it;
 * null when there is none. Read without a lock: a route answers an id that
 * is not installed, and a system CozyVTT ships, before it reads an upload
 * or waits for anything, and the row of a system CozyVTT ships is never
 * locked, so nothing made on one waits for these routes.
 */
export async function findGameSystem(id: string): Promise<{ builtIn: boolean } | null> {
  return prisma.installedGameSystem.findUnique({ where: { id }, select: { builtIn: true } });
}

/** What a route answers before it takes a lock: nothing to say (null), no such system, or one CozyVTT ships. */
async function unlockable(id: string): Promise<{ kind: 'notFound' } | { kind: 'builtIn' } | null> {
  const row = await findGameSystem(id);
  if (row === null) return { kind: 'notFound' };
  return row.builtIn ? { kind: 'builtIn' } : null;
}

/** The transaction of a route that waits for a system's lock: room for the wait, and for an update's reading of the installed package. */
const LOCKING_TRANSACTION = { maxWait: 10_000, timeout: SYSTEM_LOCK_WAIT_MS + 30_000 } as const;

/**
 * A change made holding a system's lock, in a transaction with room for the
 * wait and the work. One the database client ends for running past that
 * time (P2028, at its next query or when it would be kept) has written
 * nothing that stays, and is answered as `busy`, as a lock that could not
 * be taken is: the server had no time for it, and it can be asked again.
 */
async function changeHoldingLock<T>(change: (tx: Db) => Promise<T>): Promise<T | { kind: 'busy' }> {
  try {
    return await prisma.$transaction(change, LOCKING_TRANSACTION);
  } catch (error) {
    if (errorCode(error) === 'P2028') return { kind: 'busy' };
    throw error;
  }
}

/**
 * What an update is held back by: the characters and character templates on
 * a system, the rows that hold a sheet of it; and the creatures kept with a
 * stat block labelled with it, wherever they are kept (creature templates,
 * those whose row names it among them, token templates and tokens), which
 * the table reads as its creatures (statBlockEntry in game-systems/registry.ts).
 * The creatures are counted only for an update that would change what one
 * stores, or whose changes cannot be worked out; null otherwise.
 */
export interface StoredOnSystem {
  characters: number;
  characterTemplates: number;
  creatures: number | null;
  tokenTemplates: number | null;
  creatureTokens: number | null;
}

const NOT_COUNTED = { creatures: null, tokenTemplates: null, creatureTokens: null } as const;

/** What is on the system, the creatures counted only when `changes` would alter what one stores (or is null). */
async function storedOnSystem(db: Db, id: string, changes: PackageChangeReport | null): Promise<StoredOnSystem> {
  const characters = await db.character.count({ where: { gameSystem: id } });
  const characterTemplates = await db.characterTemplate.count({ where: { gameSystem: id } });
  if (changes !== null && !changesStoredCreatures(changes)) return { characters, characterTemplates, ...NOT_COUNTED };
  const labelled = { statBlock: { path: ['gameSystem'], equals: id } };
  return {
    characters,
    characterTemplates,
    creatures: await db.creatureTemplate.count({ where: { OR: [{ gameSystem: id }, labelled] } }),
    tokenTemplates: await db.tokenTemplate.count({ where: labelled }),
    creatureTokens: await creatureTokenCount(db, id),
  };
}

/**
 * How many tokens, on any map, carry a stat block labelled with the system.
 * A map's tokens are one JSONB list, so they are counted by the database and
 * never read into the server: a map whose list holds no such token is passed
 * over by a containment test, and only the lists that do are walked, each of
 * at most MAP_LIMITS.maxTokens tokens. Every map is looked at, since a
 * stat block stored before stat blocks were held to their campaign's own
 * package (services/statBlockInCampaign.ts) may name it in a campaign on
 * another system: the administrator's update pays for one pass over the maps' tokens, and only
 * when the update would change what a creature stores. An update holding
 * the system's lock gives up after its transaction's time (changeHoldingLock).
 */
async function creatureTokenCount(db: Db, id: string): Promise<number> {
  const labelled = JSON.stringify([{ statBlock: { gameSystem: id } }]);
  const rows = await db.$queryRaw<{ count: bigint }[]>`
    SELECT COALESCE(SUM(
      (SELECT COUNT(*) FROM jsonb_array_elements(m."tokens") AS token WHERE token -> 'statBlock' ->> 'gameSystem' = ${id})
    ), 0)::bigint AS count
    FROM "Map" m
    WHERE jsonb_typeof(m."tokens") = 'array'
      AND m."tokens" @> ${labelled}::jsonb`;
  return Number(rows[0]?.count ?? 0);
}

/** How many of the creatures an update is refused for the refusal names (CreaturePlace). */
export const CREATURE_PLACES_LISTED = 20;

/**
 * Where one of the creatures an update is refused for is kept: a creature
 * template, a token template or a token on a map, by its name, its
 * campaign by id and name (null for a creature of no campaign), and a
 * token's map by id and name (null for anything else).
 */
export interface CreaturePlace {
  kind: 'creature' | 'tokenTemplate' | 'token';
  name: string;
  campaign: { id: string; name: string } | null;
  map: { id: string; name: string } | null;
}

/**
 * Where the first CREATURE_PLACES_LISTED of the creatures storedOnSystem
 * counts are: the creature templates, then the token templates, then the
 * tokens, each by campaign name; a map's tokens in their order on it.
 */
async function creaturePlaces(db: Db, id: string): Promise<CreaturePlace[]> {
  const labelled = { statBlock: { path: ['gameSystem'], equals: id } };
  const order = [{ campaign: { name: 'asc' as const } }, { name: 'asc' as const }, { id: 'asc' as const }];
  const select = { name: true, campaign: { select: { id: true, name: true } } } as const;
  const creatures = await db.creatureTemplate.findMany({ where: { OR: [{ gameSystem: id }, labelled] }, select, orderBy: order, take: CREATURE_PLACES_LISTED });
  const templates = await db.tokenTemplate.findMany({ where: labelled, select, orderBy: order, take: CREATURE_PLACES_LISTED - creatures.length });
  const room = CREATURE_PLACES_LISTED - creatures.length - templates.length;
  const containing = JSON.stringify([{ statBlock: { gameSystem: id } }]);
  const tokens = room === 0 ? [] : await db.$queryRaw<{ name: unknown; campaignId: string; campaignName: string; mapId: string; mapName: string }[]>`
    SELECT token.value ->> 'name' AS name, c."id" AS "campaignId", c."name" AS "campaignName", m."id" AS "mapId", m."name" AS "mapName"
    FROM "Map" m
    JOIN "Campaign" c ON c."id" = m."campaignId"
    CROSS JOIN LATERAL jsonb_array_elements(m."tokens") WITH ORDINALITY AS token(value, at)
    WHERE jsonb_typeof(m."tokens") = 'array'
      AND m."tokens" @> ${containing}::jsonb
      AND token.value -> 'statBlock' ->> 'gameSystem' = ${id}
    ORDER BY c."name", m."name", m."id", token.at
    LIMIT ${room}`;
  return [
    ...creatures.map((row): CreaturePlace => ({ kind: 'creature', name: row.name, campaign: row.campaign, map: null })),
    ...templates.map((row): CreaturePlace => ({ kind: 'tokenTemplate', name: row.name, campaign: row.campaign, map: null })),
    ...tokens.map((row): CreaturePlace => ({
      kind: 'token', name: typeof row.name === 'string' ? row.name : '', campaign: { id: row.campaignId, name: row.campaignName }, map: { id: row.mapId, name: row.mapName },
    })),
  ];
}

/** What a file would change for an installed system of its id. `changes` is null when the installed package cannot be read. */
export interface InstalledComparison {
  version: string | null;
  checksum: string | null;
  enabled: boolean;
  changes: PackageChangeReport | null;
  characters: number;
  characterTemplates: number;
  creatures: number | null;
  tokenTemplates: number | null;
  creatureTokens: number | null;
  /** What the update would do to the values the characters and character templates on the system hold; null when the installed package cannot be read. */
  retiredValues: RetiredValueCounts | null;
  /** Whether an update with this file would be refused as things stand. */
  updateRefused: boolean;
  /** Why it would be, as the refusal's message says; null when it would not. */
  refusal: UpdateRefusal | null;
}

const NO_CHANGES = (): PackageChangeReport => ({
  added: [], removed: [], changed: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] },
});

/**
 * Why an update is refused: it would let everyone read a part only the GM
 * reads now, alter what a creature stores, or move values into a sheet's
 * record past its limit.
 */
export type UpdateRefusal = 'gmOnly' | 'creatures' | 'retiredFull';

/**
 * What an update is compared against: the report of what it changes, or,
 * where the installed package cannot be read, the parts its stored
 * definition proves open (`openBefore`, game-systems/gmOnlyMarks.ts).
 */
type Compared = { changes: PackageChangeReport } | { changes: null; openBefore: ReadonlySet<string> };

/**
 * Why an update is held back while that much is on the system; null when
 * it is not. `retired` is what it does to the sheets' values, once worked
 * out. Where the installed package cannot be read, nothing compares the
 * two: every value nothing proves open leaves as the GM's
 * (retireForDefinition), so no part is opened to anyone, and a creature's
 * values are read by the new version as a creature saved during an update
 * is.
 */
function heldBack(compared: Compared, stored: StoredOnSystem, retired: RetiredValueCounts | null = null): UpdateRefusal | null {
  const sheets = stored.characters + stored.characterTemplates > 0;
  const creatures = (stored.creatures ?? 0) + (stored.tokenTemplates ?? 0) + (stored.creatureTokens ?? 0) > 0;
  if (compared.changes !== null) {
    if (sheets && showsGmOnlyValues(compared.changes)) return 'gmOnly';
    if (creatures && changesStoredCreatures(compared.changes)) return 'creatures';
  }
  if (retired !== null && retired.overLimit > 0) return 'retiredFull';
  return null;
}

/** What `next` is compared against for the installed row's stored definition. */
function comparedWith(definition: Prisma.JsonValue | null, stored: SystemPackage | null, next: SystemPackage): Compared {
  return stored === null ? { changes: null, openBefore: provenOpenPartIds(definition) } : { changes: packageChanges(stored, next) };
}

/**
 * The change from the installed row's definition (`stored`, null where it
 * cannot be read) to `next`, as each sheet is brought to it.
 */
function sheetChange(row: { version: string | null }, stored: SystemPackage | null, compared: Compared, next: SystemPackage, retiredAt: string): SheetChange {
  return {
    before: stored,
    beforeVersion: stored?.version ?? cutText(row.version ?? '', SHEET_ID_MAX),
    ...(compared.changes === null ? { openBefore: compared.openBefore } : {}),
    after: next,
    retiredAt,
  };
}

/**
 * What a change from the installed definition to `next` does to the sheets
 * on the system, read only; none where nothing on the system holds a sheet.
 */
async function retiredValuesOf(db: Db, id: string, change: SheetChange, onSystem: StoredOnSystem, pace: Pace): Promise<RetiredValueCounts> {
  if (onSystem.characters + onSystem.characterTemplates === 0) return NO_VALUES_MOVED();
  return retireStoredSheets(db, id, change, false, pace);
}

/**
 * The transaction a preview reads in: one reading of the database, given
 * the time an update is given, its lock waits bounded as an update's, and
 * its walk stopped at the transaction's end (`timedOut`).
 */
async function readingAsOfNow<T>(read: (tx: Db, pace: Pace) => Promise<T>): Promise<T | 'timedOut'> {
  try {
    return await prisma.$transaction(async (tx) => {
      const pace = paceUntil(walkDeadline(REPLACING_TRANSACTION.timeout));
      await boundLockWaits(tx);
      return read(tx, pace);
    }, { ...REPLACING_TRANSACTION, isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  } catch (error) {
    if (error instanceof WalkTimedOut || ranOutOfTime(error) || lockWaitRanOut(error)) return 'timedOut';
    throw error;
  }
}

/**
 * What installing `accepted` would meet: nothing of its id (null), a system
 * CozyVTT ships (`builtIn`), or an installed package and what the file would
 * change of it, worked out by going through every sheet on it as an update
 * would (readingAsOfNow); `timedOut` when that runs past its time. Writes
 * nothing.
 */
export async function compareWithInstalled(accepted: AcceptedPackage): Promise<InstalledComparison | 'builtIn' | 'timedOut' | null> {
  const id = accepted.definition.id;
  return readingAsOfNow(async (tx, pace): Promise<InstalledComparison | 'builtIn' | null> => {
    const row = await tx.installedGameSystem.findUnique({
      where: { id },
      select: { builtIn: true, enabled: true, version: true, checksum: true, definition: true },
    });
    if (row === null) return null;
    if (row.builtIn) return 'builtIn';
    if (row.checksum === accepted.checksum) {
      const onSystem = await storedOnSystem(tx, id, NO_CHANGES());
      return { version: row.version, checksum: row.checksum, enabled: row.enabled, changes: NO_CHANGES(), ...onSystem, retiredValues: NO_VALUES_MOVED(), updateRefused: false, refusal: null };
    }
    const stored = storedPackage(row.definition);
    const compared = comparedWith(row.definition, stored, accepted.definition);
    const onSystem = await storedOnSystem(tx, id, compared.changes);
    const retiredValues = await retiredValuesOf(tx, id, sheetChange(row, stored, compared, accepted.definition, new Date().toISOString()), onSystem, pace);
    const refusal = heldBack(compared, onSystem, retiredValues);
    return { version: row.version, checksum: row.checksum, enabled: row.enabled, changes: compared.changes, ...onSystem, retiredValues, updateRefused: refusal !== null, refusal };
  });
}

/** The version a stored definition gives, as the list reads it; null where it gives none. */
function previousVersionOf(definition: Prisma.JsonValue | null): string | null {
  if (typeof definition !== 'object' || definition === null || Array.isArray(definition)) return null;
  const version = definition.version;
  return typeof version === 'string' ? version : null;
}

/** Why the previous definition of a package cannot be restored: it has none, or the one it keeps cannot be read. */
export type RestoreRefusal = { kind: 'noPrevious' } | { kind: 'previousUnreadable' };

/**
 * The definition an installed package's last update replaced, as a file
 * read for an update: what restoring it would install. `builtIn` for a
 * system CozyVTT ships, null for an id not installed.
 */
export async function previousOf(id: string): Promise<AcceptedPackage | RestoreRefusal | { kind: 'builtIn' } | null> {
  const row = await prisma.installedGameSystem.findUnique({ where: { id }, select: { builtIn: true, previousDefinition: true } });
  if (row === null) return null;
  if (row.builtIn) return { kind: 'builtIn' };
  return previousIn(id, row.previousDefinition);
}

function previousIn(id: string, previous: Prisma.JsonValue | null): AcceptedPackage | RestoreRefusal {
  if (previous === null) return { kind: 'noPrevious' };
  const accepted = acceptedStored(previous);
  return accepted === null || accepted.definition.id !== id ? { kind: 'previousUnreadable' } : accepted;
}

export type ImportOutcome =
  | { kind: 'imported'; row: GameSystemRow }
  /** A package of that id is installed. */
  | { kind: 'installed' }
  | { kind: 'builtIn' };

/** Stores a package under its id. Of two imports of one id at once, the database lets one through. */
export async function importGameSystem(accepted: AcceptedPackage, adminId: string): Promise<ImportOutcome> {
  const { definition, checksum } = accepted;
  const existing = await prisma.installedGameSystem.findUnique({ where: { id: definition.id }, select: { builtIn: true } });
  if (existing !== null) return { kind: existing.builtIn ? 'builtIn' : 'installed' };
  const row = await prisma.$transaction(async (tx) => {
    // Written so that an id already there is passed over and counted, with no
    // error raised: another import of the id that came first is an ordinary
    // refusal, and the primary key still lets one of the two through.
    const written = await tx.installedGameSystem.createMany({
      data: [{ id: definition.id, name: definition.name, version: definition.version, definition: toJson(definition), checksum, importedById: adminId }],
      skipDuplicates: true,
    });
    return written.count === 0 ? null : rowOf(tx, definition.id, describedBy(definition));
  });
  if (row === null) return { kind: 'installed' };
  await reloadAfterChange(definition.id);
  return { kind: 'imported', row };
}

/** The version and checksum a log entry names a package by. */
export interface PackageVersion {
  version: string | null;
  checksum: string | null;
}

export type UpdateOutcome =
  | { kind: 'notFound' }
  | { kind: 'builtIn' }
  | { kind: 'busy' }
  /** The transaction ran past its time (REPLACING_TRANSACTION); nothing it wrote was kept. */
  | { kind: 'timedOut' }
  /** The file is the package already installed; nothing was written. */
  | ({ kind: 'unchanged'; row: GameSystemRow; changes: PackageChangeReport; retiredValues: RetiredValueCounts } & StoredOnSystem)
  /**
   * Something on the system holds the update back (heldBack), or the
   * installed package cannot be compared. `creaturePlaces` says where the
   * first of the creatures are when it is they that hold it back, and is
   * empty otherwise.
   */
  | ({ kind: 'refused'; reason: UpdateRefusal; changes: PackageChangeReport | null; retiredValues: RetiredValueCounts | null; creaturePlaces: CreaturePlace[] } & StoredOnSystem)
  | ({ kind: 'updated'; row: GameSystemRow; previous: PackageVersion; changes: PackageChangeReport | null; retiredValues: RetiredValueCounts } & StoredOnSystem);

/**
 * The longest the bundled nginx waits for an answer under /api/
 * (`proxy_read_timeout 60s` in nginx/locations.conf). An administrator's
 * change ends well inside it, so the page is answered and never shows a
 * proxy error while the change carries on and is made
 * (keepInStep.test.ts holds the two together).
 */
export const BUNDLED_PROXY_ANSWER_MS = 60_000;

/**
 * The transaction of an update, a restore or a removal of a package: room
 * for the lock's wait, the reading of the installed package and bringing
 * every sheet on the system to the new definition, or converting everything
 * on it. With the wait for a connection, and a statement still waiting on
 * a lock at its end (REPLACING_LOCK_WAIT_MS), it ends 10 seconds inside
 * BUNDLED_PROXY_ANSWER_MS, so the page is told of a change that ran out of
 * time (`timedOut`, nothing kept) and never of a proxy error while it
 * commits. 5,000 characters, every one with values moved, took about 5.5 s
 * on a developer's machine, about 1.2 ms each, so some 30,000 fit; the
 * tests hold 5,000 under a third of the time for an update
 * (packageUpdateManySheets.e2e.test.ts) and under half for a removal
 * (gameSystemRemovalTiming.e2e.test.ts). A sheet made on the package waits
 * for it only as long as it runs.
 */
export const REPLACING_TRANSACTION = { maxWait: 5_000, timeout: 40_000 } as const;

/**
 * The longest one statement of an update, a restore or a removal waits for
 * a lock something else holds (a character a save is writing, a map's
 * tokens). The database client ends a transaction past its time only at its
 * next statement, so a statement still waiting then would carry the request
 * past the proxy; with this bound the whole request ends within
 * REPLACING_TRANSACTION and one more wait (keepInStep.test.ts holds the sum
 * inside BUNDLED_PROXY_ANSWER_MS). A wait that runs out ends the change as
 * one something being saved holds back (`busy`), nothing kept: another
 * save held the row, and the change can be asked again in a moment.
 */
export const REPLACING_LOCK_WAIT_MS = 5_000;

/**
 * The most reading and checking an uploaded package takes, before an
 * update's or a preview's transaction starts: the largest files take up to
 * about 3.3 s with every core busy (adminGameSystems.e2e.test.ts holds a
 * preview of one under it).
 */
export const PACKAGE_FILE_READ_MS = 5_000;

/**
 * The transaction of the count of who holds the most on a package
 * (heaviestAccountsOn), after a change ran out of time and before its answer
 * is sent: a short wait for a connection, and its one statement ended by the
 * database at HEAVIEST_ACCOUNTS_QUERY_MS.
 */
export const HEAVIEST_ACCOUNTS_QUERY_MS = 2_000;
export const HEAVIEST_ACCOUNTS_TRANSACTION = { maxWait: 500, timeout: HEAVIEST_ACCOUNTS_QUERY_MS + 500 } as const;

/** How many accounts a timeout's answer names. */
export const HEAVIEST_ACCOUNTS_LISTED = 10;

/** An account holding characters or character templates on a package: how many, and their stored size in bytes. */
export interface HeavyAccount {
  displayName: string;
  email: string;
  sheets: number;
  bytes: number;
}

/**
 * The accounts that hold the most on the package `id`, by the stored size of
 * their characters and the templates they made, the largest first: whom an
 * administrator can ask to trim or delete sheets when a change to the
 * package runs out of time. One query, in a transaction of its own given
 * HEAVIEST_ACCOUNTS_QUERY_MS; null when it cannot be answered in that time.
 * For the administrator's routes alone: it names accounts by their email.
 */
export async function heaviestAccountsOn(id: string): Promise<HeavyAccount[] | null> {
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = '${HEAVIEST_ACCOUNTS_QUERY_MS}ms'`);
      const rows = await tx.$queryRaw<{ displayName: string; email: string; sheets: bigint; bytes: bigint }[]>`
        SELECT u."displayName", u."email", SUM(held.sheets)::bigint AS sheets, SUM(held.bytes)::bigint AS bytes
        FROM (
          SELECT "userId" AS owner, COUNT(*) AS sheets, COALESCE(SUM(pg_column_size("data")), 0) AS bytes
            FROM "Character" WHERE "gameSystem" = ${id} GROUP BY "userId"
          UNION ALL
          SELECT "createdById" AS owner, COUNT(*) AS sheets, COALESCE(SUM(pg_column_size("data")), 0) AS bytes
            FROM "CharacterTemplate" WHERE "gameSystem" = ${id} AND "createdById" IS NOT NULL GROUP BY "createdById"
        ) AS held
        JOIN "User" u ON u."id" = held.owner
        GROUP BY u."id", u."displayName", u."email"
        ORDER BY bytes DESC, u."id"
        LIMIT ${HEAVIEST_ACCOUNTS_LISTED}`;
      return rows.map((row) => ({ displayName: row.displayName, email: row.email, sheets: Number(row.sheets), bytes: Number(row.bytes) }));
    }, HEAVIEST_ACCOUNTS_TRANSACTION);
  } catch {
    return null;
  }
}

/** Bounds every lock wait of the transaction `tx` to REPLACING_LOCK_WAIT_MS, for the rest of it. */
async function boundLockWaits(tx: Db): Promise<void> {
  await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${REPLACING_LOCK_WAIT_MS}ms'`);
}

/** Whether `error` is the database's refusal of a lock wait that ran past lock_timeout (SQLSTATE 55P03). */
function lockWaitRanOut(error: unknown): boolean {
  const seen = new Set<unknown>();
  const look = (value: unknown, depth: number): boolean => {
    if (depth > 6 || typeof value !== 'object' || value === null || seen.has(value)) return false;
    seen.add(value);
    const fields = value as Record<string, unknown>;
    if (fields.code === '55P03' || fields.originalCode === '55P03') return true;
    if (typeof fields.message === 'string' && /\b55P03\b|lock timeout/i.test(fields.message)) return true;
    return look(fields.meta, depth + 1) || look(fields.cause, depth + 1) || look(fields.driverAdapterError, depth + 1);
  };
  return look(error, 0);
}

/** Whether the database client ended a change for running past its time (P2028). Nothing it wrote was kept. */
const ranOutOfTime = (error: unknown): boolean => errorCode(error) === 'P2028';

/** Thrown inside the transaction to undo what it wrote when a sheet's record would grow past its limit. */
class RetiredFull extends Error {
  constructor(readonly refused: Extract<UpdateOutcome, { kind: 'refused' }>) {
    super('A sheet on the game system keeps as many values no longer on the sheet as it can');
  }
}

/** The row an update or a restore replaces, as `choose` sees it. */
interface ReplacedRow {
  definition: Prisma.JsonValue | null;
  previousDefinition: Prisma.JsonValue | null;
}

/**
 * Replaces the installed package of `id` with what `choose` takes from its
 * row, read under the row's lock, and keeps the replaced definition as the
 * previous one. Every character and character template on the system is
 * brought to the new definition in the same transaction, so either all of
 * it is kept or none.
 */
async function replaceDefinition(id: string, choose: (row: ReplacedRow) => AcceptedPackage | RestoreRefusal): Promise<UpdateOutcome | RestoreRefusal> {
  const refused = await unlockable(id);
  if (refused !== null) return refused;
  const retiredAt = new Date().toISOString();
  try {
    const outcome = await prisma.$transaction(async (tx): Promise<UpdateOutcome | RestoreRefusal> => {
      const pace = paceUntil(walkDeadline(REPLACING_TRANSACTION.timeout));
      await boundLockWaits(tx);
      const lock = await lockSystem(tx, id);
      if (lock !== 'held') return { kind: lock === 'gone' ? 'notFound' : 'busy' };
      const row = await tx.installedGameSystem.findUniqueOrThrow({
        where: { id },
        select: { builtIn: true, version: true, checksum: true, definition: true, previousDefinition: true },
      });
      if (row.builtIn) return { kind: 'builtIn' };
      const chosen = choose(row);
      if ('kind' in chosen) return chosen;
      const { definition, checksum } = chosen;

      // The file already installed, by its checksum: nothing of the stored definition is needed to say so.
      if (row.checksum === checksum) {
        const unchanged = await rowOf(tx, id, describedBy(definition, previousVersionOf(row.previousDefinition)));
        if (unchanged !== null) {
          return { kind: 'unchanged', row: unchanged, changes: NO_CHANGES(), ...(await storedOnSystem(tx, id, NO_CHANGES())), retiredValues: NO_VALUES_MOVED() };
        }
      }
      // An installed package that cannot be read is compared with nothing: each value the new one has no place for leaves under its key.
      const stored = storedPackage(row.definition);
      const compared = comparedWith(row.definition, stored, definition);
      const { changes } = compared;
      const onSystem = await storedOnSystem(tx, id, changes);
      const reason = heldBack(compared, onSystem);
      if (reason !== null) {
        const creaturePlacesFound = reason === 'creatures' ? await creaturePlaces(tx, id) : [];
        return { kind: 'refused', reason, changes, ...onSystem, retiredValues: null, creaturePlaces: creaturePlacesFound };
      }

      const retiredValues = await retireStoredSheets(tx, id, sheetChange(row, stored, compared, definition, retiredAt), true, pace);
      if (heldBack(compared, onSystem, retiredValues) === 'retiredFull') {
        throw new RetiredFull({ kind: 'refused', reason: 'retiredFull', changes, ...onSystem, retiredValues, creaturePlaces: [] });
      }

      await tx.installedGameSystem.update({
        where: { id },
        data: {
          name: definition.name,
          version: definition.version,
          definition: toJson(definition),
          checksum,
          previousDefinition: row.definition === null ? Prisma.JsonNull : toJson(row.definition),
        },
      });
      // The definition replaced is the previous one now.
      const updated = await rowOf(tx, id, describedBy(definition, previousVersionOf(row.definition)));
      if (updated === null) throw new Error('The updated game system has no row');
      return { kind: 'updated', row: updated, previous: { version: row.version, checksum: row.checksum }, changes, ...onSystem, retiredValues };
    }, REPLACING_TRANSACTION);
    if (outcome.kind === 'updated') await reloadAfterChange(id);
    return outcome;
  } catch (error) {
    if (error instanceof RetiredFull) return error.refused;
    if (lockWaitRanOut(error)) return { kind: 'busy' };
    if (error instanceof WalkTimedOut || ranOutOfTime(error)) return { kind: 'timedOut' };
    throw error;
  }
}

/**
 * Replaces the installed package of `id` with `accepted`, which the caller
 * has checked is of that id, and keeps the replaced definition as the
 * previous one.
 */
export async function updateGameSystem(id: string, accepted: AcceptedPackage): Promise<UpdateOutcome> {
  const outcome = await replaceDefinition(id, () => accepted);
  // Taking the file given, an update meets no refusal of a restore's.
  if (outcome.kind === 'noPrevious' || outcome.kind === 'previousUnreadable') throw new Error('An update has its file');
  return outcome;
}

/**
 * Puts back the definition the last update of `id` replaced, as an update
 * to it, and keeps the one it replaces as the previous one: a second
 * restore goes forward again.
 */
export async function restoreGameSystem(id: string): Promise<UpdateOutcome | RestoreRefusal> {
  return replaceDefinition(id, (row) => previousIn(id, row.previousDefinition));
}

export type EnableOutcome =
  | { kind: 'notFound' }
  | { kind: 'builtIn' }
  | { kind: 'busy' }
  /** `changed` is false when the package was already as asked. */
  | { kind: 'set'; row: GameSystemRow; changed: boolean };

/**
 * Sets a package's `enabled`. A disabled package is left out of what a new
 * campaign, character or template may choose and of the list people are
 * offered; everything already on it works as before. Nothing else of the
 * row, and nothing on the system, is touched.
 */
export async function setGameSystemEnabled(id: string, enabled: boolean): Promise<EnableOutcome> {
  const refused = await unlockable(id);
  if (refused !== null) return refused;
  const outcome = await changeHoldingLock(async (tx): Promise<EnableOutcome> => {
    const lock = await lockSystem(tx, id);
    if (lock !== 'held') return { kind: lock === 'gone' ? 'notFound' : 'busy' };
    const row = await tx.installedGameSystem.findUniqueOrThrow({ where: { id }, select: { builtIn: true, enabled: true } });
    if (row.builtIn) return { kind: 'builtIn' };
    const changed = row.enabled !== enabled;
    if (changed) await tx.installedGameSystem.update({ where: { id }, data: { enabled } });
    const answer = await rowOf(tx, id);
    if (answer === null) throw new Error('The game system has no row');
    return { kind: 'set', row: answer, changed };
  });
  if (outcome.kind === 'set' && outcome.changed) await reloadAfterChange(id);
  return outcome;
}

/** The ids of the campaigns on the system `id`, whose open pages are told when its package changes. */
export async function campaignsOn(id: string): Promise<string[]> {
  return (await prisma.campaign.findMany({ where: { gameSystem: id }, select: { id: true } })).map((campaign) => campaign.id);
}

/** What is on a package and what removing it would do, or null for a package that is not installed or that CozyVTT ships. */
export interface RemovalPreview {
  counts: RemovalCounts;
  /** Something is on the package, so removing it converts what is on it and needs its id to confirm (anythingOn). */
  inUse: boolean;
  /**
   * The stored package cannot be read, so what is on it is converted by the
   * sheets and stat blocks alone: each value under its stored key, every
   * value of a character in a campaign to the GM's notes.
   */
  unreadable: boolean;
}

/**
 * A stored definition as what a removal converts by: the package and its
 * formulas, read; or, where it cannot be read, the sheets alone and the
 * parts it still marks for the GM (UnreadSource in
 * game-systems/packageConversion.ts).
 */
function removalSource(definition: Prisma.JsonValue | null): ConversionSource {
  const stored = storedPackage(definition);
  const built = stored === null ? null : packageEntry(stored);
  return built?.ok === true ? { definition: built.entry.definition, sheet: built.entry.sheet } : { definition: null, openIds: provenOpenPartIds(definition) };
}

/**
 * The record a sheet converted from the package `id` holds: the package's
 * name and version, as its row has them, each within what the record keeps
 * (flexibleConversionRecordSchema); and when.
 */
function conversionRecord(id: string, row: { name: string | null; version: string | null }, at: Date): ConvertedRecord {
  return { gameSystem: id, name: cutText(row.name ?? id, SHEET_NAME_MAX), version: cutText(row.version ?? '', SHEET_ID_MAX), convertedAt: at.toISOString() };
}

/**
 * What is on the package and what removing it would do, counted in one
 * reading of the database, as the removal would convert it now. Writes
 * nothing and takes no lock.
 */
export async function previewRemoval(id: string): Promise<RemovalPreview | 'timedOut' | null> {
  return readingAsOfNow(async (tx, pace): Promise<RemovalPreview | null> => {
    const row = await tx.installedGameSystem.findUnique({ where: { id }, select: { builtIn: true, name: true, version: true, definition: true } });
    if (row === null || row.builtIn) return null;
    const source = removalSource(row.definition);
    const counts = await countRemoval(tx, id, source, conversionRecord(id, row, new Date()), pace);
    return { counts, inUse: anythingOn(counts), unreadable: source.definition === null };
  });
}

export type RemoveOutcome =
  | { kind: 'notFound' }
  | { kind: 'builtIn' }
  | { kind: 'busy' }
  /** Something is on the package, and no conversion was asked for. */
  | { kind: 'inUse'; counts: RemovalCounts }
  /** The conversion ran past its time (REPLACING_TRANSACTION): nothing was changed. */
  | { kind: 'timedOut' }
  /** Nothing was on it. */
  | { kind: 'removed'; removed: PackageVersion }
  | { kind: 'converted'; removed: PackageVersion; counts: RemovalCounts; campaigns: ConvertedCampaign[] };

/**
 * Removes a package. One nothing is on goes as it always has. One that
 * something is on is converted first when `convert` (the administrator has
 * confirmed with its id, which the route checks), in the same transaction
 * under the row's lock (services/gameSystemRemoval.ts); without it, the
 * answer is what is on it. A failure or a timeout part-way undoes
 * everything.
 */
export async function removeGameSystem(id: string, convert: boolean): Promise<RemoveOutcome> {
  const refused = await unlockable(id);
  if (refused !== null) return refused;
  try {
    const outcome = await prisma.$transaction(async (tx): Promise<RemoveOutcome> => {
      const pace = paceUntil(walkDeadline(REPLACING_TRANSACTION.timeout));
      await boundLockWaits(tx);
      const lock = await lockSystem(tx, id);
      if (lock !== 'held') return { kind: lock === 'gone' ? 'notFound' : 'busy' };
      const row = await tx.installedGameSystem.findUniqueOrThrow({ where: { id }, select: { builtIn: true, name: true, version: true, checksum: true, definition: true } });
      if (row.builtIn) return { kind: 'builtIn' };
      const removed = { version: row.version, checksum: row.checksum };
      if (!(await somethingOn(tx, id))) {
        await tx.installedGameSystem.delete({ where: { id } });
        return { kind: 'removed', removed };
      }
      const source = removalSource(row.definition);
      const record = conversionRecord(id, row, new Date());
      if (!convert) return { kind: 'inUse', counts: await countRemoval(tx, id, source, record, pace) };
      const { counts, campaigns } = await convertForRemoval(tx, id, source, record, pace);
      await tx.installedGameSystem.delete({ where: { id } });
      return { kind: 'converted', removed, counts, campaigns };
    }, REPLACING_TRANSACTION);
    if (outcome.kind === 'removed' || outcome.kind === 'converted') await reloadAfterChange(id);
    return outcome;
  } catch (error) {
    // Out of time, or a lock wait past its bound: nothing it wrote stays.
    if (lockWaitRanOut(error)) return { kind: 'busy' };
    if (error instanceof WalkTimedOut || ranOutOfTime(error)) return { kind: convert ? 'timedOut' : 'busy' };
    // The database's own refusal, should a row have come to name the system all the same: answered at once, as
    // something being saved is, with no second walk to count it, which could take the request past the proxy.
    if (errorCode(error) === 'P2003') return { kind: 'busy' };
    throw error;
  }
}
