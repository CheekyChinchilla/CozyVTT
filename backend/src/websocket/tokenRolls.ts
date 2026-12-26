/**
 * Who a roll made from a token is for, for the dice log.
 */

import { prisma } from '../config/database';
import { listedInOrder, planesOn, tokensSentTo, TOKEN_SIGHT_SELECT } from '../utils/spirit-layer';
import { readTokens } from '../utils/prisma-json';
import { getState as getCombatState } from './initiativeState';

/**
 * The players and spectators a roll the GM makes from a token is told to:
 * those sent the token as it stands (tokensSentTo), and of a combatant those
 * whose order lists it (listedInOrder), which names it to them in the dark of
 * a lit map too. `everyone` is whether that is all of them. Nobody is told of
 * one on a map the table is not on, or of one that is not there.
 */
export async function playersToldOfRoll(campaignId: string, mapId: string, tokenId: string): Promise<{ told: ReadonlySet<string>; everyone: boolean }> {
  const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: TOKEN_SIGHT_SELECT });
  if (!map || map.campaign.currentMapId !== map.id) return { told: new Set(), everyone: false };
  const seesSpirits = planesOn(map.tokens, map.campaign);
  const fighting = getCombatState(campaignId).combatants.some((c) => c.tokenId === tokenId && c.mapId === mapId);
  const token = readTokens(map.tokens).filter((t) => t.id === tokenId);
  const players = map.campaign.memberships.filter((m) => m.role !== 'GM');
  const told = players.filter(({ role, userId }) => {
    const has = fighting ? listedInOrder(map, token, role, seesSpirits(userId), userId) : tokensSentTo(map, role, seesSpirits(userId), userId);
    return has.some((t) => t.id === tokenId);
  });
  return { told: new Set(told.map((m) => m.userId)), everyone: players.length > 0 && told.length === players.length };
}
