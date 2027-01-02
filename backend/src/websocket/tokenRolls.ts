/**
 * Who a roll made from a token is for, as it is made and in the dice log, and
 * how a roll is stored there.
 */

import type { DiceRoll, Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { changeThatWaits, LIVE_CHANGE } from '../services/changeThatWaits';
import { canRollDice } from '../services/permissions';
import { inRoom } from '../utils/longWork';
import { listedInOrder, planesOn, tokensAndLightsSentTo, TOKEN_SIGHT_SELECT } from '../utils/spirit-layer';
import { readTokens } from '../utils/prisma-json';
import { getState as getCombatState } from './initiativeState';
import { roleNow, type MapMember } from './mapAccess';

/** The members but the GM who are told of a roll, and whether that is every one of them. */
export interface ToldOfRoll { told: ReadonlySet<string>; everyone: boolean }

/**
 * How a roll the GM makes for a creature is stored. One that not everyone is
 * told of keeps the ids of those who are, who may be none, and is secret.
 * They have it in their dice log for good, and so has whoever is the GM when
 * the log is read (GET /api/campaigns/:campaignId/dice-rolls); a GM is not in
 * the list, so one who gives up the seat no longer has it.
 */
export function storedForTold({ told, everyone }: ToldOfRoll): { secret: boolean; readerIds?: string[] } {
  return everyone ? { secret: false } : { secret: true, readerIds: [...told] };
}

/** A player with no token yet, as one who comes to an empty table is. */
const NEWCOMER = { userId: 'nobody yet', role: 'PLAYER' } as const;

/**
 * The players and spectators a roll the GM makes from a token is told to:
 * those sent the token as it stands (tokensAndLightsSentTo), and of a combatant those
 * whose order lists it (listedInOrder), which names it to them in the dark of
 * a lit map too. `everyone` is whether that is all of them. Nobody is told of
 * one on a map the table is not on, or of one that is not there. While the
 * GM is alone in the campaign, `everyone` is whether a player who came to it
 * now would be: a roll for a creature in the clear is then an open one, in the
 * dice log of those who come later.
 *
 * An initiative roll, a player's too, goes by the order whether or not the
 * token is still in it (`byOrder`).
 */
export function playersToldOfRoll(campaignId: string, mapId: string, tokenId: string, { byOrder = false } = {}): Promise<ToldOfRoll> {
  return inRoom(campaignId, async (workOut) => {
    const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: TOKEN_SIGHT_SELECT });
    if (!map || map.campaign.currentMapId !== map.id) return { told: new Set(), everyone: false };
    const players = map.campaign.memberships.filter((m) => m.role !== 'GM');
    const asked = players.length > 0 ? players : [NEWCOMER];
    const seesSpirits = planesOn(map.tokens, { ...map.campaign, memberships: [...asked] });
    const fighting = byOrder || getCombatState(campaignId).combatants.some((c) => c.tokenId === tokenId && c.mapId === mapId);
    const token = readTokens(map.tokens).filter((t) => t.id === tokenId);
    const told: string[] = [];
    for (const { role, userId } of asked) {
      const has = fighting
        ? listedInOrder(map, token, role, seesSpirits(userId), userId)
        : (await workOut(tokensAndLightsSentTo(map, role, seesSpirits(userId), userId))).tokens;
      if (has.some((t) => t.id === tokenId)) told.push(userId);
    }
    return { told: new Set(players.length > 0 ? told : []), everyone: told.length === asked.length };
  });
}

/** Thrown where the one who rolled is a spectator, or has left the campaign (undefined), by the time their roll is stored. */
export class MayNotRollNow extends Error {
  constructor(readonly role: string | undefined) {
    super('The one who rolled may not roll any more');
  }
}

/** Store a member's roll in the dice log, after the ones they made there before it. Whether they may still roll is asked once it is written, which it may have waited for. Throws MayNotRollNow, having stored nothing. */
export function storeRoll(member: MapMember, roll: Omit<Prisma.DiceRollUncheckedCreateInput, 'campaignId' | 'userId'>): Promise<DiceRoll> {
  return changeThatWaits(member.userId, async (tx) => {
    const stored = await tx.diceRoll.create({ data: { ...roll, campaignId: member.campaignId, userId: member.userId! } });
    const role = await roleNow(tx, member);
    if (!canRollDice(role)) throw new MayNotRollNow(role);
    return stored;
  }, { ...LIVE_CHANGE, line: `dice:${member.campaignId}` });
}
