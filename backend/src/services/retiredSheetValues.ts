/**
 * Every character and character template on a package, brought to a new
 * version of it: retireForDefinition (game-systems/retiredValues.ts) over
 * each stored sheet, enabled package or not.
 *
 * An update or a restore runs it inside its transaction, holding the
 * package's row (services/installedGameSystems.ts), so it writes: each row
 * is read under its own lock, the newest saved version of it, and written
 * only where its sheet changes, which marks it changed for a page that
 * loaded it before. A preview runs it reading only, to count. The sheets
 * are read a batch at a time, by id, since each can be as large as a
 * request.
 */

import type { Prisma } from '@prisma/client';
import { retireForDefinition } from '../game-systems/retiredValues';
import type { SystemPackage } from '../utils/rules/packageDefinition';
import { toJson } from '../utils/prisma-json';
import type { Pace } from './walkPace';

type Db = Prisma.TransactionClient;

/** How many sheets of one table are moved and brought back. */
export interface SheetValueMoves {
  /** Sheets with values moved to "Values no longer on the sheet". */
  moved: number;
  /** Sheets with values brought back from there. */
  back: number;
}

/** A character or character template whose record would grow past its limit. */
export interface OverLimitSheet {
  kind: 'character' | 'characterTemplate';
  id: string;
  name: string;
  /** A character's owner; null for a template, and for a character whose owner is gone. */
  owner: { displayName: string; email: string } | null;
}

/** What a new version of a package does to the values its sheets hold. */
export interface RetiredValueCounts {
  characters: SheetValueMoves;
  characterTemplates: SheetValueMoves;
  /** Characters and character templates whose record would grow past its limit; one is enough to hold the change back. */
  overLimit: number;
  /** The first OVER_LIMIT_LISTED of them, the characters first, each by id. */
  overLimitSheets: OverLimitSheet[];
}

/** The most of the sheets past their limit an answer names. */
export const OVER_LIMIT_LISTED = 20;

/** The counts of a change that moves nothing. */
export const NO_VALUES_MOVED = (): RetiredValueCounts => ({
  characters: { moved: 0, back: 0 }, characterTemplates: { moved: 0, back: 0 }, overLimit: 0, overLimitSheets: [],
});

/** How many sheets are read at once: each may be a sheet of up to 1 MB with a record of as much. */
const BATCH = 20;

/** A sheet what is stored would not let be brought to the new version: a fault of the server's, which undoes the change. */
export class SheetNotRetired extends Error {
  constructor(readonly table: 'Character' | 'CharacterTemplate', readonly rowId: string) {
    super(`A ${table} row on the game system could not be brought to its new version`);
  }
}

interface Row {
  id: string;
  data: Prisma.JsonValue;
  name: string;
  /** A character's owner; null for a template. */
  owner: string | null;
}

/** The next batch of a table's sheets on the system after `after`, by id; under each row's lock when `locked`. */
async function nextRows(db: Db, table: 'Character' | 'CharacterTemplate', system: string, after: string, locked: boolean): Promise<Row[]> {
  if (table === 'Character') {
    return locked
      ? db.$queryRaw<Row[]>`SELECT "id", "data", "name", "userId" AS "owner" FROM "Character" WHERE "gameSystem" = ${system} AND "id" > ${after} ORDER BY "id" LIMIT ${BATCH} FOR UPDATE`
      : db.$queryRaw<Row[]>`SELECT "id", "data", "name", "userId" AS "owner" FROM "Character" WHERE "gameSystem" = ${system} AND "id" > ${after} ORDER BY "id" LIMIT ${BATCH}`;
  }
  return locked
    ? db.$queryRaw<Row[]>`SELECT "id", "data", "name", NULL::text AS "owner" FROM "CharacterTemplate" WHERE "gameSystem" = ${system} AND "id" > ${after} ORDER BY "id" LIMIT ${BATCH} FOR UPDATE`
    : db.$queryRaw<Row[]>`SELECT "id", "data", "name", NULL::text AS "owner" FROM "CharacterTemplate" WHERE "gameSystem" = ${system} AND "id" > ${after} ORDER BY "id" LIMIT ${BATCH}`;
}

