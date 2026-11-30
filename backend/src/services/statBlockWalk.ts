/**
 * The walk over every stat block labelled with a package: each creature
 * template whose row names it or whose stat block is labelled with it, each
 * token template, and each token on any map. An update or a restore brings
 * them to the new version (services/storedCreatureValues.ts), a removal
 * converts them to stat blocks of no system (services/gameSystemRemoval.ts),
 * and each one's preview counts them by the same walk without writing.
 *
 * It runs inside the change's transaction, which holds the package's row,
 * so every stat block write that holds to the package (the share lock
 * services/statBlockInCampaign.ts takes before any map's lock) waits for
 * it. Each creature or token template is read in the statement that locks
 * it (`FOR UPDATE`), a batch at a time by id, and a map's tokens are read
 * once the map's lock is held, the lock every write to a map's tokens takes
 * (utils/mapTokens.ts). A map's tokens are one list, read only where the
 * database finds one labelled with the package among them.
 *
 * Writing, it goes over the tables again after its passes for any row or
 * map it has not seen, until a pass finds none: a row made, or a token put
 * on a map, by a write that committed while it ran is brought too. `pace`
 * is called before each row and each map (services/walkPace.ts).
 */

import type { Prisma } from '@prisma/client';
import { toJson } from '../utils/prisma-json';
import type { Pace } from './walkPace';

type Db = Prisma.TransactionClient;
type StatBlock = Readonly<Record<string, unknown>>;

/** What kind of thing keeps a stat block. */
export type StatBlockKind = 'creature' | 'tokenTemplate' | 'token';

/** How many carry the package: creature templates whose row names it or whose stat block is labelled with it, token templates and tokens labelled with it. */
export interface StatBlocksCarrying {
  creatures: number;
  tokenTemplates: number;
  creatureTokens: number;
}

export interface StatBlockWalk {
  /** Write each change; a preview counts without writing. */
  write: boolean;
  pace: Pace;
  /** The stat block as it is to be stored, or null to leave it as it is; asked of each stat block labelled with the package, once. */
  bring: (kind: StatBlockKind, statBlock: StatBlock) => Record<string, unknown> | null;
  /** A removal: a creature template whose row names the package names none afterwards. */
  clearRowSystem?: boolean;
}

export interface StatBlockWalkResult {
  carrying: StatBlocksCarrying;
  /** The campaigns of the creature templates, token templates and maps written. */
  campaigns: ReadonlySet<string>;
}

/** How many rows are read at a time. */
const BATCH = 200;

const isRecord = (value: unknown): value is StatBlock => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether a stat block is labelled with the package: its own `gameSystem` is the package's id. */
export function labelledWith(statBlock: unknown, id: string): statBlock is StatBlock {
  return isRecord(statBlock) && Object.prototype.hasOwnProperty.call(statBlock, 'gameSystem') && statBlock.gameSystem === id;
}

interface CreatureRow {
  id: string;
  gameSystem: string | null;
  statBlock: Prisma.JsonValue;
  campaignId: string | null;
}

interface TemplateRow {
  id: string;
  statBlock: Prisma.JsonValue;
  campaignId: string | null;
}

/** The next batch of the package's creature templates after `after` by id, or those of `ids`; locked in the same statement when `write`. */
function creatureRows(db: Db, system: string, from: { after: string } | { ids: string[] }, write: boolean): Promise<CreatureRow[]> {
  if ('ids' in from) {
    return write
      ? db.$queryRaw<CreatureRow[]>`SELECT id, "gameSystem", "statBlock", "campaignId" FROM "CreatureTemplate" WHERE id = ANY(${from.ids}::text[]) ORDER BY id FOR UPDATE`
      : db.$queryRaw<CreatureRow[]>`SELECT id, "gameSystem", "statBlock", "campaignId" FROM "CreatureTemplate" WHERE id = ANY(${from.ids}::text[]) ORDER BY id`;
  }
  return write
    ? db.$queryRaw<CreatureRow[]>`
      SELECT id, "gameSystem", "statBlock", "campaignId" FROM "CreatureTemplate"
      WHERE ("gameSystem" = ${system} OR "statBlock"->>'gameSystem' = ${system}) AND id > ${from.after}
      ORDER BY id LIMIT ${BATCH} FOR UPDATE`
    : db.$queryRaw<CreatureRow[]>`
      SELECT id, "gameSystem", "statBlock", "campaignId" FROM "CreatureTemplate"
      WHERE ("gameSystem" = ${system} OR "statBlock"->>'gameSystem' = ${system}) AND id > ${from.after}
      ORDER BY id LIMIT ${BATCH}`;
}

/** The next batch of the package's token templates after `after` by id, or those of `ids`; locked in the same statement when `write`. */
function templateRows(db: Db, system: string, from: { after: string } | { ids: string[] }, write: boolean): Promise<TemplateRow[]> {
  if ('ids' in from) {
    return write
      ? db.$queryRaw<TemplateRow[]>`SELECT id, "statBlock", "campaignId" FROM "TokenTemplate" WHERE id = ANY(${from.ids}::text[]) ORDER BY id FOR UPDATE`
      : db.$queryRaw<TemplateRow[]>`SELECT id, "statBlock", "campaignId" FROM "TokenTemplate" WHERE id = ANY(${from.ids}::text[]) ORDER BY id`;
  }
  return write
    ? db.$queryRaw<TemplateRow[]>`
      SELECT id, "statBlock", "campaignId" FROM "TokenTemplate"
      WHERE "statBlock"->>'gameSystem' = ${system} AND id > ${from.after} ORDER BY id LIMIT ${BATCH} FOR UPDATE`
    : db.$queryRaw<TemplateRow[]>`
      SELECT id, "statBlock", "campaignId" FROM "TokenTemplate"
      WHERE "statBlock"->>'gameSystem' = ${system} AND id > ${from.after} ORDER BY id LIMIT ${BATCH}`;
}

