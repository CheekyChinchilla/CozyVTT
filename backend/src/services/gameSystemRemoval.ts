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
 *                         its GM-only values are dropped, counted first. What
 *                         a Flexible sheet cannot hold goes, whole, to another
 *                         note of the campaign's GM, or for a character in no
 *                         campaign onto further characters of its owner.
 *   character templates   Flexible sheets with the record; a template never
 *                         keeps GM-only values, and any it holds are dropped,
 *                         counted. What a Flexible sheet cannot hold goes
 *                         onto further templates of the same author.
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
 * are what the removal then converts, and the removal counts as it writes. Rows are read a batch at a time, so a
 * server of thousands of characters is never read into memory at once.
 */

import type { Prisma } from '@prisma/client';
import { toJson } from '../utils/prisma-json';
import type { Pace } from './walkPace';
import { creatureAsNoSystem, furtherSheets, gmNotesFor, sheetToFlexible, type ConversionSource, type ConvertedRecord } from '../game-systems/packageConversion';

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
  /** Characters in a campaign holding more than a Flexible sheet can: the rest of each goes to a note of the campaign's GM. */
  restToGmNotes: number;
  /** Characters in no campaign and templates holding more than a Flexible sheet can: the rest of each goes onto further sheets. */
  restToFurtherSheets: number;
  /** Characters in a campaign whose sheet could not be converted part by part: every value of each goes to a note of the campaign's GM. */
  everyValueToGmNotes: number;
  /** Personal notes the removal writes for the campaigns' GMs: GM-only values, the rest of a sheet, or every value. */
  notesCreated: number;
  /** Further characters made for the rest of characters in no campaign. */
  furtherCharactersCreated: number;
  /** Further templates made for the rest of templates, which everyone can see. */
  furtherTemplatesCreated: number;
}

const NO_COUNTS = (): RemovalCounts => ({
  campaigns: 0, characters: 0, characterTemplates: 0, creatureTemplates: 0, tokenTemplates: 0, tokens: 0,
  gmOnlyToNotes: 0, gmOnlyDropped: 0, creatureValuesCut: 0, restToGmNotes: 0, restToFurtherSheets: 0, everyValueToGmNotes: 0,
  notesCreated: 0, furtherCharactersCreated: 0, furtherTemplatesCreated: 0,
});

/** Whether anything is on the package: a campaign, a sheet, a creature, a token template or a token. */
export function anythingOn(counts: RemovalCounts): boolean {
  return counts.campaigns + counts.characters + counts.characterTemplates + counts.creatureTemplates + counts.tokenTemplates + counts.tokens > 0;
}

/** What a removal converts by: the package's definition and its formulas, read, or the sheets alone where it cannot be read. */
export type RemovalSource = ConversionSource;

/** A campaign a removal took off the package, with the settings its open pages are sent again. */
export interface ConvertedCampaign {
  id: string;
  name: string;
  description: string | null;
  chatCooldownEnabled: boolean;
  chatCooldownSeconds: number;
  playersMayDraw: boolean;
}

/** How many rows are read at a time. */
const BATCH = 200;

/** How many characters or templates are read at a time: each sheet can be as large as a request. */
const SHEET_BATCH = 20;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether a stat block is labelled with the package: its own `gameSystem` is the package's id. */
function labelledWith(statBlock: unknown, id: string): statBlock is Readonly<Record<string, unknown>> {
  return isRecord(statBlock) && Object.prototype.hasOwnProperty.call(statBlock, 'gameSystem') && statBlock.gameSystem === id;
}

/** A labelled stat block as it is kept once the package is gone, and whether its notes could not hold all its values. */
function creatureConverted(source: RemovalSource, statBlock: Readonly<Record<string, unknown>>): { statBlock: Record<string, unknown>; cut: boolean } {
  return creatureAsNoSystem(source.definition, statBlock);
}

/** What a removal is to do: count, or write the conversion; either with the record a converted sheet holds, which a count never keeps. */
interface Walk {
  write: boolean;
  record: ConvertedRecord;
  /** Called before each row and each map (services/walkPace.ts). */
  pace: Pace;
}

/**
 * Goes over everything on the package `id`, converting each thing as it
 * goes when `walk.write`, and answers the counts. A count converts each sheet as the
 * removal would, with the same record, so it counts what the removal does.
 */
