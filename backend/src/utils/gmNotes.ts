/**
 * GM's Notes: the parts of a character sheet that only the GM of the
 * character's campaign reads and writes.
 *
 * A game system's rules list them as top-level keys of the sheet
 * (`gmOnlyFields`). Of the systems CozyVTT ships, the Horror d100 sheet has
 * one, its `notes`, which the editor labels GM's Notes; a game system
 * package lists every stored part it marks for the GM only. Every route and
 * event that sends a sheet passes it through `characterForReader`, every
 * save by anyone else keeps each of them as stored (`sheetKeepingGmNotes`),
 * and a character entering a different campaign has them all cleared
 * (`clearGmNotes`): they were the last campaign's GM's, and a player who
 * moved their character into a campaign they run would otherwise be its GM
 * and read them. A package's GM-only number fields then hold the package's
 * defaults, as they do on a new character (`sheetWithGmDefaults`).
 *
 * A row may name an installed system the registry does not hold
 * (`systemIsHeld`): a package that is not loaded. Which of its keys are the
 * GM's nothing here can know, so `characterForReader` sends its sheet to the
 * GM alone and an empty one to everyone else, and `clearGmNotes` refuses.
 * The other functions take a system the registry holds, or an entry: every
 * route and handler that would change, copy or move such a sheet refuses
 * first (`sheetUnavailable`).
 *
 * A package sheet's record of values no longer on the sheet
 * (game-systems/retiredValues.ts) keeps a value of a GM-only part marked
 * as the GM's, and the same rules apply to it: everyone but the GM is sent
 * the record without it, and it is cleared where the GM-only parts are. A
 * save keeps the record as stored whoever saves, so it is kept across a
 * player's save as the GM-only parts are.
 *
 * They stay inside the stored sheet, so the schema, exports and imports
 * are unchanged. A database backup keeps them; a campaign export carries no
 * character sheets.
 */

import type { Prisma } from '@prisma/client';
import { systemEntry, systemIsHeld, type SystemEntry } from '../game-systems/registry';
import { sheetWithoutGmOnlyRetired } from '../game-systems/retiredValues';
import { prisma } from '../config/database';
import { toJson } from './prisma-json';

/**
 * The game system of a sheet: what its stored row holds, which the registry
 * answers for, or a registry entry itself.
 */
export type SheetSystem = string | null | SystemEntry;

function entryOf(system: SheetSystem): SystemEntry {
  return typeof system === 'object' && system !== null ? system : systemEntry(system);
}

type Sheet = Record<string, unknown>;