/** The ids of the maps whose tokens hold one labelled with the package, by id. */
async function labelledMaps(db: Db, system: string): Promise<string[]> {
  const labelled = JSON.stringify([{ statBlock: { gameSystem: system } }]);
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Map" WHERE jsonb_typeof("tokens") = 'array' AND "tokens" @> ${labelled}::jsonb ORDER BY id`;
  return rows.map((row) => row.id);
}

/** Goes over every stat block labelled with `system` as `walk` says, and answers who carries the package and which campaigns were written. */
export async function walkStatBlocks(db: Db, system: string, walk: StatBlockWalk): Promise<StatBlockWalkResult> {
  const { write, pace, bring, clearRowSystem = false } = walk;
  const carrying: StatBlocksCarrying = { creatures: 0, tokenTemplates: 0, creatureTokens: 0 };
  const campaigns = new Set<string>();
  const seen = { creatures: new Set<string>(), templates: new Set<string>(), maps: new Set<string>() };

  const creatures = async (rows: CreatureRow[]): Promise<void> => {
    for (const row of rows) {
      if (seen.creatures.has(row.id)) continue;
      seen.creatures.add(row.id);
      await pace.row();
      carrying.creatures += 1;
      const statBlock = labelledWith(row.statBlock, system) ? bring('creature', row.statBlock) : null;
      const clearRow = clearRowSystem && row.gameSystem === system;
      if (!write || (statBlock === null && !clearRow)) continue;
      await db.creatureTemplate.update({
        where: { id: row.id },
        data: { ...(clearRow ? { gameSystem: null } : {}), ...(statBlock === null ? {} : { statBlock: toJson(statBlock) }) },
      });
      if (row.campaignId !== null) campaigns.add(row.campaignId);
    }
  };

  const templates = async (rows: TemplateRow[]): Promise<void> => {
    for (const row of rows) {
      if (seen.templates.has(row.id)) continue;
      seen.templates.add(row.id);
      await pace.row();
      if (!labelledWith(row.statBlock, system)) continue;
      carrying.tokenTemplates += 1;
      const statBlock = bring('tokenTemplate', row.statBlock);
      if (!write || statBlock === null) continue;
      await db.tokenTemplate.update({ where: { id: row.id }, data: { statBlock: toJson(statBlock) } });
      if (row.campaignId !== null) campaigns.add(row.campaignId);
    }
  };

  const maps = async (ids: string[]): Promise<void> => {
    for (const mapId of ids) {
      if (seen.maps.has(mapId)) continue;
      seen.maps.add(mapId);
      await pace.row();
      // The lock every write to a map's tokens takes (utils/mapTokens.ts), so none is lost.
      if (write) await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}))`;
      const map = await db.map.findUnique({ where: { id: mapId }, select: { tokens: true, campaignId: true } });
      if (map === null || !Array.isArray(map.tokens)) continue;
      let changed = false;
      const tokens = map.tokens.map((token) => {
        if (!isRecord(token) || !labelledWith(token.statBlock, system)) return token;
        carrying.creatureTokens += 1;
        const statBlock = bring('token', token.statBlock);
        if (statBlock === null) return token;
        changed = true;
        return { ...token, statBlock };
      });
      if (!write || !changed) continue;
      await db.map.update({ where: { id: mapId }, data: { tokens: toJson(tokens) } });
      campaigns.add(map.campaignId);
    }
  };

  // The passes, a batch at a time.
  for (let after = ''; ;) {
    const rows = await creatureRows(db, system, { after }, write);
    await creatures(rows);
    if (rows.length < BATCH) break;
    after = rows[rows.length - 1].id;
  }
  for (let after = ''; ;) {
    const rows = await templateRows(db, system, { after }, write);
    await templates(rows);
    if (rows.length < BATCH) break;
    after = rows[rows.length - 1].id;
  }
  await maps(await labelledMaps(db, system));

  // Again for what a write committed meanwhile, until nothing new is found. A preview reads one snapshot, which holds nothing new.
  while (write) {
    const newCreatures = (await db.$queryRaw<{ id: string }[]>`
      SELECT id FROM "CreatureTemplate" WHERE "gameSystem" = ${system} OR "statBlock"->>'gameSystem' = ${system}`)
      .map((row) => row.id).filter((id) => !seen.creatures.has(id));
    const newTemplates = (await db.$queryRaw<{ id: string }[]>`
      SELECT id FROM "TokenTemplate" WHERE "statBlock"->>'gameSystem' = ${system}`)
      .map((row) => row.id).filter((id) => !seen.templates.has(id));
    const newMaps = (await labelledMaps(db, system)).filter((id) => !seen.maps.has(id));
    if (newCreatures.length + newTemplates.length + newMaps.length === 0) break;
    for (let at = 0; at < newCreatures.length; at += BATCH) await creatures(await creatureRows(db, system, { ids: newCreatures.slice(at, at + BATCH) }, write));
    for (let at = 0; at < newTemplates.length; at += BATCH) await templates(await templateRows(db, system, { ids: newTemplates.slice(at, at + BATCH) }, write));
    await maps(newMaps);
  }
  return { carrying, campaigns };
}
