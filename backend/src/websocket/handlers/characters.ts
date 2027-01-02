// This file holds material under the ORC License, beside CozyVTT's own code under the AGPL-3.0.
// See GAME_CONTENT_NOTICES.md for the notice and credits.

// ============================================
// Character handlers: character.hp.update, character.hp.temporary,
// character.hitdice.spend
// Players act on their own characters; the GM may act on any of them.
// ============================================

import { Server } from 'socket.io';
import type { Character, Prisma } from '@prisma/client';
import { AuthenticatedSocket } from '../auth';
import { prisma } from '../../config/database';
import logger from '../../utils/logger';
import { inPlaceToRead } from '../../utils/longWork';
import { toJson } from '../../utils/prisma-json';
import { systemEntry } from '../../game-systems/registry';
import { PACKAGE_SHEET_NUMBER_MAX } from '../../utils/rules/packageSheet';
import { GAME_SYSTEM_NOT_AVAILABLE } from '../../game-systems';
import { sheetUnavailable } from '../../utils/gmNotes';
import type { FifthEditionCharacterData } from '../../validators/game-systems/fifthEdition.schema';
import { toldNotMade, withinCeiling } from '../shared';
import { emitCharacterUpdated } from '../utils';
import { refusalFor, roleNow, sentOn, type MapMember } from '../mapAccess';
import { characterInCampaign } from '../../utils/characterCampaign';
import { applyHitPointChange, currentOrMaximum, grantTemporaryHitPoints } from '../../utils/rules/hitPoints';
import type { SystemRules } from '../../utils/rules/systemRules';
import { CharacterTemporaryHpSchema, TEMPORARY_HP_PAYLOAD_REFUSAL } from '../../validators/characters';
import { changeThatWaits, LIVE_CHANGE } from '../../services/changeThatWaits';
import { GAME_SYSTEM_CHANGED, GameSystemChanged, holdToLoadedPackage } from '../../services/gameSystemAccess';
import { firstIssueMessage } from '../../validators/issueMessages';
import { failedTo } from '../../utils/failedTo';

/** The largest change of hit points one event may make, either way. */
const MAX_HP_DELTA = 100_000;

/** The hit point block of a character blob, the part these handlers touch. */
interface HpBlock {
  current?: unknown;
  temporary?: unknown;
}
/** One hit dice pool as it sits in the blob, read loosely: only `remaining` is touched. */
type HitDiceEntry = Partial<Record<keyof NonNullable<FifthEditionCharacterData['hitDice']>[number], unknown>>;
interface CharacterHitDiceData {
  hitDice?: unknown;
  [key: string]: unknown;
}
/** A sheet, of which only the block its system keeps hit points in is read. */
type CharacterHpData = Record<string, unknown>;

type Refusal = { error: string };

/** Whether a stored value is a sheet at all: an object, not a list. */
function isSheet(stored: unknown): stored is CharacterHpData {
  return typeof stored === 'object' && stored !== null && !Array.isArray(stored);
}

/** The hit point block a sheet keeps under `field`, read loosely; null when it keeps none there. */
function hpBlockOf(sheet: CharacterHpData, field: string): HpBlock | null {
  const block = sheet[field];
  return typeof block === 'object' && block !== null ? block : null;
}

/** What a grant is answered for a character whose game system has hit points and no temporary ones. */
const NO_TEMPORARY_HIT_POINTS = 'This game system keeps no temporary hit points';

/** A sheet with `hp` as the live table sends it: `{ current, max, temp }`. */
type HpChange = { data: CharacterHpData; hp: { current: number; max: number; temp: number } };

/**
 * The most hit points the sheet says its character has, by its system's
 * rules; null when it says none, or is no sheet. A system CozyVTT ships
 * writes the maximum in the hit point block; a package gives its own number,
 * works it out by a formula or reads the one the sheet stores, and only the
 * last is in the block.
 */
function maximumOf(rules: SystemRules, stored: unknown): number | null {
  return isSheet(stored) ? rules.hitPointMaximum(stored) : null;
}

