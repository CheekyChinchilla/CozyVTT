/**
 * Every creature on a package, brought to a new version of it: each
 * creature template, token template and token on any map whose stat block
 * is labelled with the package keeps the values the new version takes and
 * has the rest written into its notes and further traits
 * (creatureForVersion in game-systems/creatureValues.ts), under the labels
 * of the version it was stored under.
 *
 * An update or a restore runs it inside its transaction, after the sheets
 * (services/retiredSheetValues.ts), holding the package's row
 * (services/installedGameSystems.ts), so it writes, and its walk is paced
 * by the same deadline: each creature or token template is read under its
 * row's lock, and a map's tokens under the map's lock, which every write
 * to a map's tokens takes (utils/mapTokens.ts), so no token saved meanwhile
 * is lost. A preview runs it reading only, to count. Rows are read a batch
 * at a time, by id; a map's tokens are read only where the database finds
 * one labelled with the package among them, as a removal reads them
 * (services/gameSystemRemoval.ts).
 *
 * A creature template whose row names the package but whose stat block is
 * labelled with no package holds no values of it, and is counted and left
 * as it is.
 */

import type { Prisma } from '@prisma/client';
import { toJson } from '../utils/prisma-json';
import { creatureForVersion } from '../game-systems/creatureValues';
import type { SystemPackage } from '../utils/rules/packageDefinition';
import type { Pace } from './walkPace';

type Db = Prisma.TransactionClient;

/** How many of one kind of creature have values moved into their notes, and how many of those could not hold them all. */
export interface CreatureValueMoves {
  /** Creatures with values the new version has no place for, written into their notes and traits. */
  moved: number;
  /** Of those, the ones whose notes and traits could not hold all of it, the rest cut. */
  cut: number;
}

/** What a new version of a package does to the values its creatures keep. */
export interface CreatureValueCounts {
  creatures: CreatureValueMoves;
  tokenTemplates: CreatureValueMoves;
  tokens: CreatureValueMoves;
}

/** The counts of a change that moves no creature's values. */
export const NO_CREATURE_VALUES_MOVED = (): CreatureValueCounts => ({
  creatures: { moved: 0, cut: 0 }, tokenTemplates: { moved: 0, cut: 0 }, tokens: { moved: 0, cut: 0 },
});

/** How many creatures carry the package: creature templates whose row names it or whose stat block is labelled with it, token templates and tokens labelled with it. */
export interface CreaturesCarrying {
  creatures: number;
  tokenTemplates: number;
  creatureTokens: number;
}

/** The change from one version to the next, as each creature is brought to it. */
export interface CreatureChange {
  /** The version the creatures were stored under; null where its stored definition cannot be read, and every value the new one does not take is written under its stored key. */
  before: SystemPackage | null;
  after: SystemPackage;
}

/** How many rows are read at a time. */
const BATCH = 200;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether a stat block is labelled with the package: its own `gameSystem` is the package's id. */
function labelledWith(statBlock: unknown, id: string): statBlock is Readonly<Record<string, unknown>> {
  return isRecord(statBlock) && Object.prototype.hasOwnProperty.call(statBlock, 'gameSystem') && statBlock.gameSystem === id;
}

/**
 * Brings every creature on `system` to `change.after`, writing each stat
 * block that changes when `write` is true, and answers how many carry the
 * package and how many had values moved and cut. `pace` is called before
 * each row and each map (services/walkPace.ts), and stops the walk at its
 * deadline.
 */
export async function moveStoredCreatureValues(
  db: Db, system: string, change: CreatureChange, write: boolean, pace: Pace,
): Promise<{ carrying: CreaturesCarrying; moved: CreatureValueCounts }> {
  const carrying: CreaturesCarrying = { creatures: 0, tokenTemplates: 0, creatureTokens: 0 };
  const moved = NO_CREATURE_VALUES_MOVED();
  /** The stat block as the new version keeps it, counted under `into`; null where it stays as it is. */
  const brought = (statBlock: unknown, into: CreatureValueMoves): Record<string, unknown> | null => {
    if (!labelledWith(statBlock, system)) return null;
    const result = creatureForVersion(statBlock, change.after, change.before);
    if (result.kind === 'unchanged') return null;
    into.moved += 1;
    if (result.cut) into.cut += 1;
    return result.statBlock;
  };

  // ── Creature templates: named for the package, or labelled with it ──
  let after = '';
  for (;;) {
    if (write) {
      await db.$queryRaw`
        SELECT id FROM "CreatureTemplate"
        WHERE ("gameSystem" = ${system} OR "statBlock"->>'gameSystem' = ${system}) AND id > ${after}
        ORDER BY id LIMIT ${BATCH} FOR UPDATE`;
    }
    const rows = await db.creatureTemplate.findMany({
      where: { AND: [{ OR: [{ gameSystem: system }, { statBlock: { path: ['gameSystem'], equals: system } }] }, { id: { gt: after } }] },
      orderBy: { id: 'asc' }, take: BATCH, select: { id: true, statBlock: true },
    });
    for (const row of rows) {
      await pace.row();
      carrying.creatures += 1;
      const statBlock = brought(row.statBlock, moved.creatures);
      if (write && statBlock !== null) await db.creatureTemplate.update({ where: { id: row.id }, data: { statBlock: toJson(statBlock) } });
    }
    if (rows.length < BATCH) break;
    after = rows[rows.length - 1].id;
  }

  // ── Token templates ──
  after = '';
  for (;;) {
    if (write) await db.$queryRaw`SELECT id FROM "TokenTemplate" WHERE "statBlock"->>'gameSystem' = ${system} AND id > ${after} ORDER BY id LIMIT ${BATCH} FOR UPDATE`;
    const rows = await db.tokenTemplate.findMany({
      where: { statBlock: { path: ['gameSystem'], equals: system }, id: { gt: after } }, orderBy: { id: 'asc' }, take: BATCH, select: { id: true, statBlock: true },
    });
    for (const row of rows) {
      await pace.row();
      if (!labelledWith(row.statBlock, system)) continue;
      carrying.tokenTemplates += 1;
      const statBlock = brought(row.statBlock, moved.tokenTemplates);
      if (write && statBlock !== null) await db.tokenTemplate.update({ where: { id: row.id }, data: { statBlock: toJson(statBlock) } });
    }
    if (rows.length < BATCH) break;
    after = rows[rows.length - 1].id;
  }

  // ── Tokens, on any map: a map's tokens are one list, read only where the database finds one labelled ──
  const labelled = JSON.stringify([{ statBlock: { gameSystem: system } }]);
  const maps = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Map" WHERE jsonb_typeof("tokens") = 'array' AND "tokens" @> ${labelled}::jsonb ORDER BY id`;
  for (const { id: mapId } of maps) {
    await pace.row();
    // The lock every write to a map's tokens takes (utils/mapTokens.ts), so none is lost.
    if (write) await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}))`;
    const map = await db.map.findUnique({ where: { id: mapId }, select: { tokens: true } });
    if (map === null || !Array.isArray(map.tokens)) continue;
    let changed = false;
    const tokens = map.tokens.map((token) => {
      if (!isRecord(token) || !labelledWith(token.statBlock, system)) return token;
      carrying.creatureTokens += 1;
      const statBlock = brought(token.statBlock, moved.tokens);
      if (statBlock === null) return token;
      changed = true;
      return { ...token, statBlock };
    });
    if (write && changed) await db.map.update({ where: { id: mapId }, data: { tokens: toJson(tokens) } });
  }
  return { carrying, moved };
}
