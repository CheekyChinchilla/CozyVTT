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
 * it. Each creature or token template is read in the statement
 * that locks it (`FOR UPDATE`), a batch at a time by id.
 *
 * A map's tokens are one list, read only where the database finds one
 * labelled with the package among them, and written under the map's lock,
 * the lock every write to a map's tokens takes (utils/mapTokens.ts), which
 * is held to the commit. So that the table's writes to a map wait for as
 * little as can be, the maps are brought in two steps: each map's tokens
 * are read and brought with no lock, a few maps at a time; then each map
 * is locked and written, where its tokens are still as they were read (the
 * database compares a digest of them), and read and brought again under
 * the lock where something wrote them meanwhile. A map's lock is held
 * through the writing alone. What the walk holds at once is bounded by the
 * maps' sizes (mapSteps, MAP_LIMITS): a map larger than a share of it is
 * brought by itself under its lock, once everything before it is written.
 * Maps are locked in id order, as every write locking two maps takes them;
 * one it comes to after a later one is never waited for (MapNotTaken).
 *
 * Writing, it goes over the tables again after its passes for any row or
 * map it has not seen, until a pass finds none: a row made, or a token put
 * on a map, by a write that committed while it ran is brought too. No
 * write of this server is one: each that puts a stat block labelled with a
 * package on a row or a map holds to that package (a stat block names only
 * its campaign's package, a move between maps holds each package its
 * tokens name, an archive's import holds its campaign's), so going over the
 * tables again finds only what something else wrote. `pace` is called
 * before each row and each map (services/walkPace.ts).
 */

import type { Prisma } from '@prisma/client';
import { bytesOnceStored } from '../utils/bytesHeld';
import { toJson } from '../utils/prisma-json';
import { MAX_TOKENS_BYTES, mostThatFit, WRITTEN_PAST_TOKENS_LIMIT } from '../utils/tokensHeld';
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
  /** The same with nothing written into it: what a token is given where its map cannot hold the rest. */
  bare: Record<string, unknown>;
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

/**
 * How much of the maps' stored tokens, as text, the walk holds at once:
 * `held`, what the first step has brought and not yet written; `read`, what
 * one read of several maps fetches; `alone`, past which a map is neither
 * read with others nor kept, but brought under its own lock on its own,
 * once everything brought before it is written. So the walk's memory stays
 * bounded whatever the maps hold, a map of the most tokens and largest
 * stat blocks a map keeps (some 64 MB) included, which it holds by itself.
 */
export interface MapLimits {
  held: number;
  read: number;
  alone: number;
}

export const MAP_LIMITS: MapLimits = { held: 32 * 1024 * 1024, read: 8 * 1024 * 1024, alone: 8 * 1024 * 1024 };

/** What the walk does next with the maps, in id order: read some together and bring them with no lock; lock and write all brought so far; or bring one map by itself under its lock. */
export type MapStep = { kind: 'read'; ids: string[] } | { kind: 'write' } | { kind: 'alone'; id: string };

/** The steps for maps of these sizes (their stored tokens as text, in bytes), in the order given, held to `limits`. */
export function mapSteps(sizes: readonly { id: string; size: number }[], limits: MapLimits = MAP_LIMITS): MapStep[] {
  const steps: MapStep[] = [];
  let reading: string[] = [];
  let readBytes = 0;
  let held = 0;
  let pending = 0;
  const read = (): void => {
    if (reading.length === 0) return;
    steps.push({ kind: 'read', ids: reading });
    held += readBytes;
    pending += reading.length;
    reading = [];
    readBytes = 0;
  };
  const writeAll = (): void => {
    read();
    if (pending > 0) steps.push({ kind: 'write' });
    held = 0;
    pending = 0;
  };
  for (const { id, size } of sizes) {
    if (size > limits.alone) {
      writeAll();
      steps.push({ kind: 'alone', id });
      continue;
    }
    if (held + readBytes + size > limits.held) writeAll();
    if (readBytes + size > limits.read) read();
    reading.push(id);
    readBytes += size;
  }
  writeAll();
  return steps;
}

/**
 * How long the walk tries for a map it comes to after one with a later id
 * (one it finds on going over the tables again), in milliseconds: it never
 * waits for such a map, which a write locking maps in id order, as a move
 * between two maps does, may hold while it waits for the later one the
 * walk holds; it tries again a moment at a time, and past this ends as the
 * change being busy (MapNotTaken), which lets the write go on.
 */
export const OUT_OF_ORDER = { tryMs: 5_000 };

/** A map the walk came to out of id order and could not take in time: answered as the change being busy, as a lock wait that ran out is (lockWaitRanOut). */
export class MapNotTaken extends Error {
  readonly code = '55P03';

  constructor(readonly mapId: string) {
    super('A map the game system walk came to after a later one was held by another write');
  }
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