/**
 * The sheet with `delta` applied to its current hit points, or why it cannot
 * be. Where the sheet keeps hit points, and how they change, its system's
 * rules say: utils/rules/systemRules.ts for a system CozyVTT ships, and for
 * an installed package the resource its table names (packageEntry.ts). In
 * 5E and Fantasy d20, and for a package, damage takes temporary hit points
 * first and only the rest comes off current hit points, which stay between 0
 * and the maximum; healing does not restore temporary ones (both rulebooks
 * say so). A Horror d100 character's hit points, and a package's that say
 * belowZero, stop at the maximum alone: damage takes them below 0, a
 * package's no further than `lowest`, the most its sheet may hold.
 *
 * Only the HP-bearing corner of the sheet is written, and in it only current
 * hit points and, where the system has them, temporary ones: a maximum the
 * system gives or works out is not stored. The values stay `unknown` until
 * the checks below establish they are numbers.
 */
function applyHpDelta(rules: SystemRules, stored: unknown, delta: number, lowest: number): HpChange | Refusal {
  const rule = rules.hitPoints;
  if (!rule) return { error: 'HP tracking not supported for this game system' };
  const max = maximumOf(rules, stored);
  if (!isSheet(stored) || max === null) return { error: 'Character does not have HP tracking' };
  // A package's resource may not be written yet: its maximum is the
  // package's, and its current value reads as full until a change is made.
  const block = hpBlockOf(stored, rule.field) ?? {};
  const held = currentOrMaximum(block.current, max);
  // A sheet with no temporary hit points has none to take damage first,
  // whatever its block holds under that name.
  const heldTemp = rule.temporary && typeof block.temporary === 'number' ? Math.max(0, block.temporary) : 0;
  const changed = applyHitPointChange({ current: held, max, temp: heldTemp }, delta);
  const temp = changed.temp;
  // Where hit points do not stop at 0, a character can lose more than they
  // have and the number below 0 is kept track of (open d100 rules, p. 14,
  // Hit Points). Healing stops at the maximum everywhere.
  const current = rule.stopsAtZero ? changed.current : Math.max(lowest, Math.min(max, held + delta + (heldTemp - temp)));
  const hp = temp !== heldTemp ? { ...block, current, temporary: temp } : { ...block, current };
  return { data: { ...stored, [rule.field]: hp }, hp: { current, max, temp } };
}

/** The sheet with one die spent from the pool at `index`, or why it cannot be. */
function spendHitDie(stored: unknown, index: number): { data: CharacterHitDiceData } | Refusal {
  const charData = stored as CharacterHitDiceData;
  const pools = Array.isArray(charData?.hitDice) ? (charData.hitDice as HitDiceEntry[]) : null;
  if (!pools || !pools[index]) return { error: 'No hit dice pool at that position' };
  const remaining = typeof pools[index].remaining === 'number' ? (pools[index].remaining as number) : 0;
  if (remaining <= 0) return { error: 'No hit dice remaining to spend' };
  const hitDice = pools.map((entry, at) => (at === index ? { ...entry, remaining: remaining - 1 } : entry));
  return { data: { ...charData, hitDice } };
}

/**
 * The sheet with `temporary` temporary hit points in place of any it had, or
 * why it cannot be. They never add together (grantTemporaryHitPoints): the
 * character keeps the ones it has, which changes nothing, or takes these.
 * Only the temporary part of the block is written.
 */
function takeTemporaryHp(rules: SystemRules, stored: unknown, temporary: number): HpChange | Refusal {
  const rule = rules.hitPoints;
  // A sheet with hit points and no temporary ones: the Horror d100 sheet,
  // and a package's whose resource has no temporary part.
  if (rule && !rule.temporary) return { error: NO_TEMPORARY_HIT_POINTS };
  const block = rule && isSheet(stored) ? hpBlockOf(stored, rule.field) : null;
  const heldTemp = typeof block?.temporary === 'number' ? block.temporary : 0;
  const grant = grantTemporaryHitPoints(heldTemp, temporary, rules);
  if (!rule || !grant) return { error: 'Temporary hit points are not tracked for this game system' };
  const max = maximumOf(rules, stored);
  if (!isSheet(stored) || max === null) return { error: 'Character does not have HP tracking' };
  const current = currentOrMaximum(block?.current, max);
  return { data: { ...stored, [rule.field]: { ...block, temporary: grant.take } }, hp: { current, max, temp: grant.take } };
}

