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
 * Sheets are never rewritten here. An update that would drop or refuse a
 * value some stored sheet may hold (game-systems/packageChanges.ts) is
 * refused while a character or a character template is on the system, and
 * a system is removed only when nothing names it. Each decision is made
 * holding the row's lock, which a row that starts to name the system waits
 * for, so nothing comes to name it between the count and the write.
 *
 * Nothing here adds a system to the registry: a campaign or a character
 * cannot choose an imported package yet.
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { errorCode } from '../utils/errors';
import { toJson } from '../utils/prisma-json';
import { packageChanges, changesStoredSheets, type PackageChangeReport } from '../game-systems/packageChanges';
import { packageEntry } from '../game-systems/packageEntry';
import { readStoredPackage, readSystemPackage, type PackageIssue } from '../validators/systemPackage/read';
import type { SystemPackage } from '../validators/systemPackage/schema';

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

/**
 * A package file's bytes read (validators/systemPackage), and its registry
 * entry built, so that whatever is stored is a package the registry can
 * hold. Never throws.
 */
export function readPackageFile(bytes: Buffer): PackageFileResult {
  const read = readSystemPackage(bytes);
  if (!read.ok) return { ok: false, issues: read.issues };
  const built = packageEntry(read.definition);
  if (!built.ok) return { ok: false, issues: built.issues };
  const startingSheets = built.entry.templates.all().map(({ key, name, description, data }) => ({ key, name, description, data }));
  return { ok: true, accepted: { definition: read.definition, checksum: read.checksum, startingSheets } };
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

/** What a row's answer takes from its definition. */
interface Described {
  authors: string[];
  licenceName: string | null;
  description: string | null;
}

const NOT_DESCRIBED: Described = { authors: [], licenceName: null, description: null };

const describedBy = (definition: SystemPackage): Described => ({
  authors: definition.authors ?? [],
  licenceName: definition.licence.name,
  description: definition.description ?? null,
});

type Db = Prisma.TransactionClient;

/**
 * The authors, licence name and description of each package, read from the
 * definition inside the database: a definition can be 1 MB, and a list
 * never loads one.
 */
async function describedRows(db: Db, id?: string): Promise<Map<string, Described>> {
  const only = id === undefined ? Prisma.empty : Prisma.sql`AND "id" = ${id}`;
  const rows = await db.$queryRaw<{ id: string; authors: unknown; licenceName: unknown; description: unknown }[]>`
    SELECT "id",
           "definition"->'authors' AS "authors",
           "definition"->'licence'->>'name' AS "licenceName",
           "definition"->>'description' AS "description"
    FROM "InstalledGameSystem"
    WHERE "definition" IS NOT NULL ${only}`;
  return new Map(rows.map((row) => [row.id, {
    authors: Array.isArray(row.authors) ? row.authors.filter((author): author is string => typeof author === 'string') : [],
    licenceName: typeof row.licenceName === 'string' ? row.licenceName : null,
    description: typeof row.description === 'string' ? row.description : null,
  }]));
}

function answerRow(row: SelectedRow, described: Described): GameSystemRow {
  return {
    id: row.id,
    builtIn: row.builtIn,
    enabled: row.enabled,
    name: row.name,
    version: row.version,
    ...described,
    checksum: row.checksum,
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

/**
 * Takes the row's lock for the rest of the transaction; false when there is
 * no such row. A campaign, character, template or creature that starts to
 * name the system waits for it, as does another update or removal.
 */
async function lockSystem(tx: Db, id: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "InstalledGameSystem" WHERE "id" = ${id} FOR UPDATE`;
  return rows.length > 0;
}

/** How many characters and character templates are on a system: the rows that hold a sheet of it. */
async function sheetCounts(db: Db, id: string): Promise<{ characters: number; characterTemplates: number }> {
  const [characters, characterTemplates] = [
    await db.character.count({ where: { gameSystem: id } }),
    await db.characterTemplate.count({ where: { gameSystem: id } }),
  ];
  return { characters, characterTemplates };
}

async function referenceCounts(db: Db, id: string): Promise<GameSystemCounts> {
  return {
    campaigns: await db.campaign.count({ where: { gameSystem: id } }),
    characters: await db.character.count({ where: { gameSystem: id } }),
    characterTemplates: await db.characterTemplate.count({ where: { gameSystem: id } }),
    creatures: await db.creatureTemplate.count({ where: { gameSystem: id } }),
  };
}

/** What a file would change for an installed system of its id. `changes` is null when the installed package cannot be read. */
export interface InstalledComparison {
  version: string | null;
  checksum: string | null;
  enabled: boolean;
  changes: PackageChangeReport | null;
  characters: number;
  characterTemplates: number;
  /** Whether an update with this file would be refused as things stand. */
  updateRefused: boolean;
}

const NO_CHANGES = (): PackageChangeReport => ({ added: [], removed: [], changed: [], gmOnlyChanged: [] });

/** Whether an update with that report is held back while that many sheets are on the system. */
function heldBack(changes: PackageChangeReport | null, sheets: { characters: number; characterTemplates: number }): boolean {
  return sheets.characters + sheets.characterTemplates > 0 && (changes === null || changesStoredSheets(changes));
}

/**
 * What installing `accepted` would meet: nothing of its id (null), a system
 * CozyVTT ships (`builtIn`), or an installed package and what the file would
 * change of it. Writes nothing.
 */
export async function compareWithInstalled(accepted: AcceptedPackage): Promise<InstalledComparison | 'builtIn' | null> {
  const id = accepted.definition.id;
  const row = await prisma.installedGameSystem.findUnique({
    where: { id },
    select: { builtIn: true, enabled: true, version: true, checksum: true, definition: true },
  });
  if (row === null) return null;
  if (row.builtIn) return 'builtIn';
  const stored = row.checksum === accepted.checksum ? null : storedPackage(row.definition);
  const changes = row.checksum === accepted.checksum ? NO_CHANGES() : stored === null ? null : packageChanges(stored, accepted.definition);
  const sheets = await sheetCounts(prisma, id);
  return { version: row.version, checksum: row.checksum, enabled: row.enabled, changes, ...sheets, updateRefused: heldBack(changes, sheets) };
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
  try {
    const row = await prisma.$transaction(async (tx) => {
      await tx.installedGameSystem.create({
        data: { id: definition.id, name: definition.name, version: definition.version, definition: toJson(definition), checksum, importedById: adminId },
      });
      return rowOf(tx, definition.id, describedBy(definition));
    });
    if (row === null) throw new Error('The imported game system has no row');
    return { kind: 'imported', row };
  } catch (error) {
    // Another import of the id came first.
    if (errorCode(error) === 'P2002') return { kind: 'installed' };
    throw error;
  }
}

/** The version and checksum a log entry names a package by. */
export interface PackageVersion {
  version: string | null;
  checksum: string | null;
}

/**
 * The installed package is read again and compared inside the transaction,
 * under the row's lock; for the largest package that is more work than a
 * transaction is given by default.
 */
const UPDATE_TRANSACTION = { maxWait: 10_000, timeout: 30_000 } as const;

export type UpdateOutcome =
  | { kind: 'notFound' }
  | { kind: 'builtIn' }
  /** The file is the package already installed; nothing was written. */
  | { kind: 'unchanged'; row: GameSystemRow; changes: PackageChangeReport; characters: number; characterTemplates: number }
  /** Sheets are on the system and the update would alter what they hold, or the installed package cannot be compared. */
  | { kind: 'refused'; changes: PackageChangeReport | null; characters: number; characterTemplates: number }
  | { kind: 'updated'; row: GameSystemRow; previous: PackageVersion; changes: PackageChangeReport | null; characters: number; characterTemplates: number };

/**
 * Replaces the installed package of `id` with `accepted`, which the caller
 * has checked is of that id, and keeps the replaced definition as the
 * previous one.
 */
export async function updateGameSystem(id: string, accepted: AcceptedPackage): Promise<UpdateOutcome> {
  const { definition, checksum } = accepted;
  return prisma.$transaction(async (tx): Promise<UpdateOutcome> => {
    if (!(await lockSystem(tx, id))) return { kind: 'notFound' };
    const row = await tx.installedGameSystem.findUniqueOrThrow({
      where: { id },
      select: { builtIn: true, version: true, checksum: true, definition: true },
    });
    if (row.builtIn) return { kind: 'builtIn' };

    const sheets = await sheetCounts(tx, id);
    // The file already installed, by its checksum: nothing of the stored definition is needed to say so.
    if (row.checksum === checksum) {
      const unchanged = await rowOf(tx, id, describedBy(definition));
      if (unchanged !== null) return { kind: 'unchanged', row: unchanged, changes: NO_CHANGES(), ...sheets };
    }
    const stored = storedPackage(row.definition);
    const changes = stored === null ? null : packageChanges(stored, definition);
    if (heldBack(changes, sheets)) return { kind: 'refused', changes, ...sheets };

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
    const updated = await rowOf(tx, id, describedBy(definition));
    if (updated === null) throw new Error('The updated game system has no row');
    return { kind: 'updated', row: updated, previous: { version: row.version, checksum: row.checksum }, changes, ...sheets };
  }, UPDATE_TRANSACTION);
}

/** Whether a system of that id is installed, and whether CozyVTT ships it. Null when there is none. */
export async function findGameSystem(id: string): Promise<{ builtIn: boolean } | null> {
  return prisma.installedGameSystem.findUnique({ where: { id }, select: { builtIn: true } });
}

export type EnableOutcome =
  | { kind: 'notFound' }
  | { kind: 'builtIn' }
  /** `changed` is false when the package was already as asked. */
  | { kind: 'set'; row: GameSystemRow; changed: boolean };

/** Turns a package on or off for the pickers. Campaigns and characters already on it are untouched. */
export async function setGameSystemEnabled(id: string, enabled: boolean): Promise<EnableOutcome> {
  return prisma.$transaction(async (tx): Promise<EnableOutcome> => {
    if (!(await lockSystem(tx, id))) return { kind: 'notFound' };
    const row = await tx.installedGameSystem.findUniqueOrThrow({ where: { id }, select: { builtIn: true, enabled: true } });
    if (row.builtIn) return { kind: 'builtIn' };
    const changed = row.enabled !== enabled;
    if (changed) await tx.installedGameSystem.update({ where: { id }, data: { enabled } });
    const answer = await rowOf(tx, id);
    if (answer === null) throw new Error('The game system has no row');
    return { kind: 'set', row: answer, changed };
  });
}

export type RemoveOutcome =
  | { kind: 'notFound' }
  | { kind: 'builtIn' }
  | { kind: 'inUse'; counts: GameSystemCounts }
  | { kind: 'removed'; removed: PackageVersion };

/** Removes a package nothing names. */
export async function removeGameSystem(id: string): Promise<RemoveOutcome> {
  try {
    return await prisma.$transaction(async (tx): Promise<RemoveOutcome> => {
      if (!(await lockSystem(tx, id))) return { kind: 'notFound' };
      const row = await tx.installedGameSystem.findUniqueOrThrow({ where: { id }, select: { builtIn: true, version: true, checksum: true } });
      if (row.builtIn) return { kind: 'builtIn' };
      const counts = await referenceCounts(tx, id);
      if (Object.values(counts).some((count) => count > 0)) return { kind: 'inUse', counts };
      await tx.installedGameSystem.delete({ where: { id } });
      return { kind: 'removed', removed: { version: row.version, checksum: row.checksum } };
    });
  } catch (error) {
    // The database's own refusal, should a row have come to name the system all the same.
    if (errorCode(error) === 'P2003') return { kind: 'inUse', counts: await referenceCounts(prisma, id) };
    throw error;
  }
}