/** The change from one version to the next, as each sheet is brought to it. */
export interface SheetChange {
  /** The version the sheets were stored under; null where its stored definition cannot be read, and every key the new one does not take leaves under its own name. */
  before: SystemPackage | null;
  /** That version's number, as its row has it. */
  beforeVersion: string;
  /** With no `before` because the stored definition cannot be read: the parts it proves open (RetirementInput). */
  openBefore?: ReadonlySet<string>;
  after: SystemPackage;
  /** When the change is made, as an ISO 8601 date and time. */
  retiredAt: string;
}

/** A sheet past its limit as a table's run finds it: the owner by id until the end. */
interface FoundOverLimit {
  kind: OverLimitSheet['kind'];
  id: string;
  name: string;
  owner: string | null;
}

async function oneTable(
  db: Db, table: 'Character' | 'CharacterTemplate', system: string, change: SheetChange, write: boolean, pace: Pace,
): Promise<SheetValueMoves & { overLimit: number; found: FoundOverLimit[] }> {
  const counts = { moved: 0, back: 0, overLimit: 0, found: [] as FoundOverLimit[] };
  let after = '';
  for (;;) {
    const rows = await nextRows(db, table, system, after, write);
    for (const row of rows) {
      await pace.row();
      const result = retireForDefinition({
        sheet: row.data, before: change.before, openBefore: change.openBefore, after: change.after, version: change.beforeVersion, retiredAt: change.retiredAt,
        kind: table === 'Character' ? 'character' : 'characterTemplate',
      });
      if (result.kind === 'failed') throw new SheetNotRetired(table, row.id);
      if (result.kind === 'overLimit') {
        counts.overLimit += 1;
        if (counts.found.length < OVER_LIMIT_LISTED) {
          counts.found.push({ kind: table === 'Character' ? 'character' : 'characterTemplate', id: row.id, name: row.name, owner: row.owner });
        }
      }
      if (result.kind !== 'changed') continue;
      if (result.moved) counts.moved += 1;
      if (result.back) counts.back += 1;
      if (!write) continue;
      if (table === 'Character') await db.character.update({ where: { id: row.id }, data: { data: toJson(result.sheet) } });
      else await db.characterTemplate.update({ where: { id: row.id }, data: { data: toJson(result.sheet) } });
    }
    if (rows.length < BATCH) return counts;
    after = rows[rows.length - 1].id;
  }
}

/**
 * Brings every character and character template on `system` to
 * `change.after`, writing each sheet that changes when `write` is true,
 * and answers how many were moved and brought back. A sheet whose record
 * would grow past its limit is counted and not written; the caller holds
 * the change back for it, and undoes what was written. `pace` is called
 * before each sheet (services/walkPace.ts), and stops the walk at its
 * deadline.
 */
export async function retireStoredSheets(db: Db, system: string, change: SheetChange, write: boolean, pace: Pace): Promise<RetiredValueCounts> {
  const characters = await oneTable(db, 'Character', system, change, write, pace);
  const characterTemplates = await oneTable(db, 'CharacterTemplate', system, change, write, pace);
  const found = [...characters.found, ...characterTemplates.found].slice(0, OVER_LIMIT_LISTED);
  const ownerIds = [...new Set(found.flatMap((sheet) => (sheet.owner === null ? [] : [sheet.owner])))];
  const owners = new Map((ownerIds.length === 0 ? [] : await db.user.findMany({
    where: { id: { in: ownerIds } }, select: { id: true, displayName: true, email: true },
  })).map((user) => [user.id, { displayName: user.displayName, email: user.email }]));
  return {
    characters: { moved: characters.moved, back: characters.back },
    characterTemplates: { moved: characterTemplates.moved, back: characterTemplates.back },
    overLimit: characters.overLimit + characterTemplates.overLimit,
    overLimitSheets: found.map(({ kind, id, name, owner }) => ({ kind, id, name, owner: owner === null ? null : owners.get(owner) ?? null })),
  };
}
