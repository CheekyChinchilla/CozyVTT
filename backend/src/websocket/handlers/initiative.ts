// This file holds material under the ORC License, beside CozyVTT's own code under the AGPL-3.0.
// See GAME_CONTENT_NOTICES.md for the notice and credits.

// ============================================
// Initiative tracker handlers (GM-only controls; the order is sent to every
// member as they may see it, see sendInitiativeState).
// initiative.add / remove / set / roll / reorder / start / next / end /
// request_state
// ============================================

import { createHash } from 'crypto';
import { Server } from 'socket.io';
import type { Map as MapRow, Prisma } from '@prisma/client';
import { AuthenticatedSocket, type AuthenticatedFields } from '../auth';
import { prisma } from '../../config/database';
import { rollDice, parseDiceExpression, DiceParserError } from '../../utils/dice-parser';
import { DEFAULT_INITIATIVE_EXPRESSION, type InitiativeResolution } from '../../utils/rules/initiative';
import logger from '../../utils/logger';
import { changeTokens, readTokens, replaceToken, toJson } from '../../utils/prisma-json';
import { MAP_TURN_LIMITS, withMapsLocked } from '../../utils/mapTokens';
import { isRefused, JUDGED_AGAIN_AT_MOST, NOT_IN_CAMPAIGN, oneForMember, refusalFor, roleNow, roleSince, sentOn, type MapMember } from '../mapAccess';
import { getSpiritVisibilityBatch, listedInOrder, tokenNamed, tokensAndLightsSentTo, type MapTokenSight, type TokenAsItStood } from '../../utils/spirit-layer';
import { canControlToken, canReadMap, canRollDice } from '../../services/permissions';
import {
  getState as getCombatState,
  setState as setCombatState,
  clearState as clearCombatState,
  sortCombatants,
  withoutCombatants,
  projectCombatState,
  getVersion,
  startSend,
  latestSend,
  playerHasRolled,
  markPlayerRolled,
  noteRoundTold,
  roundKnownTo,
  type CombatantEntry,
  type CombatantSource,
  type CombatState,
} from '../initiativeState';
import { bestEffort, campaignSockets, getSocketInstance, hasSocketInstance, oncePerMemberInSteps, stillInCampaign } from '../utils';
import { atOnce, unlessGone, type InSteps } from '../../utils/inSteps';
import { inPlaceToRead, inRoom, type WorkOut } from '../../utils/longWork';
import { inBackground } from '../../utils/backgroundWork';
import { refuseOncePerNotice, stateRequestAllowed, toldNotMade, withinCeiling, type Token } from '../shared';
import { ackFrom, refuseRequest } from '../ack';
import { MayNotRollNow, playersToldOfRoll, storedForTold, storeRoll } from '../tokenRolls';
import { creatureInitiativeIn, systemEntry } from '../../game-systems/registry';
import { failedTo } from '../../utils/failedTo';

/** What a send needs of a socket; a connected one and a fetched one both have it. */
type Recipient = Pick<AuthenticatedFields, 'userId' | 'role'> & {
  id: string;
  emit(event: 'initiative.state', state: CombatState): unknown;
  emit(event: 'dice.rolled' | 'dice.rolled.secret', roll: Record<string, unknown>): unknown;
};

/**
 * The combatants' tokens as a player's or a spectator's order names them
 * (listedInOrder), each with its character only where the map sends them that
 * token (tokensAndLightsSentTo, which the map's own copy asks too). One out of their
 * sight on a lit map keeps its name and picture; its character goes, as the
 * map does not tell them of it.
 */
function* tokensForOrder(map: MapTokenSight | undefined, role: string, spiritVisible: boolean, userId: string): InSteps<CombatantSource[]> {
  if (!map) return [];
  const listed = listedInOrder(map, map.tokens, role, spiritVisible, userId);
  const { tokens } = yield* tokensAndLightsSentTo(map, role, spiritVisible, userId);
  const sent = new Set(tokens.map((t) => t.id));
  return listed.map((t) => (sent.has(t.id) ? t : { ...t, characterId: null }));
}

/**
 * The order each connection of a player or a spectator was last sent, as
 * a hash, and of which campaign. The same one is not sent to them
 * twice: it arriving would tell them that something had changed which they
 * are not sent, such as a combatant the GM has hidden, or one under the fog,
 * that was rolled for or given its turn. `order` is null once they have asked
 * for it: they are sent the next that goes out, whatever it holds.
 */
const lastOrders = new WeakMap<Recipient, { campaignId: string; order: string | null }>();

/**
 * Send the order to the given sockets, or to every socket in the campaign,
 * each as they may see it. The combatants' tokens are read as they are now,
 * so a name, picture or hit points the GM changes follow the token, and a
 * player's copy goes through the same role filter as the map itself: a hidden
 * token's entry, one under the fog, one on a map the campaign is not showing,
 * and hit points behind a bar the GM keeps off, never reach them, nor the
 * character of a combatant the map does not send them (tokensForOrder), and
 * they are not sent the order they have again (lastOrders) unless they asked.
 * The stored state is the GM's view and is not changed. An order with nobody
 * in it, as a fight that has ended leaves, waits for no place among other work.
 */
export function sendInitiativeState(io: Server, campaignId: string, only?: Recipient[]): Promise<void> {
  if (isNothingToLookUp(campaignId, only)) return sendOrder(io, campaignId, only, async (work) => atOnce(work));
  return inRoom(campaignId, (workOut) => sendOrder(io, campaignId, only, workOut));
}

/**
 * Nothing in the order means nothing to look up, but for a player who asks:
 * every client does when it opens a campaign, and a quicker answer to them
 * while there is no fight would tell it from a fight of combatants they are
 * not sent. They may ask a few times a second (stateRequestAllowed).
 */
