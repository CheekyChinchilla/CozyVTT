// ============================================
// A character's new token picture, put on the tokens it has.
//
// A map token keeps its own COPY of the character's picture, taken when it was
// placed: there is no Token table, tokens are JSON on the map. So a new picture
// on the sheet is written onto each of them. This is done here and not by the
// page, since a token's `imageUrl` is the GM's alone to change over
// PUT /maps/:id/tokens/:tokenId, and a player may change their own sheet.
//
// Only the picture is written. A token's NAME is left alone: the GM may have
// renamed it ("Aldra (charmed)", or A and B for two of a kind), and the next
// save of the sheet would undo that.
// ============================================

import { AsyncResource } from 'node:async_hooks';
import { prisma } from '../config/database';
import { inBackground } from '../utils/backgroundWork';
import logger from '../utils/logger';
import { MAP_TURN_LIMITS, withMapsLocked } from '../utils/mapTokens';
import { within } from '../utils/within';
import { changeTokens, toJson } from '../utils/prisma-json';
import { tokenNews } from '../websocket/fogTokens';
import { resendInitiativeSoon } from '../websocket/handlers/initiative';
import { roleNow } from '../websocket/mapAccess';
import { tellingNews, type Token, type TokenNews } from '../websocket/shared';
import { bestEffort, emitTokenPicturesChanged, getSocketInstance, hasSocketInstance } from '../websocket/utils';

/** How often in a row the maps that could not be changed are tried, and how long after the last try. */
const REPAINT_TRIES = 3;
const REPAINT_RETRY_MS = 1000;

/**
 * What waits for each character whose picture is being put on its tokens: by
 * who saved it, the last picture each of them did, in the order they were
 * saved. One saved before it would be painted over, so a member who saves a
 * hundred while a map is in use has one there.
 */
const waiting = new Map<string, Map<string, () => Promise<void>>>();

interface NewPicture {
  characterId: string;
  picture: string | null;
  /** Who saved it, and whether the character is theirs. */
  userId: string;
  isOwner: boolean;
}

/** A map with a token of the character, and what the one who saved the picture is in its campaign. */
interface BoundMap { id: string; campaignId: string; role: string }

/**
 * Whose tokens a picture may be put on. The owner's: every campaign bound to
 * the character that the owner plays in or runs. Spectators change nothing at
 * the table, and the tokens left in a campaign the owner has gone out of are
 * that table's. A GM editing a player's character: only the campaigns that GM
 * runs. The tokens a character left in another campaign are that campaign's,
 * and its GM did not choose the picture.
 */
const mayRepaint = (role: string | undefined, { isOwner }: NewPicture): boolean => role === 'GM' || (isOwner && role === 'PLAYER');

/**
 * Put a character's new picture on its tokens, without the save waiting for
 * it. Each map with such a token takes its turn and a transaction of its own,
 * and may be in use, so how long a player's save waited would tell them that
 * their character has a token they are not sent.
 *
 * Players who are sent one of the tokens are sent the map again, as for any
 * other change of a token, and the GM is told that tokens of the character
 * have changed. A map that cannot be changed is tried again, unless whoever
 * saved the picture has saved another by then.
 */
export function repaintTokensSoon(change: NewPicture): void {
  const { characterId, userId } = change;
  // Another's end may start it, and it is counted as what its own request keeps (utils/keptMeanwhile.ts).
  const run = AsyncResource.bind(() => putOnTokens(change));
  const line = waiting.get(characterId);
  if (line) {
    // At the end: the last one saved is the one that stays.
    line.delete(userId);
    line.set(userId, run);
    return;
  }
  const mine = new Map([[userId, run]]);
  waiting.set(characterId, mine);
  inBackground('new pictures put on a character’s tokens', async () => {
    try {
      for (const [who, next] of mine) {
        mine.delete(who);
        await bestEffort('a new picture put on a character’s tokens', next);
      }
    } finally {
      waiting.delete(characterId);
    }
  });
}

/** Whether who saved this picture has saved another of the character since, which goes over the same maps. */
const isPaintedOver = ({ characterId, userId }: NewPicture): boolean => waiting.get(characterId)?.has(userId) ?? false;

async function putOnTokens(change: NewPicture): Promise<void> {
  let left: BoundMap[] | null = null;
  for (let tries = 1; left === null || left.length > 0; tries += 1) {
    left = await repaint(left, change);
    if (tries === REPAINT_TRIES || isPaintedOver(change)) return;
    if (left === null || left.length > 0) await new Promise((resolve) => { setTimeout(resolve, REPAINT_RETRY_MS); });
  }
}