function isPlainObject(value: unknown): value is Sheet {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Whether the sheet holds the key itself. A key named as a member of every
 * object (`constructor`, `toString`) is one only where the sheet has it.
 */
function holds(sheet: Sheet, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(sheet, key);
}

/**
 * A sheet made of these keys and values, each a key of its own: one named
 * `__proto__` is written as any other and never sets what the sheet inherits.
 */
function sheetOf(entries: [string, unknown][]): Sheet {
  return Object.fromEntries(entries);
}

/** The sheet with every key in `keys` it holds taken out; any other sheet as it is, the same value. */
function withoutKeys<T>(keys: readonly string[], data: T): T {
  if (!isPlainObject(data) || !keys.some((key) => holds(data, key))) return data;
  return sheetOf(Object.entries(data).filter(([key]) => !keys.includes(key))) as T;
}

/**
 * The sheet with every GM-only key it holds taken out, and for a package's
 * sheet every value of its record of values no longer on the sheet that
 * only the GM was sent; any other sheet as it is, the same value.
 */
export function sheetWithoutGmNotes<T>(system: SheetSystem, data: T): T {
  const entry = entryOf(system);
  const without = withoutKeys(entry.rules.gmOnlyFields, data);
  return entry.kind === 'package' ? sheetWithoutGmOnlyRetired(without) : without;
}

/**
 * A new sheet of a package with each of its number fields only the GM reads
 * that the sheet does not hold set to the package's default, as a starting
 * sheet carries it; any other sheet as it is, the same value. A character
 * starts so however it is made, and enters a campaign so once the last
 * campaign's GM's values are cleared: a create by anyone but the GM, a copy
 * and a move take every GM-only key out first, so the default replaces what
 * they sent or held. The defaults are the package's, which every reader of
 * the package is sent; the value is the GM's to change from then on.
 */
export function sheetWithGmDefaults<T>(system: SheetSystem, data: T): T {
  const entry = entryOf(system);
  if (entry.kind !== 'package' || !isPlainObject(data)) return data;
  const missing = entry.gmOnlyDefaults.filter(([key]) => !holds(data, key));
  if (missing.length === 0) return data;
  return sheetOf([...Object.entries(data), ...missing.map(([key, value]): [string, unknown] => [key, value])]) as T;
}

/**
 * The sheet a save by someone other than the GM stores: what they sent,
 * with each GM-only key as it was stored, whatever they sent for it. One the
 * stored sheet does not hold is not stored.
 */
export function sheetKeepingGmNotes(system: SheetSystem, incoming: unknown, stored: unknown): unknown {
  const entry = entryOf(system);
  const keys = entry.rules.gmOnlyFields;
  if (keys.length === 0 || !isPlainObject(incoming)) return incoming;
  // The record of values no longer on the sheet is the stored one on every save (sheetKeepingRetired).
  const without = withoutKeys(keys, incoming);
  if (!isPlainObject(stored)) return without;
  const kept = Object.entries(stored).filter(([key]) => keys.includes(key));
  if (kept.length === 0) return without;
  // In the order the system lists them.
  kept.sort(([a], [b]) => keys.indexOf(a) - keys.indexOf(b));
  return sheetOf([...Object.entries(without), ...kept]);
}

/**
 * The character as this reader is sent it: anyone but the GM without any
 * GM-only key. The GM of a system CozyVTT ships always gets each as text,
 * empty when nothing is written yet, so the editor knows to offer the box.
 * The GM of a package's character gets the sheet as stored: an empty part is
 * the package's to describe, and a part is not always text. A Horror d100
 * sheet still in the shape before 1.7.0 is sent converted, and nothing is
 * written.
 *
 * A sheet of a system the registry does not hold is sent to the GM as
 * stored and to anyone else empty: nothing says which keys are the GM's.
 *
 * `entry` is the registry's answer for the row's system unless one is given.
 */
export function characterForReader<C extends { gameSystem: string | null; data: Prisma.JsonValue }>(
  stored: C,
  isGm: boolean,
  given?: SystemEntry
): C {
  if (given === undefined && sheetUnavailable(stored.gameSystem)) return isGm ? stored : { ...stored, data: {} };
  const entry = given ?? systemEntry(stored.gameSystem);
  // A sheet still in an older shape is sent converted.
  const data = entry.sheetConversion?.asRead(stored.data) ?? stored.data;
  const character = data === stored.data ? stored : { ...stored, data };
  const keys = entry.rules.gmOnlyFields;
  const sheet = character.data;
  // A package's record may keep the GM's values of a part that is no GM's, or no part, now.
  if (!isGm && entry.kind === 'package') return { ...character, data: sheetWithoutGmNotes(entry, character.data) };
  if (keys.length === 0 || !isPlainObject(sheet)) return character;
  if (!isGm) return { ...character, data: sheetWithoutGmNotes(entry, character.data) };
  if (entry.kind === 'package') return character;
  const unwritten = keys.filter((key) => !holds(sheet, key) || typeof sheet[key] !== 'string');
  if (unwritten.length === 0) return character;
  const empty = (key: string): [string, unknown] => [key, ''];
  const offered = sheetOf([
    // One the sheet holds as something else keeps its place.
    ...Object.entries(sheet).map(([key, value]): [string, unknown] => (unwritten.includes(key) ? empty(key) : [key, value])),
    ...unwritten.filter((key) => !holds(sheet, key)).map(empty),
  ]);
  return { ...character, data: offered as Prisma.JsonObject };
}

/**
 * Clear a character's GM's Notes, every GM-only key of its sheet, for a
 * character entering a campaign it was not in: they belong to the GM of the
 * campaign it came from, or of one it left earlier. Read and written under
 * the row's lock, so a save landing meanwhile is neither lost nor brings
 * them back. Call it inside the transaction that changes the campaign. It
 * throws for a sheet of a system the registry does not hold, which undoes
 * the transaction: the caller refuses such a character before.
 */
export async function clearGmNotes(tx: Prisma.TransactionClient, characterId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Character" WHERE id = ${characterId} FOR UPDATE`;
  const character = await tx.character.findUnique({ where: { id: characterId }, select: { gameSystem: true, data: true } });
  if (!character) return;
  // Its GM-only keys cannot be told, so it does not enter the campaign.
  if (sheetUnavailable(character.gameSystem)) throw new Error('The game system of this character is not held by the registry');
  const entry = systemEntry(character.gameSystem);
  // A Horror d100 sheet still in the shape before 1.7.0 is written converted,
  // as every write of a sheet stores it.
  // The new campaign's GM finds the package's defaults, as on a new character.
  const without = sheetWithGmDefaults(entry, sheetWithoutGmNotes(entry, entry.sheetConversion?.asRead(character.data) ?? character.data));
  if (without === character.data) return;
  await tx.character.update({ where: { id: characterId }, data: { data: toJson(without) } });
}

/**
 * Whether a stored row's sheet can be neither read nor checked: its system
 * is an installed one the registry does not hold. Such a sheet is not
 * changed, copied or moved into a campaign, by anyone.
 */
export function sheetUnavailable(gameSystem: string | null | undefined): boolean {
  return !systemIsHeld(gameSystem);
}

/** Whether a user is the GM of a character: of the campaign it is in. */
export async function isGmOf(userId: string, campaignId: string | null): Promise<boolean> {
  if (!campaignId) return false;
  const membership = await prisma.campaignMembership.findUnique({
    where: { userId_campaignId: { userId, campaignId } },
    select: { role: true },
  });
  return membership?.role === 'GM';
}

/** Whether a game system's sheets have any GM-only key at all; a package's record of values no longer on the sheet aside. */
export function hasGmNotes(system: SheetSystem): boolean {
  return entryOf(system).rules.gmOnlyFields.length > 0;
}