const isNothingToLookUp = (campaignId: string, only: Recipient[] | undefined): boolean =>
  getCombatState(campaignId).combatants.length === 0 && !only?.every((r) => r.role !== 'GM');

/** The tokens of the order's combatants, as they stand on their maps. */
async function combatantsOnMaps(campaignId: string, { combatants }: CombatState): Promise<CombatantSource[]> {
  const fighting = new Set(combatants.map((c) => c.tokenId));
  const found: CombatantSource[] = [];
  for (const id of new Set(combatants.map((c) => c.mapId))) {
    const map = await prisma.map.findUnique({ where: { id, campaignId }, select: { tokens: true } });
    found.push(...readTokens(map?.tokens).filter((t) => fighting.has(t.id)));
  }
  return found;
}

async function sendOrder(io: Server, campaignId: string, only: Recipient[] | undefined, workOut: WorkOut): Promise<void> {
  const state = getCombatState(campaignId);
  const version = getVersion(campaignId);
  // A send to everyone is numbered; a reply to one socket takes the number
  // of the last send to everyone.
  const sendNumber = only ? latestSend(campaignId) : startSend(campaignId);
  // A change that lands while this send is still reading starts its own
  // send with the newer state or tokens; this one would arrive after it and
  // show the older, so it is dropped instead. Checked before every emit.
  const overtaken = () => getVersion(campaignId) !== version || latestSend(campaignId) !== sendNumber;
  // Whoever asked is answered by the send that overtakes this one, if one does.
  for (const r of only ?? []) {
    const last = lastOrders.get(r);
    if (last) lastOrders.set(r, { ...last, order: null });
  }
  const recipients: Recipient[] = only ?? (await campaignSockets(io, campaignId)).map((s) => s as unknown as Recipient);
  if (recipients.length === 0 || overtaken()) return;
  const give = (r: Recipient, tokens: ReadonlyMap<string, CombatantSource>) => {
    const last = lastOrders.get(r);
    const had = last?.campaignId === campaignId ? last : undefined;
    const sent = projectCombatState(state, tokens, r.role === 'GM', r.role !== 'GM' && r.userId ? roundKnownTo(campaignId, r.userId, tokens) : 0);
    const order = createHash('sha256').update(JSON.stringify(sent)).digest('base64');
    if (r.role !== 'GM' && !only && had?.order === order) return;
    // A GM's is not kept, so one who becomes a player is sent theirs.
    if (r.role === 'GM') lastOrders.delete(r);
    else {
      lastOrders.set(r, { campaignId, order });
      if (sent.active && r.userId) noteRoundTold(campaignId, r.userId, sent.round);
    }
    r.emit('initiative.state', sent);
  };

  if (isNothingToLookUp(campaignId, only)) {
    const nothing = new Map<string, CombatantSource>();
    for (const r of stillInCampaign(recipients, campaignId)) give(r, nothing);
    return;
  }

  // Players' orders come from the map the campaign is showing alone (below),
  // so where only they are sent it no other is read: how long that took would
  // tell of a fight on a prepared one. The GM's names combatants on any number
  // of maps: each is read by itself, and only its combatants are kept.
  const playersOnly = recipients.every((r) => r.role !== 'GM');
  const byId = (list: CombatantSource[]) => new Map(list.map((t) => [t.id, t]));
  const forGM = playersOnly ? new Map<string, CombatantSource>() : byId(await combatantsOnMaps(campaignId, state));
  if (overtaken()) return;
  // A player is sent the map the campaign is showing and no other, so the
  // order names for them only what stands on it. A combatant on a prepared
  // map, added there or moved there mid-fight, stays the GM's.
  const shown = recipients.every((r) => r.role === 'GM') ? undefined : await prisma.map.findFirst({
    where: { campaignId, activeCampaigns: { some: { id: campaignId } } },
    select: { id: true, tokens: true, lightingEnabled: true, globalIllumination: true, wallSegments: true, lights: true, width: true, height: true, gridSize: true, fogEnabled: true, fogData: true },
  }) ?? undefined;
  const playerIds = recipients.filter((r) => r.role !== 'GM' && r.userId).map((r) => r.userId as string);
  const spiritVisibility = await getSpiritVisibilityBatch(campaignId, playerIds);
  if (overtaken()) return;

  const forMember = oncePerMemberInSteps(function* (role = 'PLAYER', userId) {
    return byId(userId ? yield* tokensForOrder(shown, role, spiritVisibility.get(userId) ?? false, userId) : []);
  });
  // Each member's worked out ahead with the thread given back now and then,
  // and then all of them sent in one step.
  for (const r of recipients) {
    const isInVain = () => overtaken() || stillInCampaign([r], campaignId).length === 0;
    if (r.role !== 'GM') await workOut(unlessGone(forMember.ahead(r), isInVain));
    if (overtaken()) return;
  }
  for (const r of stillInCampaign(recipients, campaignId)) {
    if (r.role === 'GM') give(r, forGM);
    else if (r.userId) give(r, forMember(r));
  }
}

/**
 * Send the order again after something changed, and never let that fail the
 * change: the state or the token is already saved by the time this runs, so
 * a database blip here used to tell the GM "Failed to add to initiative"
 * for an addition that had been made, and a retry was refused as a
 * duplicate. The next change, or a client's request on reconnect, catches
 * everyone up. Returns whether it could be read.
 */
export async function resendInitiativeState(io: Server, campaignId: string): Promise<boolean> {
  try {
    await sendInitiativeState(io, campaignId);
    return true;
  } catch (error) {
    logger.warn('initiative.state fan-out failed; the change stands', { err: error, campaignId });
    return false;
  }
}