/** Go over these maps, or, given none, those the character has tokens on: the ones that could not be changed, or null where they could not be read. */
async function repaint(these: BoundMap[] | null, change: NewPicture): Promise<BoundMap[] | null> {
  let maps = these;
  try {
    // For so long and no longer, as the character's next picture waits for it.
    maps ??= await within(MAP_TURN_LIMITS.tellMs, 'Finding the maps with tokens of a character', boundMaps(change));
  } catch (error) {
    logger.error('The maps with tokens of a character could not be read, for its new picture', { err: error, characterId: change.characterId });
    return null;
  }
  const failed: BoundMap[] = [];
  const campaignsChanged = new Set<string>();
  const roles = new Map<string, string | undefined>(maps.map((m) => [m.campaignId, m.role]));
  for (const map of maps) {
    try {
      if (await repaintMap(map, roles, change)) campaignsChanged.add(map.campaignId);
    } catch (error) {
      logger.error('A character’s new picture could not be put on its tokens on a map', { err: error, characterId: change.characterId, mapId: map.id });
      failed.push(map);
    }
  }
  for (const campaignId of campaignsChanged) {
    // A combatant bound to the character shows its token's picture.
    resendInitiativeSoon(campaignId);
    if (hasSocketInstance()) await bestEffort('a character’s new token picture', () => emitTokenPicturesChanged(campaignId, change.characterId));
  }
  return failed;
}

/**
 * The maps with a token of the character, in the campaigns the one who saved
 * the picture is a member of, which is asked in the same query: tokens left
 * in a campaign they are out of are not found.
 *
 * Found by the binding itself, a token carrying this `characterId`, and not
 * by the character's own `campaignId`: taking it out of the campaign nulls
 * that and leaves its tokens where they were, a character with tokens in two
 * campaigns names one of them, and a GM placing a player's character writes
 * the token's `characterId` without touching the character.
 *
 * `@>` is jsonb containment, so this is one indexable query, where reading
 * every map of the campaign is many.
 */
const boundMaps = ({ characterId, userId }: NewPicture): Promise<BoundMap[]> => prisma.$queryRaw<BoundMap[]>`
  SELECT m.id, m."campaignId", cm.role::text AS role
  FROM "Map" m
  JOIN "CampaignMembership" cm ON cm."campaignId" = m."campaignId" AND cm."userId" = ${userId}
  WHERE m.tokens @> ${JSON.stringify([{ characterId }])}::jsonb
`;

/**
 * Write the picture onto the character's tokens on one map: whether there was
 * one. The list is read as it is under the map's lock, like every other write
 * to a map's tokens. `roles` is what the sender is in each campaign.
 *
 * What a map's tokens may hold together (utils/tokensHeld.ts) is not asked: a
 * character's new picture is an asset of this server's (canReferenceAsset),
 * whose address has some sixty characters at most and is put in the place of
 * another. On a map of a thousand tokens of one character that adds a
 * thirtieth of the limit, once, however often it changes.
 */
async function repaintMap(map: BoundMap, roles: Map<string, string | undefined>, change: NewPicture): Promise<boolean> {
  const { characterId, picture, userId } = change;
  const role = roles.get(map.campaignId);
  if (!mayRepaint(role, change)) return false;
  // Asks nobody last: it asks under the map's lock, and writes only that map's
  // row.
  const repainted = await withMapsLocked([map.id], async (tx): Promise<TokenNews | null> => {
    // Asked again of who they are by then: another change of the map may have been ahead of this one.
    // What they are is kept for the campaign's other maps, which one taken out does not wait for.
    const now = await roleNow(tx, { campaignId: map.campaignId, userId, role, isSignedIn: null });
    roles.set(map.campaignId, now);
    if (!mayRepaint(now, change)) return null;
    const fresh = await tx.map.findUnique({
      where: { id: map.id }, select: { tokens: true, fogEnabled: true, fogData: true, width: true, height: true },
    });
    if (fresh === null) return null;
    const changed: Token[] = [];
    const nextTokens = changeTokens(fresh.tokens, (token) => {
      if (token.characterId !== characterId) return token;
      changed.push(token);
      return { ...token, imageUrl: picture ?? '' };
    });
    if (changed.length === 0) return null;
    await tx.map.update({ where: { id: map.id }, data: { tokens: toJson(nextTokens) } });
    return tokenNews(fresh, changed);
  }, {
    // One of theirs that wait, however many maps have the character: it gives way as theirs do, and is tried again.
    sender: userId,
    until: Date.now() + MAP_TURN_LIMITS.ownMs,
    telling: (news) => (news && hasSocketInstance() ? tellingNews(getSocketInstance(), map.campaignId, map.id, { map: { ...news, gm: false } }) : null),
  });
  return repainted !== null;
}
