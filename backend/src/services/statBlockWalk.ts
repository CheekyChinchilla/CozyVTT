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
 * services/statBlockInCampaign.ts takes before any map's turn and lock)
 * waits for it. Each creature or token template is read in the statement
 * that locks it (`FOR UPDATE`), a batch at a time by id.
 *
 * A map's tokens are one list, read only where the database finds one
 * labelled with the package among them, and written under the map's lock,
 * the lock every write to a map's tokens takes (utils/mapTokens.ts), which
 * is held to the commit. So that the table's writes to a map wait for as
 * little as can be, the maps are brought in two steps: each map's tokens
 * are read and brought with no lock, a batch at a time; then each map is
 * locked and written, where its tokens are still as they were read (the
 * database compares a digest of them), and read and brought again under
 * the lock where something wrote them meanwhile. A map's lock is held
 * through the writing alone.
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

/** A stat block as it is to be stored, and whether it could not hold everything written into it. */
export interface Brought {
  statBlock: Record<string, unknown>;
  cut: boolean;
}

/** How many of one kind of stat block were changed, and how many of those were cut. */
export interface BroughtCount {
  moved: number;
  cut: number;
}

export interface StatBlockWalk {
  /** Write each change; a preview counts without writing. */
  write: boolean;
  pace: Pace;
  /**
   * The stat block as it is to be stored, or null to leave it as it is;
   * asked of each stat block labelled with the package. Pure: a map's
   * tokens are asked again where the map was written while it was walked,
   * and only the answers stored are counted.
   */
  bring: (kind: StatBlockKind, statBlock: StatBlock) => Brought | null;
  /** A removal: a creature template whose row names the package names none afterwards. */
  clearRowSystem?: boolean;
}

export interface StatBlockWalkResult {
  carrying: StatBlocksCarrying;
  /** How many of each kind `bring` changed, as stored (or, in a preview, as it would store them). */
  brought: Record<StatBlockKind, BroughtCount>;
  /** The campaigns of the creature templates, token templates and maps written. */
  campaigns: ReadonlySet<string>;
}

/** How much of the maps' stored tokens, as text, the first step brings before the second writes it, so the walk's memory stays bounded. */
const MAP_STEP_BYTES = 32 * 1024 * 1024;

/** How many maps are read at a time. */
const MAP_BATCH = 10;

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

/** A map as the first step read it: its tokens brought, and the digest of its tokens as stored. */
interface MapPlan {
  id: string;
  campaignId: string;
  digest: string;
  /** The tokens to store; null where none changes. */
  tokens: unknown[] | null;
  carrying: number;
  brought: BroughtCount;
}

interface MapRead {
  id: string;
  campaignId: string;
  tokens: Prisma.JsonValue;
  digest: string;
  size: number;
}