/**
 * The same from a REST route, which has no socket server in hand. A member's
 * copy of the order depends on their plane, their role and each token, so
 * the routes that change any of those call this. Skipped while nothing is in
 * the order, unless told otherwise (a deletion that emptied it still has to
 * be sent).
 */
export async function resendInitiative(campaignId: string, options: { evenWhenEmpty?: boolean } = {}): Promise<boolean> {
  if (!options.evenWhenEmpty && getCombatState(campaignId).combatants.length === 0) return true;
  if (!hasSocketInstance()) return true;
  return resendInitiativeState(getSocketInstance(), campaignId);
}

/** How often in a row an order nobody waits for is tried while it cannot be read, and how long after the last try. */
const ORDER_TRIES = 3;
const ORDER_RETRY_MS = 1000;

/** The campaigns whose order is being sent again with nobody waiting for it; `again` where a change came since it was read, and `evenWhenEmpty` where one of them may have emptied it. */
const resending = new Map<string, { again: boolean; evenWhenEmpty: boolean }>();

/**
 * The same with nobody waiting for it: what every change of a map, a token or
 * a member asks for. The order takes several reads, and waits for a place to
 * make them in (longWork.ts), so whoever waited for it would keep what they had
 * in hand; and it is read only while someone is in it, so how long a player
 * waited for their answer, or for their next drop of the token, would tell them
 * of a fight they are not shown. A campaign has one under way at a time, and one
 * more after it for every change that came meanwhile.
 */
export function resendInitiativeSoon(campaignId: string, { evenWhenEmpty = false } = {}): void {
  const underWay = resending.get(campaignId);
  if (underWay) {
    underWay.again = true;
    underWay.evenWhenEmpty ||= evenWhenEmpty;
    return;
  }
  const sending = { again: true, evenWhenEmpty };
  resending.set(campaignId, sending);
  inBackground('the initiative order sent again after a change', async () => {
    try {
      let failed = 0;
      while (sending.again) {
        sending.again = false;
        failed = (await resendInitiative(campaignId, sending)) ? 0 : failed + 1;
        if (failed === 0 || failed === ORDER_TRIES) continue;
        await new Promise((resolve) => { setTimeout(resolve, ORDER_RETRY_MS); });
        sending.again = true;
      }
    } finally {
      resending.delete(campaignId);
    }
  });
}

/** A player's roll that is counted and not stored yet: `takeBack` lets them roll again. */
interface UnstoredRoll { takeBack?: () => void }

/**
 * Whether a change of these tokens, each as it was and as it is, can change
 * what anyone is sent of the order. A combatant's own entry follows its
 * token. A shown token of a player's on the spirit plane takes them there,
 * and on a lit map (`map`, the one they stand on) any shown token of theirs
 * gives them sight, which the order's characters follow (tokensForOrder).
 * Any other token's change is no reason to send the order again, which would
 * tell players that something they are not sent had changed.
 */
export function orderFollows(campaignId: string, map: Pick<MapRow, 'lightingEnabled'>, changed: readonly TokenAsItStood[]): boolean {
  const inOrder = new Set(getCombatState(campaignId).combatants.map((c) => c.tokenId));
  return changed.some((token) => (
    inOrder.has(token.id) || (token.controlledBy && token.visible && (token.layer === 'spirit' || map.lightingEnabled))
  ));
}

/**
 * Store a token's initiative on its map, in the list as it is under the map's
 * lock like every other write to a map's tokens. A token no longer on the
 * map is left alone, and the answer is false. Where `member` may do less by
 * now than when they sent the event, or the token is not theirs to roll for
 * any more, nothing is written and it answers what they are: the event is
 * asked again as that.
 */
async function setTokenInitiative(mapId: string, tokenId: string, value: number | null, member: MapMember): Promise<boolean | { nowA: string | undefined }> {
  // Asks nobody last: it asks under the map's lock, and writes only that map's
  // row.
  return withMapsLocked([mapId], async (tx) => {
    const now = await roleNow(tx, member);
    if (now !== member.role) return { nowA: now };
    const fresh = await tx.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true, campaign: { select: { currentMapId: true } } } });
    const held = readTokens(fresh.tokens).find((t) => t.id === tokenId);
    if (!held) return false;
    // Given to someone else, or on a map the table has left by now.
    if (!canControlToken(now, held.controlledBy, member.userId) || !canReadMap(now, mapId, fresh.campaign.currentMapId)) return { nowA: now };
    await tx.map.update({ where: { id: mapId }, data: { tokens: toJson(replaceToken(fresh.tokens, { ...held, initiative: value })) } });
    return true;
  }, { sender: member.userId, isGm: member.role === 'GM' });
}

/**
 * Clear the number each combatant's token was given in the fight, once it
 * has left the order: removed, or the fight ended, or rolled for after
 * either (initiative.roll clears it then). A token keeps no number
 * between fights (initiative.add never reads one). It is a change of whoever
 * had it leave, `userId`, made after the numbers they gave before. A failure
 * is logged and the order's change stands.
 */
async function clearStoredInitiative(combatants: readonly Pick<CombatantEntry, 'tokenId' | 'mapId'>[], userId: string | undefined): Promise<void> {
  const byMap = new Map<string, Set<string>>();
  for (const c of combatants) byMap.set(c.mapId, (byMap.get(c.mapId) ?? new Set()).add(c.tokenId));
  for (const [mapId, ids] of byMap) {
    try {
      // Asks nobody: it follows an order that has changed already.
      await withMapsLocked([mapId], async (tx) => {
        const fresh = await tx.map.findUnique({ where: { id: mapId }, select: { tokens: true } });
        if (!fresh) return;
        if (!readTokens(fresh.tokens).some((t) => ids.has(t.id) && t.initiative !== null && t.initiative !== undefined)) return;
        const cleared = changeTokens(fresh.tokens, (t) => (ids.has(t.id) ? { ...t, initiative: null } : t));
        await tx.map.update({ where: { id: mapId }, data: { tokens: toJson(cleared) } });
      }, { sender: userId, until: Date.now() + MAP_TURN_LIMITS.ownMs });
    } catch (error) {
      logger.warn('A token kept its initiative number after leaving the order; the change stands', { err: error, mapId });
    }
  }
}

