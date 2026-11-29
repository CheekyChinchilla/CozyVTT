/**
 * Removing a game system package that something is on: what is on it, as
 * the administrator's confirmation lists it, and the conversion of each
 * thing on it in the removal's transaction, under the package row's lock
 * (removeGameSystem in services/installedGameSystems.ts).
 *
 *   characters            Flexible sheets (game-systems/packageConversion.ts),
 *                         with the record of their conversion; the parts for
 *                         the GM alone go to a personal note of the campaign's
 *                         GM, titled with the character's name and the
 *                         package's. A character in no campaign has no GM, and
 *                         its GM-only values are dropped, counted first.
 *   character templates   Flexible sheets with the record; a template never
 *                         keeps GM-only values, and any it holds are dropped,
 *                         counted.
 *   campaigns             no game system
 *   creature templates    whose row names the package, or whose stat block is
 *                         labelled with it: the row names no system, and a
 *                         labelled stat block names none, its values written
 *                         into its notes, as far as the notes limit allows
 *   token templates, and  whose stat block is labelled with it, on any map of
 *   tokens                any campaign: the same
 *
 * Each row is converted from what it holds once its lock is taken: a
 * character, template or creature by its row lock, a map's tokens by the
 * map's lock, which every write to a map's tokens takes (utils/mapTokens.ts).
 * A save that was under way waits, and a save that read the row before it
 * was converted is refused when it writes (routes/characters.ts).
 *
 * The same walk counts without writing, for the confirmation, so the counts
 * are what the removal then converts. Rows are read a batch at a time, so a
 * server of thousands of characters is never read into memory at once.
 */

import type { Prisma } from '@prisma/client';
import type { SystemPackage } from '../validators/systemPackage/schema';
import type { PackageSheet } from '../utils/rules/packageSheet';
import { toJson } from '../utils/prisma-json';
import { creatureAsNoSystem, gmNotesFor, sheetToFlexible, type ConvertedRecord } from '../game-systems/packageConversion';

type Db = Prisma.TransactionClient;

/** What is on a package, and what its removal does with what the GM alone reads. */
export interface RemovalCounts {
  campaigns: number;
  characters: number;
  characterTemplates: number;
  /** Creature templates whose row names the package, or whose stat block is labelled with it. */
  creatureTemplates: number;
  /** Token templates whose stat block is labelled with the package. */
  tokenTemplates: number;
  /** Tokens whose stat block is labelled with the package, on any map. */
  tokens: number;
  /** GM-only values of characters in a campaign, each a part that holds one, written to a note of the campaign's GM. */
  gmOnlyToNotes: number;
  /** GM-only values of characters in no campaign, and any a template holds, which are dropped. */
  gmOnlyDropped: number;
  /** Creatures, token templates and tokens whose notes cannot hold all their values, which are cut to the notes limit. */
  creatureValuesCut: number;
  /** Characters and templates that hold more than a Flexible sheet can; while there is one, nothing is removed. */
  tooLarge: number;
}

const NO_COUNTS = (): RemovalCounts => ({
  campaigns: 0, characters: 0, characterTemplates: 0, creatureTemplates: 0, tokenTemplates: 0, tokens: 0,
  gmOnlyToNotes: 0, gmOnlyDropped: 0, creatureValuesCut: 0, tooLarge: 0,
});

/** Whether anything is on the package: a campaign, a sheet, a creature, a token template or a token. */
export function anythingOn(counts: RemovalCounts): boolean {
  return counts.campaigns + counts.characters + counts.characterTemplates + counts.creatureTemplates + counts.tokenTemplates + counts.tokens > 0;
}

/** A package's definition, and its formulas read, which a sheet is converted by. */
export interface RemovalSource {
  definition: SystemPackage;
  sheet: PackageSheet;
}

/** A campaign a removal took off the package, with what its live table is sent again. */
export interface ConvertedCampaign {
  id: string;
  name: string;
  description: string | null;
  chatCooldownEnabled: boolean;
  chatCooldownSeconds: number;
  playersMayDraw: boolean;
  /** The table's map, when the removal changed a token on it. */
  changedMapId: string | null;
}

