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

type Db = Prisma.TransactionClient;

/** How many sheets of one table are moved and brought back. */
export interface SheetValueMoves {
  /** Sheets with values moved to "Values no longer on the sheet". */
  moved: number;
  /** Sheets with values brought back from there. */
  back: number;
}

/** What a new version of a package does to the values its sheets hold. */
export interface RetiredValueCounts {
  characters: SheetValueMoves;
  characterTemplates: SheetValueMoves;
  /** Characters and character templates whose record would grow past its limit; one is enough to hold the change back. */
  overLimit: number;
}

/** The counts of a change that moves nothing. */
export const NO_VALUES_MOVED = (): RetiredValueCounts => ({
  characters: { moved: 0, back: 0 }, characterTemplates: { moved: 0, back: 0 }, overLimit: 0,
});

/** How many sheets are read at once. */
const BATCH = 100;

/** A sheet what is stored would not let be brought to the new version: a fault of the server's, which undoes the change. */
export class SheetNotRetired extends Error {
  constructor(readonly table: 'Character' | 'CharacterTemplate', readonly rowId: string) {
    super(`A ${table} row on the game system could not be brought to its new version`);
  }
}

interface Row {
  id: string;
  data: Prisma.JsonValue;
}

/** The next batch of a table's sheets on the system after `after`, by id; under each row's lock when `locked`. */
async function nextRows(db: Db, table: 'Character' | 'CharacterTemplate', system: string, after: string, locked: boolean): Promise<Row[]> {
  if (table === 'Character') {
    return locked
      ? db.$queryRaw<Row[]>`SELECT "id", "data" FROM "Character" WHERE "gameSystem" = ${system} AND "id" > ${after} ORDER BY "id" LIMIT ${BATCH} FOR UPDATE`
      : db.$queryRaw<Row[]>`SELECT "id", "data" FROM "Character" WHERE "gameSystem" = ${system} AND "id" > ${after} ORDER BY "id" LIMIT ${BATCH}`;
  }
  return locked
    ? db.$queryRaw<Row[]>`SELECT "id", "data" FROM "CharacterTemplate" WHERE "gameSystem" = ${system} AND "id" > ${after} ORDER BY "id" LIMIT ${BATCH} FOR UPDATE`
    : db.$queryRaw<Row[]>`SELECT "id", "data" FROM "CharacterTemplate" WHERE "gameSystem" = ${system} AND "id" > ${after} ORDER BY "id" LIMIT ${BATCH}`;
}

/** The change from one version to the next, as each sheet is brought to it. */
export interface SheetChange {
  before: SystemPackage;
  after: SystemPackage;
  /** When the change is made, as an ISO 8601 date and time. */
  retiredAt: string;
}

async function oneTable(db: Db, table: 'Character' | 'CharacterTemplate', system: string, change: SheetChange, write: boolean): Promise<SheetValueMoves & { overLimit: number }> {
  const counts = { moved: 0, back: 0, overLimit: 0 };
  let after = '';
  for (;;) {
    const rows = await nextRows(db, table, system, after, write);
    for (const row of rows) {
      const result = retireForDefinition({ sheet: row.data, before: change.before, after: change.after, version: change.before.version, retiredAt: change.retiredAt });
      if (result.kind === 'failed') throw new SheetNotRetired(table, row.id);
      if (result.kind === 'overLimit') counts.overLimit += 1;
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
 * the change back for it, and undoes what was written.
 */
export async function retireStoredSheets(db: Db, system: string, change: SheetChange, write: boolean): Promise<RetiredValueCounts> {
  const characters = await oneTable(db, 'Character', system, change, write);
  const characterTemplates = await oneTable(db, 'CharacterTemplate', system, change, write);
  return {
    characters: { moved: characters.moved, back: characters.back },
    characterTemplates: { moved: characterTemplates.moved, back: characterTemplates.back },
    overLimit: characters.overLimit + characterTemplates.overLimit,
  };
}