/**
 * How initiative is settled for a character, from its sheet, by its game
 * system's rules; null where nothing of its system applies and its token
 * rolls the default. A sheet still in an older shape is read converted,
 * nothing written. A game system package's rules settle it as the package's
 * table says: a roll with the sheet's numbers in it, a field's number, or
 * none. A character whose system the registry does not hold is answered as
 * one with no game system.
 */
function characterInitiative(gameSystem: string | null, data: Prisma.JsonValue): InitiativeResolution | null {
  const entry = systemEntry(gameSystem);
  return entry.rules.characterInitiative(entry.sheetConversion?.asRead(data) ?? data);
}

const MODIFY_GM_ONLY = 'Only the GM can modify initiative';

export function registerInitiativeHandlers(io: Server, socket: AuthenticatedSocket): void {
  /** Send the order to every member, each as they may see it, after a change. */
  async function broadcastInitiativeState(campaignId: string) {
    if (!(await resendInitiativeState(io, campaignId))) resendInitiativeSoon(campaignId, { evenWhenEmpty: true });
  }

  /** The token by that id on a map of the campaign, as much of it as an entry of the order needs, or why there is none. */
  async function tokenToFight(campaignId: string, mapId: string, tokenId: string): Promise<{ refused: string } | Pick<Token, 'name' | 'imageUrl' | 'hp' | 'type' | 'disposition' | 'characterId'>> {
    const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: { tokens: true } });
    if (!map) return { refused: 'Map not found' };
    const token = readTokens(map.tokens).find((t) => t.id === tokenId);
    if (!token) return { refused: 'Token not found' };
    const { name, imageUrl, hp, type, disposition, characterId } = token;
    return { name, imageUrl, hp, type, disposition, characterId };
  }

  /**
   * INITIATIVE.ADD — GM adds a token to the combatant list.
   */
  socket.on('initiative.add', async (data: { tokenId: string; mapId: string }) => {
    try {
      if (!socket.campaignId) { socket.emit('error', { message: 'Not authenticated to a campaign' }); return; }
      if (!withinCeiling(socket, 'initiative.add')) return;
      if (socket.role !== 'GM') { socket.emit('error', { message: MODIFY_GM_ONLY }); return; }

      const { tokenId, mapId } = data;
      if (typeof tokenId !== 'string' || !tokenId || typeof mapId !== 'string' || !mapId) { socket.emit('error', { message: 'tokenId and mapId required' }); return; }

      const { campaignId, role } = socket;
      const sender = sentOn(socket, { campaignId, role });
      const token = await tokenToFight(campaignId, mapId, tokenId);
      if ('refused' in token) { socket.emit('error', { message: token.refused }); return; }

      // Asked again of a member whose role or campaign changed meanwhile.
      const roleByNow = await roleSince(socket, sender);
      if (roleByNow !== 'GM') { socket.emit('error', { message: refusalFor(roleByNow, MODIFY_GM_ONLY) }); return; }

      const state = getCombatState(campaignId);

      // Idempotent — don't add duplicates
      if (state.combatants.some((c) => c.tokenId === tokenId)) {
        socket.emit('error', { message: 'Token is already in initiative' });
        return;
      }

      const entry: CombatantEntry = {
        tokenId,
        mapId,
        name: token.name,
        imageUrl: token.imageUrl || '',
        // Always null, never `token.initiative`.
        //
        // A rolled value is persisted onto the map token, and ending combat
        // clears only the in-memory order — so the number outlives the fight it
        // was rolled for. Seeding from it meant a token joining a *new* fight
        // arrived carrying its result from the last one, already placed in the
        // order before anyone had rolled.
        //
        // Joining the order and having a place in it are separate steps: a
        // combatant sorts to the bottom as "—" until something rolls for it.
        initiative: null,
        hp: token.hp ?? null,
        type: token.type ?? 'npc',
        disposition: token.disposition ?? null,
        characterId: token.characterId ?? null,
      };

      state.combatants = sortCombatants([...state.combatants, entry]);
      setCombatState(campaignId, state);
      await broadcastInitiativeState(campaignId);
      logger.debug('initiative.add', { name: token.name, campaignId });
    } catch (error) {
      logger.error('initiative.add failed', { err: error });
      socket.emit('error', { message: failedTo('add to initiative') });
    }
  });

  /**
   * INITIATIVE.REMOVE — GM removes a token from the combatant list.
   */
  socket.on('initiative.remove', async (data: { tokenId: string }) => {
    try {
      if (!socket.campaignId) { socket.emit('error', { message: 'Not authenticated to a campaign' }); return; }
      if (!withinCeiling(socket, 'initiative.remove')) return;
      if (socket.role !== 'GM') { socket.emit('error', { message: MODIFY_GM_ONLY }); return; }

      const { tokenId } = data;
      if (typeof tokenId !== 'string' || !tokenId) { socket.emit('error', { message: 'tokenId required' }); return; }

      const { campaignId, userId } = socket;
      // The turn passes on, and an emptied order ends the fight, as when a
      // combatant's token is deleted (withoutCombatants).
      const before = getCombatState(campaignId);
      const next = withoutCombatants(before, (c) => c.tokenId === tokenId);
      if (next) setCombatState(campaignId, next);
      await broadcastInitiativeState(campaignId);
      // After the send: a roll writing the token's number holds its map, and
      // the order must not wait for it.
      if (next) await clearStoredInitiative(before.combatants.filter((c) => c.tokenId === tokenId), userId);
    } catch (error) {
      logger.error('initiative.remove failed', { err: error });
      socket.emit('error', { message: failedTo('remove from initiative') });
    }
  });

  /**
   * INITIATIVE.SET — GM manually sets a token's initiative value.
   */
  socket.on('initiative.set', async (data: { tokenId: string; mapId: string; value: number | null }) => {
    try {
      if (!socket.campaignId) { socket.emit('error', { message: 'Not authenticated to a campaign' }); return; }
      if (!withinCeiling(socket, 'initiative.set')) return;
      if (socket.role !== 'GM') { socket.emit('error', { message: MODIFY_GM_ONLY }); return; }
      const { campaignId, role } = socket;
      const sender = sentOn(socket, { campaignId, role });

      const { tokenId, mapId, value } = data;
      if (typeof tokenId !== 'string' || !tokenId || typeof mapId !== 'string' || !mapId) { socket.emit('error', { message: 'tokenId and mapId required' }); return; }
      if (value !== null && typeof value !== 'number') { socket.emit('error', { message: 'value must be a number or null' }); return; }

      const wasInOrder = getCombatState(campaignId).combatants.some((c) => c.tokenId === tokenId);
      // Persist to DB token record
      const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: { id: true } });
      if (!map) { socket.emit('error', { message: 'Map not found' }); return; }

      const stored = await setTokenInitiative(mapId, tokenId, value, sender);
      if (typeof stored === 'object') { socket.emit('error', { message: refusalFor(stored.nowA, MODIFY_GM_ONLY) }); return; }

      // Update in-memory combat state
      const state = getCombatState(campaignId);
      const combatantIndex = state.combatants.findIndex((c) => c.tokenId === tokenId);
      if (combatantIndex !== -1) {
        state.combatants[combatantIndex].initiative = value;
        state.combatants = sortCombatants(state.combatants);
        setCombatState(campaignId, state);
      } else if (wasInOrder) {
        // It left the order, or the fight ended, before its number was stored.
        await clearStoredInitiative([{ tokenId, mapId }], sender.userId);
      }

      await broadcastInitiativeState(campaignId);
      logger.debug('initiative.set', { tokenId, value, campaignId });
    } catch (error) {
      if (toldNotMade(socket, null, 'initiative.set', error)) return;
      logger.error('initiative.set failed', { err: error });
      socket.emit('error', { message: failedTo('set initiative value') });
    }
  });

  /**
   * INITIATIVE.ROLL — roll initiative for a token using a dice expression.
   *
   * The GM may roll for anything on the map. A player may roll only for a token
   * they control, and only once the GM has put that token into the initiative
   * order — rolling is how you take your turn in a fight you are already part
   * of, not a way to insert yourself into one. Everything else about initiative
   * (who is in it, the order, whose turn it is) stays GM-only.
   *
   * This check is the real boundary: the tracker and the map menu only decide
   * whether to *offer* the control, and neither is trustworthy on its own.
   */
  socket.on('initiative.roll', async (data: { tokenId: string; mapId: string; expression?: unknown; characterName?: string }) => {
    // `characterName` is what older clients sent along; the server names the token itself now.
    const unstored: UnstoredRoll = {};
    try {
      if (!socket.campaignId) { socket.emit('error', { message: 'Not authenticated to a campaign' }); return; }
      // The GM rolls for a whole encounter, so the GM's rolls have a ceiling
      // of their own. Everyone else's is a dice roll: it writes the map, tells
      // the table and re-sends the order, and is counted against the dice
      // ceiling before anything is checked, as dice.roll is, so a flood of
      // rolls that would be refused is held to it too.
      if (!withinCeiling(socket, socket.role === 'GM' ? 'initiative.roll' : 'dice.roll')) return;

      // Asked again as what they are by then, where the sender may do less
      // once the roll is to be stored: a GM who gave up the seat meanwhile.
      const { campaignId } = socket;
      let { role } = socket;
      const sender = sentOn(socket, { campaignId, role });
      const { tokenId, mapId, expression } = data;
      const asked = {
        tokenId: typeof tokenId === 'string' ? tokenId : '',
        mapId: typeof mapId === 'string' ? mapId : '',
        expression: typeof expression === 'string' || expression === undefined ? expression : null,
      };
      for (let attempt = 0; attempt < JUDGED_AGAIN_AT_MOST; attempt += 1) {
        const changed = await rollAs({ ...sender, role }, asked, unstored);
        if (!changed) return;
        role = changed.nowA;
      }
      throw new Error('What the roll is judged by changed each time it was to be stored');
    } catch (error) {
      // A roll that was never stored is not the one a player has.
      unstored.takeBack?.();
      if (toldNotMade(socket, null, 'initiative.roll', error)) return;
      logger.error('initiative.roll failed', { err: error });
      socket.emit('error', { message: failedTo('roll initiative') });
    }
  });

  /** initiative.roll in the campaign it was sent in, by the rules for `role`: a token or a map that is no text comes as '', and an expression as null. Answers the sender's role where they may do less by the time the roll is stored, and has then done nothing. */
  async function rollAs(member: MapMember, { tokenId, mapId, expression }: { tokenId: string; mapId: string; expression: string | null | undefined }, unstored: UnstoredRoll): Promise<{ nowA: string | undefined } | void> {
    const { campaignId, userId, role } = member;
    if (role === undefined) { socket.emit('error', { message: NOT_IN_CAMPAIGN }); return; }
    // A spectator may not roll, as with dice.roll, and is told so before
    // anything is read.
    if (!canRollDice(role)) {
      socket.emit('error', { message: 'Spectators cannot roll initiative' });
      return;
    }

    if (!tokenId || !mapId) { socket.emit('error', { message: 'tokenId and mapId required' }); return; }
    if (expression === null) {
      socket.emit('error', { message: 'Invalid expression: it must be text, like 1d20+2' });
      return;
    }

    // `expression` is now only a fallback for combatants the server cannot
    // work initiative out for itself — see the resolution below. Validate it
    // when one is sent, since it still reaches the dice roller in that case.
    if (expression !== undefined) {
      try { parseDiceExpression(expression); } catch (err) {
        if (err instanceof DiceParserError) { socket.emit('error', { message: `Invalid expression: ${err.message}` }); return; }
        throw err;
      }
    }

    // Fetch token name from DB for logging, with the campaign's current map:
    // a prepared map is the GM's until they switch to it (canReadMap).
    // One under the fog, out of their sight or hidden is no token to a
    // player who does not control it (tokenNamed).
    const found = await oneForMember(userId, () => inRoom(campaignId, async (workOut) => {
      const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, include: { campaign: { select: { currentMapId: true } } } });
      if (!map || map.campaignId !== campaignId || !canReadMap(role, mapId, map.campaign.currentMapId)) return null;
      return { token: await tokenNamed(map, role, userId, tokenId, workOut) };
    }));
    if (!found || 'refused' in found) {
      socket.emit('error', { message: found?.refused ?? 'Map not found' });
      return;
    }
    const { token } = found;
    if (!token) { socket.emit('error', { message: 'Token not found' }); return; }

    const state = getCombatState(campaignId);
    const existingIndex = state.combatants.findIndex((c) => c.tokenId === tokenId);

    // Authorize. `controlledBy` is the same ownership field that decides who
    // may move a token (see handlers/tokens.ts), so a player can roll for
    // exactly the tokens they can already move.
    if (role !== 'GM') {
      // The same predicate that decides who may move the token: a spectator
      // never, even one `controlledBy` still names from before a demotion.
      if (!canControlToken(role, token.controlledBy, userId)) {
        socket.emit('error', {
          message: role === 'SPECTATOR'
            ? 'Spectators cannot roll initiative'
            : 'You can only roll initiative for your own token',
        });
        return;
      }
      if (existingIndex === -1) {
        socket.emit('error', { message: 'That token is not in the initiative order yet' });
        return;
      }
      // Initiative is rolled to establish the order, not to renegotiate it
      // mid-fight. Re-rolling re-sorts the combatants, and the turn pointer
      // walks the list by position — so a player who rolls their way above the
      // current combatant ends the round early and skips whoever was between
      // them. It would also be spammable until a good number came up. A GM can
      // still re-roll anyone, which is the case where it is a deliberate call.
      if (state.active) {
        socket.emit('error', { message: 'Combat has started - ask your GM to change your initiative' });
        return;
      }
      // Once each time the token joins the order, recorded now so a second
      // roll sent at the same moment is refused too.
      if (playerHasRolled(campaignId, tokenId)) {
        socket.emit('error', { message: 'You have rolled initiative for this fight already. Ask your GM to change it.' });
        return;
      }
      markPlayerRolled(campaignId, tokenId);
      unstored.takeBack = () => markPlayerRolled(campaignId, tokenId, false);
    }

    // Work out what initiative actually means for this combatant.
    //
    // The server decides, not the client. It has to: this is the only side
    // holding the character sheet, and Horror d100 has no initiative roll
    // at all — combatants are ranked by Dexterity — which a client-supplied
    // dice expression cannot express. Deciding here also means the tracker's
    // die and the map menu produce the same number by construction rather
    // than by both remembering to compute it the same way.
    let resolution: InitiativeResolution | null = null;
    if (token.characterId) {
      // Only a character of this campaign. Character ids are visible to
      // every member of any shared campaign, and anyone can be the GM of a
      // campaign they create, so a token bound to someone else's character
      // must not read that sheet.
      const ofCampaign = { id: token.characterId, campaignId };
      resolution = await inPlaceToRead(socket.userId!, async () => {
        const character = await prisma.character.findFirst({ where: ofCampaign, select: { gameSystem: true, data: true } });
        return character && characterInitiative(character.gameSystem, character.data);
      });
    }
    if (!resolution && token.statBlock) {
      const campaign = await prisma.campaign.findUnique({
        where: { id: campaignId },
        select: { gameSystem: true },
      });
      // Read as statBlockEntry decides: the system its label names, where
      // the server holds it; an unlabelled block as its built-in campaign's
      // system, and as 5E in a package campaign. A creature of a system
      // whose numbers are on another scale than the campaign's rolls a
      // plain d20 (creatureInitiativeIn).
      resolution = creatureInitiativeIn(campaign?.gameSystem, token.statBlock);
    }

    // Nothing system-specific applies (a flexible sheet, a bare NPC token).
    //
    // A client-supplied expression is honoured only for the GM, who can set
    // any initiative value by hand anyway so gains nothing by lying. A player
    // always gets the default: they may control a token with no sheet and no
    // stat block (a GM can assign one to them), and without this they could
    // send `1d20+9999` and hand themselves the top of the order.
    const fallbackExpression =
      role === 'GM' && expression ? expression : DEFAULT_INITIATIVE_EXPRESSION;

    let rolledValue: number;
    let rollResult: ReturnType<typeof rollDice> | null = null;
    let usedExpression = '';

    if (resolution && resolution.kind === 'fixed') {
      // No dice. The value *is* the answer.
      rolledValue = resolution.value;
    } else {
      usedExpression = resolution ? resolution.expression : fallbackExpression;
      try {
        parseDiceExpression(usedExpression);
      } catch {
        // A derived expression that will not parse is a bug on our side, not
        // the caller's — fall back rather than failing the player's roll.
        logger.warn('initiative.roll derived an unparseable expression', {
          usedExpression, campaignId,
        });
        usedExpression = DEFAULT_INITIATIVE_EXPRESSION;
      }
      rollResult = rollDice(usedExpression);
      rolledValue = rollResult.total;
    }

    // Persist to token, in the list as it is under the map's lock: the
    // copy fetched before the character lookups above is stale by now. A
    // token deleted meanwhile is not rolled for at all: the GM's roll used
    // to add it to the order anyway.
    const written = await setTokenInitiative(mapId, tokenId, rolledValue, member);
    if (written !== true) {
      unstored.takeBack?.();
      // Once: by a later failure the mark may be another player's.
      unstored.takeBack = undefined;
      if (written !== false) return written;
      socket.emit('error', { message: 'Token not found' });
      return;
    }
    unstored.takeBack = undefined;

    // Update in-memory state — add to combatants if not already present.
    // Only for a GM, and only a token that was not in the order when the
    // roll began: a player's roll is rejected above unless the token is
    // already a combatant, and a combatant that has left the order since
    // stays out.
    //
    // The order as it is now, not the copy read before the awaits above:
    // a concurrent roll re-sorts it, a remove shortens it, and the GM may
    // have ended the fight, which writing the old copy back would undo.
    const current = getCombatState(campaignId);
    const combatantIndex = current.combatants.findIndex((c) => c.tokenId === tokenId);
    if (combatantIndex !== -1) {
      current.combatants[combatantIndex].initiative = rolledValue;
      current.combatants = sortCombatants(current.combatants);
      setCombatState(campaignId, current);
    } else if (role === 'GM' && existingIndex === -1) {
      // The GM's roll adds a token that was not in the order when the roll
      // began. One that was, and is gone now, was removed meanwhile (or
      // the fight ended), and stays out.
      current.combatants.push({
        tokenId,
        mapId,
        name: token.name,
        imageUrl: token.imageUrl || '',
        initiative: rolledValue,
        hp: token.hp ?? null,
        type: token.type ?? 'npc',
        disposition: token.disposition ?? null,
        characterId: token.characterId ?? null,
      });
      current.combatants = sortCombatants(current.combatants);
      setCombatState(campaignId, current);
    } else {
      // The token left the order, or the fight ended, while it was rolled
      // for: the number just stored is cleared again, as leaving does.
      await clearStoredInitiative([{ tokenId, mapId }], userId);
    }

    // Store the roll in the dice history and announce it, but only when dice
    // were actually thrown. A Horror d100 character's initiative is
    // simply their Dexterity, a package's may be a field's number, and a
    // dice-log entry claiming otherwise would be a lie. The value still reaches everyone through the initiative
    // broadcast below.
    const roll = rollResult;
    // The roll is stored and ordered by now: a failure to write its dice
    // log entry is logged, and the new order below still goes out.
    if (roll) await bestEffort('initiative.roll dice log', async () => {
      const user = await prisma.user.findUnique({ where: { id: userId }, select: { displayName: true } });
      // The server names the token; a name the client sends is not used.
      // An obscured token is stored and sent under the placeholder, except
      // to the player who rolled for it, who knows it.
      const publicName = token.obscured === true ? 'Unknown creature' : token.name;
      // A token some member's order would not list, online or not, makes a
      // secret roll, so a combatant the order keeps from someone is not
      // announced to them by its roll. A GM's goes to those whose order has
      // it, and stays in their history. A player's is theirs and the GM's.
      const audience = await playersToldOfRoll(campaignId, mapId, tokenId, { byOrder: true });
      const { told } = audience;
      const byGm = role === 'GM';
      const visibility = byGm ? storedForTold(audience) : { secret: !audience.everyone };
      const { secret } = visibility;
      const stored = await storeRoll(member, {
        expression: usedExpression,
        result: rolledValue,
        breakdown: toJson(roll),
        characterName: publicName,
        purpose: `${publicName} Initiative`,
        ...visibility,
      }).catch((error: unknown) => {
        // One who became a spectator, or left the campaign, since the number
        // was stored has no roll in its log, and nobody is told of one. The
        // number was theirs to roll and stands.
        if (!(error instanceof MayNotRollNow)) throw error;
        if (error.role === undefined) socket.emit('error', { message: NOT_IN_CAMPAIGN });
        return null;
      });
      if (!stored) return;
      const rollData = {
        id: stored.id,
        userId,
        userName: user?.displayName ?? 'GM',
        characterName: publicName,
        expression: usedExpression,
        result: rolledValue,
        breakdown: roll,
        purpose: `${publicName} Initiative`,
        timestamp: stored.rolledAt.toISOString(),
        secret: false,
      };
      // The GM's copies of a secret roll, and the roller's.
      const kept = { ...rollData, secret, ...(secret && byGm && told.size > 0 && { heardBySome: true }) };
      const named = { ...kept, characterName: token.name, purpose: `${token.name} Initiative` };
      const recipients = (await campaignSockets(io, campaignId)).map((s) => s as unknown as Recipient);
      for (const r of stillInCampaign(recipients, campaignId)) {
        // The roller is told of their own, wherever its token stands. A GM's
        // secret one is only listed on their other pages, as dice.roll's is:
        // this event opens the window that says it landed.
        const own = r.userId === userId;
        if (own && (r.id === socket.id || !secret || r.role !== 'GM')) r.emit('dice.rolled', named);
        else if (r.role === 'GM') {
          if (secret) r.emit('dice.rolled.secret', { ...(own ? named : kept), originalRoller: userId, isAuditView: true });
          else r.emit('dice.rolled', rollData);
        } else if (r.userId && told.has(r.userId) && (byGm || !secret)) r.emit('dice.rolled', rollData);
      }
    });

    await broadcastInitiativeState(campaignId);
    logger.debug('initiative.roll', {
      rolled: !!rollResult, result: rolledValue, name: token.name, campaignId,
    });
  }

  /**
   * INITIATIVE.REORDER — GM drags combatants into a custom order. Answered
   * through an acknowledgement where it has one, as the page shows the new
   * order before it is made.
   */
  socket.on('initiative.reorder', async (data: { orderedTokenIds: string[] }, ackArg?: unknown) => {
    const ack = ackFrom(ackArg);
    const refuse = (message: string) => refuseRequest(socket, ack, message);
    try {
      if (!socket.campaignId) { refuse('Not authenticated to a campaign'); return; }
      if (!withinCeiling(socket, 'initiative.reorder', ack)) return;
      if (socket.role !== 'GM') { refuse('Only the GM can reorder initiative'); return; }

      const { orderedTokenIds } = data;
      if (!Array.isArray(orderedTokenIds)) { refuse('orderedTokenIds must be an array'); return; }

      const state = getCombatState(socket.campaignId);
      const left = new Map(state.combatants.map((c) => [c.tokenId, c]));
      const reordered: CombatantEntry[] = [];
      for (const id of orderedTokenIds) {
        const c = left.get(id);
        if (!c) continue;
        reordered.push(c);
        // Each has one place, the first its id is sent for.
        left.delete(id);
      }
      // Those whose id was not sent come after, as they stood.
      state.combatants = [...reordered, ...left.values()];
      setCombatState(socket.campaignId, state);
      ack?.({ ok: true });
      await broadcastInitiativeState(socket.campaignId);
    } catch (error) {
      logger.error('initiative.reorder failed', { err: error });
      refuse(failedTo('reorder initiative'));
    }
  });

  /**
   * INITIATIVE.START — GM begins combat (round 1, first combatant active).
   */
  socket.on('initiative.start', async () => {
    try {
      if (!socket.campaignId) { socket.emit('error', { message: 'Not authenticated to a campaign' }); return; }
      if (!withinCeiling(socket, 'initiative.start')) return;
      if (socket.role !== 'GM') { socket.emit('error', { message: 'Only the GM can start combat' }); return; }

      const state = getCombatState(socket.campaignId);
      if (state.combatants.length === 0) { socket.emit('error', { message: 'Add combatants before starting combat' }); return; }

      state.active = true;
      state.round = 1;
      state.currentTokenId = state.combatants[0].tokenId;
      const { campaignId } = socket;
      setCombatState(campaignId, state);
      await broadcastInitiativeState(campaignId);
      logger.info('initiative.start', { campaignId, first: state.combatants[0].name });
    } catch (error) {
      logger.error('initiative.start failed', { err: error });
      socket.emit('error', { message: failedTo('start combat') });
    }
  });

  /**
   * INITIATIVE.NEXT — GM advances to the next combatant.
   */
  socket.on('initiative.next', async () => {
    try {
      if (!socket.campaignId) { socket.emit('error', { message: 'Not authenticated to a campaign' }); return; }
      if (!withinCeiling(socket, 'initiative.next')) return;
      if (socket.role !== 'GM') { socket.emit('error', { message: 'Only the GM can advance the turn' }); return; }

      const state = getCombatState(socket.campaignId);
      if (!state.active || state.combatants.length === 0) { socket.emit('error', { message: 'Combat is not active' }); return; }

      const currentIndex = state.combatants.findIndex((c) => c.tokenId === state.currentTokenId);
      const nextIndex = currentIndex + 1;

      if (nextIndex >= state.combatants.length) {
        // Wrap around — new round
        state.round += 1;
        state.currentTokenId = state.combatants[0].tokenId;
      } else {
        state.currentTokenId = state.combatants[nextIndex].tokenId;
      }

      const { campaignId } = socket;
      setCombatState(campaignId, state);
      await broadcastInitiativeState(campaignId);
      logger.debug('initiative.next', { round: state.round, current: state.currentTokenId, campaignId });
    } catch (error) {
      logger.error('initiative.next failed', { err: error });
      socket.emit('error', { message: failedTo('advance initiative') });
    }
  });

  /**
   * INITIATIVE.END — GM ends combat and clears all state, the numbers on
   * the combatants' tokens included.
   */
  socket.on('initiative.end', async () => {
    try {
      if (!socket.campaignId) { socket.emit('error', { message: 'Not authenticated to a campaign' }); return; }
      if (!withinCeiling(socket, 'initiative.end')) return;
      if (socket.role !== 'GM') { socket.emit('error', { message: 'Only the GM can end combat' }); return; }

      const { campaignId, userId } = socket;
      const { combatants } = getCombatState(campaignId);
      clearCombatState(campaignId);
      await broadcastInitiativeState(campaignId);
      await clearStoredInitiative(combatants, userId);
      logger.info('initiative.end', { campaignId });
    } catch (error) {
      logger.error('initiative.end failed', { err: error });
      socket.emit('error', { message: failedTo('end combat') });
    }
  });

  /**
   * INITIATIVE.REQUEST_STATE — Client requests current state on (re)connect.
   */
  socket.on('initiative.request_state', async () => {
    try {
      const { campaignId, userId } = socket;
      if (!campaignId) return;
      if (!stateRequestAllowed(socket, 'initiative.request_state')) return;
      const answered = await oneForMember(userId, () => sendInitiativeState(io, campaignId, [socket as unknown as Recipient]), () => socket.connected === false);
      if (isRefused(answered)) refuseOncePerNotice(socket, null, 'initiative.request_state', answered.refused);
    } catch (error) {
      logger.error('initiative.request_state failed', { err: error });
    }
  });
}