/** Goes over every stat block labelled with `system` as `walk` says, and answers who carries the package, what it brought and which campaigns were written. */
export async function walkStatBlocks(db: Db, system: string, walk: StatBlockWalk): Promise<StatBlockWalkResult> {
  const { write, pace, bring, clearRowSystem = false } = walk;
  const carrying: StatBlocksCarrying = { creatures: 0, tokenTemplates: 0, creatureTokens: 0 };
  const brought: Record<StatBlockKind, BroughtCount> = { creature: { moved: 0, cut: 0 }, tokenTemplate: { moved: 0, cut: 0 }, token: { moved: 0, cut: 0 } };
  const campaigns = new Set<string>();
  const seen = { creatures: new Set<string>(), templates: new Set<string>(), maps: new Set<string>() };
  const tally = (kind: StatBlockKind, result: Brought): void => {
    brought[kind].moved += 1;
    if (result.cut) brought[kind].cut += 1;
  };

  const creatures = async (rows: CreatureRow[]): Promise<void> => {
    for (const row of rows) {
      if (seen.creatures.has(row.id)) continue;
      seen.creatures.add(row.id);
      await pace.row();
      carrying.creatures += 1;
      const result = labelledWith(row.statBlock, system) ? bring('creature', row.statBlock) : null;
      if (result !== null) tally('creature', result);
      const clearRow = clearRowSystem && row.gameSystem === system;
      if (!write || (result === null && !clearRow)) continue;
      await db.creatureTemplate.update({
        where: { id: row.id },
        data: { ...(clearRow ? { gameSystem: null } : {}), ...(result === null ? {} : { statBlock: toJson(result.statBlock) }) },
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
      const result = bring('tokenTemplate', row.statBlock);
      if (result === null) continue;
      tally('tokenTemplate', result);
      if (!write) continue;
      await db.tokenTemplate.update({ where: { id: row.id }, data: { statBlock: toJson(result.statBlock) } });
      if (row.campaignId !== null) campaigns.add(row.campaignId);
    }
  };

  /** A map's tokens brought, as `bring` answers for each labelled with the package. */
  const planMap = (id: string, campaignId: string, digest: string, stored: Prisma.JsonValue): MapPlan | null => {
    if (!Array.isArray(stored)) return null;
    const plan: MapPlan = { id, campaignId, digest, tokens: null, carrying: 0, brought: { moved: 0, cut: 0 } };
    let changed = false;
    const tokens = stored.map((token) => {
      if (!isRecord(token) || !labelledWith(token.statBlock, system)) return token;
      plan.carrying += 1;
      const result = bring('token', token.statBlock);
      if (result === null) return token;
      plan.brought.moved += 1;
      if (result.cut) plan.brought.cut += 1;
      changed = true;
      return { ...token, statBlock: result.statBlock };
    });
    if (changed) plan.tokens = tokens;
    return plan;
  };

  /** Counts a map as brought, and writes it where it changes. */
  const store = async (plan: MapPlan): Promise<void> => {
    carrying.creatureTokens += plan.carrying;
    brought.token.moved += plan.brought.moved;
    brought.token.cut += plan.brought.cut;
    if (!write || plan.tokens === null) return;
    await db.map.update({ where: { id: plan.id }, data: { tokens: toJson(plan.tokens) } });
    campaigns.add(plan.campaignId);
  };

  /** The second step: each map locked, and written as the first step brought it where its tokens are as they were read, or read and brought again. */
  const writeMaps = async (plans: MapPlan[]): Promise<void> => {
    for (const plan of plans) {
      await pace.row();
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${plan.id}))`;
      const [now] = await db.$queryRaw<{ digest: string }[]>`SELECT md5("tokens"::text) AS digest FROM "Map" WHERE id = ${plan.id}`;
      if (now === undefined) continue;
      if (now.digest === plan.digest) {
        await store(plan);
        continue;
      }
      const map = await db.map.findUnique({ where: { id: plan.id }, select: { tokens: true, campaignId: true } });
      const again = map === null ? null : planMap(plan.id, map.campaignId, now.digest, map.tokens);
      if (again !== null) await store(again);
    }
  };

  const maps = async (ids: string[]): Promise<void> => {
    const fresh = ids.filter((id) => !seen.maps.has(id));
    for (const id of fresh) seen.maps.add(id);
    let plans: MapPlan[] = [];
    let bytes = 0;
    for (let at = 0; at < fresh.length; at += MAP_BATCH) {
      const batch = fresh.slice(at, at + MAP_BATCH);
      const rows = await db.$queryRaw<MapRead[]>`
        SELECT id, "campaignId", "tokens", md5("tokens"::text) AS digest, octet_length("tokens"::text) AS size
        FROM "Map" WHERE id = ANY(${batch}::text[]) ORDER BY id`;
      for (const row of rows) {
        await pace.row();
        const plan = planMap(row.id, row.campaignId, row.digest, row.tokens);
        if (plan === null) continue;
        if (!write) {
          await store(plan);
          continue;
        }
        plans.push(plan);
        bytes += Number(row.size);
      }
      // Past the bytes the walk keeps brought, the maps so far are written, and their locks held from then on.
      if (write && bytes > MAP_STEP_BYTES) {
        await writeMaps(plans);
        plans = [];
        bytes = 0;
      }
    }
    if (write) await writeMaps(plans);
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
  return { carrying, brought, campaigns };
}