/** Thrown inside the removal's transaction for a sheet a Flexible sheet cannot hold, which undoes everything. */
export class SheetTooLarge extends Error {}

/** How many rows are read at a time. */
const BATCH = 200;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether a stat block is labelled with the package: its own `gameSystem` is the package's id. */
function labelledWith(statBlock: unknown, id: string): statBlock is Readonly<Record<string, unknown>> {
  return isRecord(statBlock) && Object.prototype.hasOwnProperty.call(statBlock, 'gameSystem') && statBlock.gameSystem === id;
}

/** A labelled stat block as it is kept once the package is gone, and whether its notes could not hold all its values. */
function creatureConverted(source: RemovalSource | null, statBlock: Readonly<Record<string, unknown>>): { statBlock: Record<string, unknown>; cut: boolean } | null {
  return source === null ? null : creatureAsNoSystem(source.definition, statBlock);
}

/** What a removal is to do: count only, or write the conversion with this record. */
type Walk = { write: false } | { write: true; record: ConvertedRecord; now: Date };

/**
 * Goes over everything on the package `id`, converting each thing as it
 * goes when `walk.write`, and answers the counts. `source` is null for a
 * package whose stored definition cannot be read: then nothing is converted
 * and only what is on it is counted. A sheet too large for a Flexible sheet
 * is counted, and when writing throws SheetTooLarge.
 */