const HP_NOT_YOURS = 'You do not have permission to update this character\'s HP';
const HIT_DICE_NOT_YOURS = 'You do not have permission to spend this character\'s hit dice';
const NOT_IN_THIS_CAMPAIGN = 'Character is not in this campaign';

/** What a change of a character by an event names of it, which is kept while the change waits: never its sheet, which each attempt reads afresh. */
const NAMED = { id: true, userId: true, campaignId: true, gameSystem: true } satisfies Prisma.CharacterSelect;
type Named = Pick<Character, keyof typeof NAMED>;

/** How a change of a character's sheet waits: a member's own changes of it in the order they were sent. */
const inLine = (characterId: string) => ({ ...LIVE_CHANGE, line: `character:${characterId}` });
/** Why a member may not change a character of their campaign's, or null: it is theirs, or they are the GM; a spectator changes none. */
function changeRefusal(role: string | undefined, userId: string | undefined, character: Named, notYours: string): string | null {
  // A spectator is watching, not playing: not even a character they own,
  // since a token bound to it follows the sheet on every screen. The GM
  // can still cover for them.
  if (role === undefined || role === 'SPECTATOR') return refusalFor(role, 'Spectators cannot change a character');
  return character.userId !== userId && role !== 'GM' ? notYours : null;
}

/**
 * The character `characterId` names, when `member` may change it: one of
 * their campaign's, as the REST routes judge it (changeRefusal). Otherwise the
 * refusal is sent, `notYours` to a player on someone else's character, and the
 * answer is null. Asked again under the character's lock (lockedToChange).
 */
async function characterToChange(socket: AuthenticatedSocket, member: MapMember, characterId: string, notYours: string): Promise<Named | null> {
  const character = await prisma.character.findUnique({ where: { id: characterId }, select: NAMED });
  if (!character) {
    socket.emit('error', { message: 'Character not found' });
    return null;
  }
  if (!(await characterInCampaign(character, member.campaignId))) {
    socket.emit('error', { message: NOT_IN_THIS_CAMPAIGN });
    return null;
  }
  const refused = changeRefusal(member.role, member.userId, character, notYours);
  if (refused) {
    socket.emit('error', { message: refused });
    return null;
  }
  // A sheet of an installed game system the server cannot read is not changed.
  if (sheetUnavailable(character.gameSystem)) {
    socket.emit('error', { message: GAME_SYSTEM_NOT_AVAILABLE });
    return null;
  }
  return character;
}

/**
 * Inside a change's transaction: takes the character's row lock and reads
 * its sheet afresh, for a change made by the game system `character` was
 * read on before the lock. Throws GameSystemChanged, which undoes the
 * transaction, when the character is on another system now: the removal of
 * its package converted it to a Flexible sheet, which the change would
 * otherwise write a package's key into. A refusal when the character is gone,
 * or `member` may not change it by now: their role, or the campaign the
 * character is in, may have changed while they waited (roleNow).
 */
async function lockedToChange(tx: Prisma.TransactionClient, character: Named, member: MapMember, notYours: string): Promise<{ data: Prisma.JsonValue } | Refusal> {
  await tx.$queryRaw`SELECT id FROM "Character" WHERE id = ${character.id} FOR UPDATE`;
  const fresh = await tx.character.findUnique({ where: { id: character.id }, select: { data: true, gameSystem: true, campaignId: true } });
  if (fresh === null) return { error: 'Character not found' };
  if (fresh.campaignId !== member.campaignId) return { error: NOT_IN_THIS_CAMPAIGN };
  const refused = changeRefusal(await roleNow(tx, member), member.userId, character, notYours);
  if (refused) return { error: refused };
  if (fresh.gameSystem !== character.gameSystem) throw new GameSystemChanged();
  return { data: fresh.data };
}