  /**
   * A map's tokens brought, as `bring` answers for each labelled with the
   * package. A value written into the notes takes up to twenty times what it
   * did as a value, and a map's tokens hold only so much together
   * (utils/tokensHeld.ts). So past that by WRITTEN_PAST_TOKENS_LIMIT, or as
   * far past what a map that held more already did, the last of them are given
   * their stat blocks with nothing written into them, and counted as cut.
   */
  const planMap = (id: string, campaignId: string, digest: string, stored: Prisma.JsonValue): MapPlan | null => {
    if (!Array.isArray(stored)) return null;
    const plan: MapPlan = { id, campaignId, digest, tokens: null, carrying: 0, brought: { moved: 0, cut: 0 } };
    /** The tokens that change, by their place. Once what is written into them passes the limit by itself, the rest is not kept (`whole` is null). */
    const changing: { at: number; bare: Record<string, unknown>; whole: Record<string, unknown> | null; cut: boolean; holdsText: boolean }[] = [];
    const limit = Math.max(MAX_TOKENS_BYTES, bytesOnceStored(stored)) + WRITTEN_PAST_TOKENS_LIMIT;
    let text = 0;
    for (const [at, token] of stored.entries()) {
      if (!isRecord(token) || !labelledWith(token.statBlock, system)) continue;
      plan.carrying += 1;
      const result = bring('token', token.statBlock);
      if (result === null) continue;
      const { statBlock, bare, cut } = result;
      const bytes = bytesOnceStored(statBlock) - bytesOnceStored(bare);
      text += bytes;
      changing.push({ at, bare, whole: text > limit ? null : statBlock, cut, holdsText: bytes > 0 });
    }
    if (changing.length === 0) return plan;
    /** The map's tokens where the first so many of those that change hold what is written into them. */
    const tokensWith = (first: number): unknown[] => {
      const tokens: unknown[] = [...stored];
      for (const [i, { at, bare, whole }] of changing.entries()) {
        const token = stored[at];
        if (isRecord(token)) tokens[at] = { ...token, statBlock: i < first && whole !== null ? whole : bare };
      }
      return tokens;
    };
    const fit = mostThatFit(changing.filter(({ whole }) => whole !== null).length, tokensWith, limit);
    plan.tokens = tokensWith(fit);
    plan.brought = { moved: changing.length, cut: changing.filter(({ cut, holdsText }, i) => cut || (holdsText && i >= fit)).length };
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

  /** The latest map by id the walk holds the lock of; a map before it is taken without waiting (OUT_OF_ORDER). */
  let latestLocked: string | null = null;
  const lockMap = async (mapId: string): Promise<void> => {
    if (latestLocked === null || mapId > latestLocked) {
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}))`;
      latestLocked = mapId;
      return;
    }
    const until = Date.now() + OUT_OF_ORDER.tryMs;
    for (;;) {
      const [{ taken }] = await db.$queryRaw<{ taken: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext(${mapId})) AS taken`;
      if (taken) return;
      if (Date.now() >= until) throw new MapNotTaken(mapId);
      await new Promise((resolve) => { setTimeout(resolve, 50); });
    }
  };

  /** A map read and brought under its lock, and written. */
  const bringLocked = async (mapId: string): Promise<void> => {
    await lockMap(mapId);
    const map = await db.map.findUnique({ where: { id: mapId }, select: { tokens: true, campaignId: true } });
    const plan = map === null ? null : planMap(mapId, map.campaignId, '', map.tokens);
    if (plan !== null) await store(plan);
  };

  /** The second step: each map locked, and written as the first step brought it where its tokens are as they were read, or read and brought again. */
  const writeMaps = async (plans: MapPlan[]): Promise<void> => {
    for (const plan of plans) {
      await pace.row();
      await lockMap(plan.id);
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
    const fresh = ids.filter((id) => !seen.maps.has(id)).sort();
    for (const id of fresh) seen.maps.add(id);
    if (fresh.length === 0) return;
    const sizes = (await db.$queryRaw<{ id: string; size: number | bigint }[]>`
      SELECT id, octet_length("tokens"::text) AS size FROM "Map" WHERE id = ANY(${fresh}::text[])`)
      .map((row) => ({ id: row.id, size: Number(row.size) }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    let plans: MapPlan[] = [];
    for (const step of mapSteps(sizes)) {
      if (step.kind === 'alone') {
        await pace.row();
        if (write) {
          await bringLocked(step.id);
          continue;
        }
        const map = await db.map.findUnique({ where: { id: step.id }, select: { tokens: true, campaignId: true } });
        const plan = map === null ? null : planMap(step.id, map.campaignId, '', map.tokens);
        if (plan !== null) await store(plan);
        continue;
      }
      if (step.kind === 'write') {
        if (write) await writeMaps(plans);
        plans = [];
        continue;
      }
      const rows = await db.$queryRaw<MapRead[]>`
        SELECT id, "campaignId", "tokens", md5("tokens"::text) AS digest
        FROM "Map" WHERE id = ANY(${step.ids}::text[])`;
      rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      for (const row of rows) {
        await pace.row();
        const plan = planMap(row.id, row.campaignId, row.digest, row.tokens);
        if (plan === null) continue;
        if (write) plans.push(plan);
        else await store(plan);
      }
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
  return { carrying, brought, campaigns };
}