async function walkPackage(db: Db, id: string, source: RemovalSource, walk: Walk): Promise<{ counts: RemovalCounts; campaigns: ConvertedCampaign[] }> {
  const counts = NO_COUNTS();
  const { write, record, pace } = walk;
  const now = new Date(record.convertedAt);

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
    if (write) await db.$queryRaw`SELECT id FROM "Character" WHERE "gameSystem" = ${id} AND id > ${after} ORDER BY id LIMIT ${SHEET_BATCH} FOR UPDATE`;
    const rows = await db.character.findMany({
      where: { gameSystem: id, id: { gt: after } }, orderBy: { id: 'asc' }, take: SHEET_BATCH, select: { id: true, name: true, userId: true, campaignId: true, data: true },
    });
    if (rows.length === 0) break;
    after = rows[rows.length - 1].id;
    for (const row of rows) {
      await pace.row();
      counts.characters++;
      const { campaignId } = row;
      const result = sheetToFlexible(source, row.data, record, { keepPlayerName: true, inCampaign: campaignId !== null });
      if (result.every) counts.everyValueToGmNotes++;
      else if (campaignId === null) counts.gmOnlyDropped += result.gmOnly.values;
      else counts.gmOnlyToNotes += result.gmOnly.values;
      if (result.rest !== '') {
        if (campaignId === null) counts.restToFurtherSheets++;
        else counts.restToGmNotes++;
      }
      // What this one sheet adds, written before the next is converted, so no more than one sheet's is held at once.
      if (campaignId === null) {
        const further = furtherSheets({ name: row.name, text: result.rest, record });
        counts.furtherCharactersCreated += further.length;
        if (!write) continue;
        await db.character.update({ where: { id: row.id }, data: { gameSystem: null, data: toJson(result.sheet) } });
        for (const sheet of further) await db.character.create({ data: { userId: row.userId, name: sheet.name, gameSystem: null, data: toJson(sheet.sheet) } });
        continue;
      }
      const noted = { characterName: row.name, packageName: record.name, version: record.version, date: now };
      const notes = [
        ...gmNotesFor({ ...noted, text: result.gmOnly.text, kind: result.every ? 'every' : 'gmOnly' }),
        ...gmNotesFor({ ...noted, text: result.rest, kind: 'rest' }),
      ];
      counts.notesCreated += notes.length;
      if (!write) continue;
      await db.character.update({ where: { id: row.id }, data: { gameSystem: null, data: toJson(result.sheet) } });
      const userId = await gmOf(campaignId);
      if (userId === null || notes.length === 0) continue;
      await db.personalNote.createMany({ data: notes.map((note) => ({ userId, campaignId, title: note.title, content: note.content })) });
    }
  }

  // ── Character templates ──
  after = '';
  for (;;) {
    if (write) await db.$queryRaw`SELECT id FROM "CharacterTemplate" WHERE "gameSystem" = ${id} AND id > ${after} ORDER BY id LIMIT ${SHEET_BATCH} FOR UPDATE`;
    const rows = await db.characterTemplate.findMany({
      where: { gameSystem: id, id: { gt: after } }, orderBy: { id: 'asc' }, take: SHEET_BATCH, select: { id: true, name: true, description: true, createdById: true, data: true },
    });
    if (rows.length === 0) break;
    after = rows[rows.length - 1].id;
    for (const row of rows) {
      await pace.row();
      counts.characterTemplates++;
      const result = sheetToFlexible(source, row.data, record, { keepPlayerName: false, inCampaign: false });
      counts.gmOnlyDropped += result.gmOnly.values;
      if (result.rest !== '') counts.restToFurtherSheets++;
      // A template has no campaign and so no GM to keep a note: the rest goes onto further templates of its author, the last resort, named as the rest and counted.
      const further = furtherSheets({ name: row.name, text: result.rest, record });
      counts.furtherTemplatesCreated += further.length;
      if (!write) continue;
      await db.characterTemplate.update({ where: { id: row.id }, data: { gameSystem: null, data: toJson(result.sheet) } });
      for (const sheet of further) {
        await db.characterTemplate.create({ data: { name: sheet.name, description: row.description, gameSystem: null, data: toJson(sheet.sheet), createdById: row.createdById } });
      }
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
      await pace.row();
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
      await pace.row();
      if (!labelledWith(row.statBlock, id)) continue;
      counts.tokenTemplates++;
      const converted = creatureConverted(source, row.statBlock);
      if (converted.cut) counts.creatureValuesCut++;
      if (write) await db.tokenTemplate.update({ where: { id: row.id }, data: { statBlock: toJson(converted.statBlock) } });
    }
  }

  // ── Tokens, on any map: a map's tokens are one list, read only where the database finds one labelled ──
  const labelled = JSON.stringify([{ statBlock: { gameSystem: id } }]);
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
      if (!isRecord(token) || !labelledWith(token.statBlock, id)) return token;
      counts.tokens++;
      const converted = creatureConverted(source, token.statBlock);
      if (converted.cut) counts.creatureValuesCut++;
      changed = true;
      return { ...token, statBlock: converted.statBlock };
    });
    if (write && changed) await db.map.update({ where: { id: mapId }, data: { tokens: toJson(tokens) } });
  }

  // ── Campaigns ──
  const onPackage = await db.campaign.findMany({
    where: { gameSystem: id },
    select: { id: true, name: true, description: true, chatCooldownEnabled: true, chatCooldownSeconds: true, playersMayDraw: true },
  });
  counts.campaigns = onPackage.length;
  if (write && onPackage.length > 0) await db.campaign.updateMany({ where: { gameSystem: id }, data: { gameSystem: null } });
  return { counts, campaigns: onPackage };
}

/** What is on the package and what removing it would do, counted without writing, each sheet converted with `record` as the removal would. */
export async function countRemoval(db: Db, id: string, source: RemovalSource, record: ConvertedRecord, pace: Pace): Promise<RemovalCounts> {
  return (await walkPackage(db, id, source, { write: false, record, pace })).counts;
}

/**
 * Converts everything on the package, in the transaction `db` holds the
 * package row's lock in, and answers what it converted and the campaigns
 * it took off the package.
 */
export async function convertForRemoval(
  db: Db, id: string, source: RemovalSource, record: ConvertedRecord, pace: Pace,
): Promise<{ counts: RemovalCounts; campaigns: ConvertedCampaign[] }> {
  return walkPackage(db, id, source, { write: true, record, pace });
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