async function walkPackage(db: Db, id: string, source: RemovalSource | null, walk: Walk): Promise<{ counts: RemovalCounts; campaigns: ConvertedCampaign[] }> {
  const counts = NO_COUNTS();
  const write = walk.write;

  // ── Characters ──
  const gms = new Map<string, string>();
  /** The GM of a campaign: the one seated first, or the campaign's owner where nobody holds the seat. */
  const gmOf = async (campaignId: string): Promise<string | null> => {
    const known = gms.get(campaignId);
    if (known !== undefined) return known;
    const seated = await db.campaignMembership.findFirst({
      where: { campaignId, role: 'GM' }, orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }], select: { userId: true },
    });
    const userId = seated?.userId ?? (await db.campaign.findUnique({ where: { id: campaignId }, select: { ownerId: true } }))?.ownerId ?? null;
    if (userId !== null) gms.set(campaignId, userId);
    return userId;
  };

  let after = '';
  for (;;) {
    if (write) await db.$queryRaw`SELECT id FROM "Character" WHERE "gameSystem" = ${id} AND id > ${after} ORDER BY id LIMIT ${BATCH} FOR UPDATE`;
    const rows = await db.character.findMany({
      where: { gameSystem: id, id: { gt: after } }, orderBy: { id: 'asc' }, take: BATCH, select: { id: true, name: true, campaignId: true, data: true },
    });
    if (rows.length === 0) break;
    after = rows[rows.length - 1].id;
    const notes: Prisma.PersonalNoteCreateManyInput[] = [];
    for (const row of rows) {
      counts.characters++;
      if (source === null) continue;
      const result = sheetToFlexible(source, row.data, write ? walk.record : RECORD_FOR_COUNTING, { keepPlayerName: true });
      if (!result.ok) {
        counts.tooLarge++;
        if (write) throw new SheetTooLarge();
        continue;
      }
      if (row.campaignId === null) counts.gmOnlyDropped += result.gmOnly.values;
      else counts.gmOnlyToNotes += result.gmOnly.values;
      if (!write) continue;
      await db.character.update({ where: { id: row.id }, data: { gameSystem: null, data: toJson(result.sheet) } });
      if (row.campaignId === null || result.gmOnly.text === '') continue;
      const userId = await gmOf(row.campaignId);
      if (userId === null) continue;
      const kept = gmNotesFor({ characterName: row.name, packageName: source.definition.name, version: source.definition.version, date: walk.now, text: result.gmOnly.text });
      for (const note of kept) notes.push({ userId, campaignId: row.campaignId, title: note.title, content: note.content });
    }
    if (notes.length > 0) await db.personalNote.createMany({ data: notes });
  }

  // ── Character templates ──
  after = '';
  for (;;) {
    if (write) await db.$queryRaw`SELECT id FROM "CharacterTemplate" WHERE "gameSystem" = ${id} AND id > ${after} ORDER BY id LIMIT ${BATCH} FOR UPDATE`;
    const rows = await db.characterTemplate.findMany({
      where: { gameSystem: id, id: { gt: after } }, orderBy: { id: 'asc' }, take: BATCH, select: { id: true, data: true },
    });
    if (rows.length === 0) break;
    after = rows[rows.length - 1].id;
    for (const row of rows) {
      counts.characterTemplates++;
      if (source === null) continue;
      const result = sheetToFlexible(source, row.data, write ? walk.record : RECORD_FOR_COUNTING, { keepPlayerName: false });
      if (!result.ok) {
        counts.tooLarge++;
        if (write) throw new SheetTooLarge();
        continue;
      }
      counts.gmOnlyDropped += result.gmOnly.values;
      if (write) await db.characterTemplate.update({ where: { id: row.id }, data: { gameSystem: null, data: toJson(result.sheet) } });
    }
  }

  // ── Creature templates: named for the package, or labelled with it ──
  const creatureWhere = { OR: [{ gameSystem: id }, { statBlock: { path: ['gameSystem'], equals: id } }] } satisfies Prisma.CreatureTemplateWhereInput;
  after = '';
  for (;;) {
    if (write) {
      await db.$queryRaw`
        SELECT id FROM "CreatureTemplate"
        WHERE ("gameSystem" = ${id} OR "statBlock"->>'gameSystem' = ${id}) AND id > ${after}
        ORDER BY id LIMIT ${BATCH} FOR UPDATE`;
    }
    const rows = await db.creatureTemplate.findMany({
      where: { AND: [creatureWhere, { id: { gt: after } }] }, orderBy: { id: 'asc' }, take: BATCH, select: { id: true, gameSystem: true, statBlock: true },
    });
    if (rows.length === 0) break;
    after = rows[rows.length - 1].id;
    for (const row of rows) {
      counts.creatureTemplates++;
      const converted = labelledWith(row.statBlock, id) ? creatureConverted(source, row.statBlock) : null;
      if (converted?.cut === true) counts.creatureValuesCut++;
      if (!write) continue;
      await db.creatureTemplate.update({
        where: { id: row.id },
        data: { ...(row.gameSystem === id ? { gameSystem: null } : {}), ...(converted === null ? {} : { statBlock: toJson(converted.statBlock) }) },
      });
    }
  }

  // ── Token templates ──
  after = '';
  for (;;) {
    if (write) await db.$queryRaw`SELECT id FROM "TokenTemplate" WHERE "statBlock"->>'gameSystem' = ${id} AND id > ${after} ORDER BY id LIMIT ${BATCH} FOR UPDATE`;
    const rows = await db.tokenTemplate.findMany({
      where: { statBlock: { path: ['gameSystem'], equals: id }, id: { gt: after } }, orderBy: { id: 'asc' }, take: BATCH, select: { id: true, statBlock: true },
    });
    if (rows.length === 0) break;
    after = rows[rows.length - 1].id;
    for (const row of rows) {
      if (!labelledWith(row.statBlock, id)) continue;
      counts.tokenTemplates++;
      const converted = creatureConverted(source, row.statBlock);
      if (converted?.cut === true) counts.creatureValuesCut++;
      if (write && converted !== null) await db.tokenTemplate.update({ where: { id: row.id }, data: { statBlock: toJson(converted.statBlock) } });
    }
  }

  // ── Tokens, on any map: a map's tokens are one list, read only where the database finds one labelled ──
  const labelled = JSON.stringify([{ statBlock: { gameSystem: id } }]);
  const maps = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Map" WHERE jsonb_typeof("tokens") = 'array' AND "tokens" @> ${labelled}::jsonb ORDER BY id`;
  const changedMaps = new Set<string>();
  for (const { id: mapId } of maps) {
    // The lock every write to a map's tokens takes (utils/mapTokens.ts), so none is lost.
    if (write) await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}))`;
    const map = await db.map.findUnique({ where: { id: mapId }, select: { tokens: true } });
    if (map === null || !Array.isArray(map.tokens)) continue;
    let changed = false;
    const tokens = map.tokens.map((token) => {
      if (!isRecord(token) || !labelledWith(token.statBlock, id)) return token;
      counts.tokens++;
      const converted = creatureConverted(source, token.statBlock);
      if (converted === null) return token;
      if (converted.cut) counts.creatureValuesCut++;
      changed = true;
      return { ...token, statBlock: converted.statBlock };
    });
    if (write && changed) {
      await db.map.update({ where: { id: mapId }, data: { tokens: toJson(tokens) } });
      changedMaps.add(mapId);
    }
  }

  // ── Campaigns ──
  const onPackage = await db.campaign.findMany({
    where: { gameSystem: id },
    select: { id: true, name: true, description: true, chatCooldownEnabled: true, chatCooldownSeconds: true, playersMayDraw: true, currentMapId: true },
  });
  counts.campaigns = onPackage.length;
  if (write && onPackage.length > 0) await db.campaign.updateMany({ where: { gameSystem: id }, data: { gameSystem: null } });
  const campaigns = onPackage.map(({ currentMapId, ...campaign }) => ({
    ...campaign,
    changedMapId: currentMapId !== null && changedMaps.has(currentMapId) ? currentMapId : null,
  }));
  return { counts, campaigns };
}

/** The record a count is converted with: what it says is never kept. */
const RECORD_FOR_COUNTING: ConvertedRecord = { gameSystem: 'counting', name: '', version: '', convertedAt: new Date(0).toISOString() };

/** What is on the package and what removing it would do, counted without writing. */
export async function countRemoval(db: Db, id: string, source: RemovalSource | null): Promise<RemovalCounts> {
  return (await walkPackage(db, id, source, { write: false })).counts;
}

/**
 * Converts everything on the package, in the transaction `db` holds the
 * package row's lock in, and answers what it converted and the campaigns
 * it took off the package. Throws SheetTooLarge, which undoes everything,
 * for a sheet a Flexible sheet cannot hold.
 */
export async function convertForRemoval(db: Db, id: string, source: RemovalSource, record: ConvertedRecord): Promise<{ counts: RemovalCounts; campaigns: ConvertedCampaign[] }> {
  return walkPackage(db, id, source, { write: true, record, now: new Date(record.convertedAt) });
}

/** Whether anything names the package or carries a stat block labelled with it, asked of the database alone. */
export async function somethingOn(db: Db, id: string): Promise<boolean> {
  const labelledStatBlock = { statBlock: { path: ['gameSystem'], equals: id } } satisfies Prisma.TokenTemplateWhereInput;
  if ((await db.campaign.count({ where: { gameSystem: id } })) > 0) return true;
  if ((await db.character.count({ where: { gameSystem: id } })) > 0) return true;
  if ((await db.characterTemplate.count({ where: { gameSystem: id } })) > 0) return true;
  if ((await db.creatureTemplate.count({ where: { OR: [{ gameSystem: id }, labelledStatBlock] } })) > 0) return true;
  if ((await db.tokenTemplate.count({ where: labelledStatBlock })) > 0) return true;
  const labelled = JSON.stringify([{ statBlock: { gameSystem: id } }]);
  const maps = await db.$queryRaw<{ found: number }[]>`
    SELECT 1 AS found FROM "Map" WHERE jsonb_typeof("tokens") = 'array' AND "tokens" @> ${labelled}::jsonb LIMIT 1`;
  return maps.length > 0;
}