export function registerCharacterHandlers(io: Server, socket: AuthenticatedSocket): void {
  socket.on('character.hp.update', async (data: { characterId: string; delta: number }) => {
    try {
      if (!socket.campaignId) {
        socket.emit('error', { message: 'Not authenticated to a campaign' });
        return;
      }

      // Each change holds the character's row for a transaction, so a burst
      // of them would hold every database connection the instance has.
      if (!withinCeiling(socket, 'character.hp.update')) return;
      const { campaignId, role } = socket;
      const member = sentOn(socket, { campaignId, role });

      const { characterId, delta } = data;

      if (typeof characterId !== 'string' || !characterId || typeof delta !== 'number' || !Number.isFinite(delta)) {
        socket.emit('error', { message: 'characterId (string) and delta (number) are required' });
        return;
      }
      // Sheets store whole hit points: half a point was stored as 7.5, which
      // the sheet's schema then refused on every save.
      if (!Number.isInteger(delta) || Math.abs(delta) > MAX_HP_DELTA) {
        socket.emit('error', { message: `delta must be a whole number of hit points from -${MAX_HP_DELTA} to ${MAX_HP_DELTA}` });
        return;
      }

      // The character's owner, or the GM.
      const character = await characterToChange(socket, member, characterId, HP_NOT_YOURS);
      if (!character) return;

      // Read and written under the row's lock, afresh. Reading before the
      // lock and writing the whole sheet back undid any save that landed in
      // between; a save arriving now waits for this one instead.
      const outcome = await inPlaceToRead(socket.userId!, () => changeThatWaits(member.userId, async (tx) => {
        const fresh = await lockedToChange(tx, character, member, HP_NOT_YOURS);
        if ('error' in fresh) return fresh;
        // A Horror d100 sheet still in the shape before 1.7.0 is converted,
        // and stored converted with its hit points changed.
        const entry = systemEntry(character.gameSystem);
        const read = entry.sheetConversion?.asRead(fresh.data) ?? fresh.data;
        // A package's sheet holds no number further below zero than its limit; a Horror d100 sheet's hit points have no lowest.
        const applied = applyHpDelta(entry.rules, read, delta, entry.kind === 'package' ? -PACKAGE_SHEET_NUMBER_MAX : -Infinity);
        if ('error' in applied) return applied;
        await tx.character.update({ where: { id: characterId }, data: { data: toJson(applied.data) }, select: { id: true } });
        // Written by the package as the registry holds it: one an update has just replaced is not stored.
        await holdToLoadedPackage(tx, entry);
        return applied;
      }, inLine(characterId)));
      if ('error' in outcome) {
        socket.emit('error', { message: outcome.error });
        return;
      }
      const { current, max, temp } = outcome.hp;

      // Broadcast updated HP to all campaign members
      io.to(campaignId).emit('character.hp.updated', {
        characterId,
        hp: { current, max, temp },
      });

    } catch (error) {
      if (error instanceof GameSystemChanged) {
        socket.emit('error', { message: GAME_SYSTEM_CHANGED.message });
        return;
      }
      if (toldNotMade(socket, null, 'character.hp.update', error)) return;
      logger.error('character.hp.update failed', { err: error });
      socket.emit('error', { message: failedTo('update character HP') });
    }
  });

  /**
   * CHARACTER.HP.TEMPORARY: the character takes `temporary` temporary hit
   * points in place of any it has. Temporary hit points never add together,
   * and a character that has some chooses between keeping those, which
   * changes nothing, and taking the new ones, which is this. Same permission
   * rule as HP.
   */
  socket.on('character.hp.temporary', async (data: unknown) => {
    try {
      if (!socket.campaignId) {
        socket.emit('error', { message: 'Not authenticated to a campaign' });
        return;
      }

      if (!withinCeiling(socket, 'character.hp.temporary')) return;
      const { campaignId, role } = socket;
      const member = sentOn(socket, { campaignId, role });

      const parsed = CharacterTemporaryHpSchema.safeParse(data);
      if (!parsed.success) {
        socket.emit('error', { message: firstIssueMessage(parsed.error, TEMPORARY_HP_PAYLOAD_REFUSAL) });
        return;
      }
      const { characterId, temporary } = parsed.data;

      const character = await characterToChange(socket, member, characterId, HP_NOT_YOURS);
      if (!character) return;

      // Under the row's lock and read afresh, for the reason given for hit
      // points above.
      const outcome = await inPlaceToRead(socket.userId!, () => changeThatWaits(member.userId, async (tx) => {
        const fresh = await lockedToChange(tx, character, member, HP_NOT_YOURS);
        if ('error' in fresh) return fresh;
        const entry = systemEntry(character.gameSystem);
        const taken = takeTemporaryHp(entry.rules, fresh.data, temporary);
        if ('error' in taken) return taken;
        await tx.character.update({ where: { id: characterId }, data: { data: toJson(taken.data) }, select: { id: true } });
        await holdToLoadedPackage(tx, entry);
        return taken;
      }, inLine(characterId)));
      if ('error' in outcome) {
        socket.emit('error', { message: outcome.error });
        return;
      }

      io.to(campaignId).emit('character.hp.updated', { characterId, hp: outcome.hp });
    } catch (error) {
      if (error instanceof GameSystemChanged) {
        socket.emit('error', { message: GAME_SYSTEM_CHANGED.message });
        return;
      }
      if (toldNotMade(socket, null, 'character.hp.temporary', error)) return;
      logger.error('character.hp.temporary failed', { err: error });
      socket.emit('error', { message: failedTo('update character HP') });
    }
  });

  /**
   * CHARACTER.HITDICE.SPEND — spend one 5E hit die.
   *
   * The roll itself goes through `dice.roll` like every other roll; this only
   * decrements the pool, so the count cannot be inflated by a client that
   * simply declines to send it. Same permission rule as HP: the character's
   * owner, or the GM covering for an absent player.
   */
  socket.on('character.hitdice.spend', async (data: { characterId: string; index: number }) => {
    try {
      if (!socket.campaignId) {
        socket.emit('error', { message: 'Not authenticated to a campaign' });
        return;
      }

      if (!withinCeiling(socket, 'character.hitdice.spend')) return;
      const { campaignId, userId, role } = socket;
      const member = sentOn(socket, { campaignId, role });

      const { characterId, index } = data ?? {};

      if (typeof characterId !== 'string' || !characterId || typeof index !== 'number' || !Number.isInteger(index) || index < 0) {
        socket.emit('error', { message: 'characterId (string) and index (integer) are required' });
        return;
      }

      // As for hit points: the character's owner, or the GM.
      const character = await characterToChange(socket, member, characterId, HIT_DICE_NOT_YOURS);
      if (!character) return;

      if (!systemEntry(character.gameSystem).rules.hitDice) {
        socket.emit('error', { message: 'Hit dice are not tracked for this game system' });
        return;
      }

      // Under the row's lock and read afresh, for the reason given for hit
      // points above.
      const outcome = await inPlaceToRead(socket.userId!, () => changeThatWaits(userId, async (tx) => {
        const fresh = await lockedToChange(tx, character, member, HIT_DICE_NOT_YOURS);
        if ('error' in fresh) return fresh;
        const spent = spendHitDie(fresh.data, index);
        if ('error' in spent) return spent;
        return { updated: await tx.character.update({ where: { id: characterId }, data: { data: toJson(spent.data) } }) };
      }, inLine(characterId)));
      if ('error' in outcome) {
        socket.emit('error', { message: outcome.error });
        return;
      }
      const updated = outcome.updated;

      // The sheet blob changed, so this goes out as `character.updated` — the
      // event an open character sheet already refreshes on — rather than a
      // narrow one of its own that nothing would listen to. No token art or
      // name changed, so nothing needs to repaint the map.
      // The sheet as each member may read it: the GM's Notes to the GM alone.
      await emitCharacterUpdated(campaignId, updated, { characterId, userId });

    } catch (error) {
      if (error instanceof GameSystemChanged) {
        socket.emit('error', { message: GAME_SYSTEM_CHANGED.message });
        return;
      }
      if (toldNotMade(socket, null, 'character.hitdice.spend', error)) return;
      logger.error('character.hitdice.spend failed', { err: error });
      socket.emit('error', { message: failedTo('spend hit die') });
    }
  });
}
