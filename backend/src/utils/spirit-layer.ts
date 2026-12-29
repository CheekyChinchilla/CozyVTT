import { createHash } from 'crypto';
import { isDeepStrictEqual } from 'util';
// Aliased: `Map` is also JavaScript's own, which this file uses.
import type { Map as MapRow, Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { SIGHT_LIMITS, visibilityInSteps, type Point } from './raycasting';
import { CORNER_BYTES, cornersOf, outlineOf, type Outline } from './outline';
import { bytesHeld } from './bytesHeld';
import { groundsMetKept, letMetGo, metBy } from './groundsMet';
import { keptInBytes } from './keptInBytes';
import { fileSides, isPointInSight } from './pointInSight';
import { isSeen, type Viewer as ViewerOf, type Lit as LitBy } from './visibilityRule';
import { centreCell, ownReach, placeOf, sizeInCells, tokenCentre } from './tokenCentre';
import { CROSSINGS_AT_MOST, crossingsOf, groundBytes, groundOf, groundOn, groundsMeet, linesAsked, squaresOf, type Ground, type GroundOf, type MapSize, type Squares } from './litGround';
import type { FogState, LightSource, WallSegment } from '../types/walls';
import { tokenSentTo } from './tokenMask';
import { readFog, readLights, readTokens, readWalls, revealedSquares } from './prisma-json';
import { tokensControlledBy } from './tokensInBrief';
import { type InSteps, timed } from './inSteps';
import type { WorkOut } from './longWork';
import { roundPosition, scaleInStep } from './rules/mapGrid';
import { lightsThatShine, sightRadiusInCells } from './storedGeometry';
import logger from './logger';
import type { Token } from '../websocket/shared';

/**
 * Spirit Layer Utility Functions
 * Spirit Layer Implementation
 *
 * All spirit layer filtering happens server-side.
 * Spirit layer tokens and data are never sent to players — only GMs see them.
 */

// The token shape lives in websocket/shared.ts — this file used to keep a third
// copy of it, looser than both others (`type` and `disposition` as bare
// strings). See the note there.

/** A place a player looks out from, and a light, with what each sees or reaches as this keeps it. */
type Viewer = ViewerOf<Outline>;
type Lit = LitBy<Outline>;

/** The tokens on a map's spirit plane that are shown, out of its stored tokens JSON. */
function shownSpiritTokens(tokens: unknown): Token[] {
  return readTokens(tokens).filter((t) => t.layer === 'spirit' && t.visible);
}

/** Those of them that `userIds` control, by map. Who has crossed over is read from these, and never from the maps' whole tokens. */
async function theirSpiritTokensOn(mapIds: readonly string[], userIds: readonly string[]): Promise<Map<string, Token[]>> {
  const theirs = new Map<string, Token[]>();
  for await (const { id, tokens } of tokensControlledBy(userIds, mapIds)) theirs.set(id, shownSpiritTokens(tokens));
  return theirs;
}

/**
 * The spirit-layer rule itself, for one member of one campaign (see
 * getSpiritVisibility). `spiritTokens` are the shown spirit-plane tokens of
 * the campaign's current map, or null when it has none or they were not read
 * because the answer does not depend on them. Every function below decides by
 * this, so the three cannot answer differently.
 */
function seesSpiritPlane(
  role: string | undefined,
  spiritLayerEnabled: boolean,
  spiritTokens: Token[] | null,
  userId: string
): boolean {
  if (!role) return false;
  if (role === 'GM' || spiritLayerEnabled) return true;
  return role === 'PLAYER' && spiritTokens != null && spiritTokens.some((t) => t.controlledBy === userId);
}

/**
 * Check if a user can see the spirit layer for a given campaign.
 *
 * Visibility rules:
 * - GM always sees the spirit layer
 * - Players see it when the GM has globally enabled it (campaign.spiritLayerEnabled), OR
 *   when the player's own token (identified by controlledBy) is currently on the spirit
 *   layer in the campaign's current map — i.e. they have personally crossed over.
 * - Spectators see it when the GM has enabled it for everyone, and never by
 *   crossing over: a token that still names them from when they were a
 *   player is nobody's (viewerIdFor), here as everywhere else
 *
 * @param campaignId - The campaign ID
 * @param userId - The user ID to check visibility for
 * @returns Whether the user can see spirit layer content
 */
export async function getSpiritVisibility(
  campaignId: string,
  userId: string
): Promise<boolean> {
  // Get the user's membership and the campaign's spirit layer setting + current map
  const [membership, campaign] = await Promise.all([
    prisma.campaignMembership.findUnique({
      where: {
        userId_campaignId: { userId, campaignId },
      },
      select: { role: true },
    }),
    prisma.campaign.findUnique({
      where: { id: campaignId },
      select: { spiritLayerEnabled: true, currentMapId: true },
    }),
  ]);

  if (!membership || !campaign) {
    return false;
  }

  // The current map's tokens matter only to a player, while the plane is not
  // open to everyone: they see it once their own token has crossed over.
  let spiritTokens: Token[] | null = null;
  if (membership.role === 'PLAYER' && !campaign.spiritLayerEnabled && campaign.currentMapId) {
    spiritTokens = (await theirSpiritTokensOn([campaign.currentMapId], [userId])).get(campaign.currentMapId) ?? null;
  }

  return seesSpiritPlane(membership.role, campaign.spiritLayerEnabled, spiritTokens, userId);
}

/**
 * Batch variant of {@link getSpiritVisibility} for fan-out broadcasts.
 *
 * The per-socket loops in the token/spirit/map handlers previously called
 * getSpiritVisibility() once per connected socket — each doing 2–3 DB round
 * trips — turning an O(players) event into an O(players) burst of queries.
 * This computes the same visibility for every requested user in a fixed
 * number of queries (membership roles in one query, campaign once, current-map
 * tokens at most once), then resolves each user in memory. The result is
 * behaviourally identical to calling getSpiritVisibility() per user.
 *
 * @param campaignId - The campaign ID
 * @param userIds - The user IDs to resolve (duplicates are de-duped)
 * @returns Map of userId → whether that user can see the spirit layer
 */
export async function getSpiritVisibilityBatch(
  campaignId: string,
  userIds: string[]
): Promise<Map<string, boolean>> {
  const result = new Map<string, boolean>();
  const uniqueIds = [...new Set(userIds)];
  if (uniqueIds.length === 0) return result;

  const [memberships, campaign] = await Promise.all([
    prisma.campaignMembership.findMany({
      where: { campaignId, userId: { in: uniqueIds } },
      select: { userId: true, role: true },
    }),
    prisma.campaign.findUnique({
      where: { id: campaignId },
      select: { spiritLayerEnabled: true, currentMapId: true },
    }),
  ]);

  const roleByUser = new Map(memberships.map((m) => [m.userId, m.role]));

  // The current-map crossover check is only needed when the spirit layer is
  // globally off AND at least one requested user is a non-GM member. Fetch the
  // current map's spirit tokens at most once (not once per user).
  let spiritTokens: Token[] | null = null;
  const needsCrossover =
    campaign != null &&
    !campaign.spiritLayerEnabled &&
    campaign.currentMapId != null &&
    uniqueIds.some((id) => roleByUser.get(id) === 'PLAYER');

  if (needsCrossover && campaign?.currentMapId) {
    spiritTokens = (await theirSpiritTokensOn([campaign.currentMapId], uniqueIds)).get(campaign.currentMapId) ?? null;
  }

  for (const userId of uniqueIds) {
    result.set(userId, campaign ? seesSpiritPlane(roleByUser.get(userId), campaign.spiritLayerEnabled, spiritTokens, userId) : false);
  }

  return result;
}

/** What of a campaign says who sees the spirit plane at its table. */
export const PLANES_SELECT = {
  currentMapId: true, spiritLayerEnabled: true, memberships: { select: { userId: true, role: true } },
} as const satisfies Prisma.CampaignSelect;

/** What decides which of a map's tokens each member is sent, as a read of its row asks for it, with who is on which plane of it. */
export const TOKEN_SIGHT_SELECT = {
  id: true, tokens: true, width: true, height: true, gridSize: true, fogEnabled: true, fogData: true,
  lightingEnabled: true, globalIllumination: true, wallSegments: true, lights: true,
  campaign: { select: PLANES_SELECT },
} as const satisfies Prisma.MapSelect;

/** A map read by TOKEN_SIGHT_SELECT. */
export type MapSeen = MapTokenSight & Pick<MapRow, 'id'> & { campaign: Prisma.CampaignGetPayload<{ select: typeof PLANES_SELECT }> };

/**
 * As getSpiritVisibilityBatch answers, reading nothing: from the campaign
 * (PLANES_SELECT) and the tokens of the map its table is on. For a caller that
 * sends that map: asked of the database apart, the answer could be of another
 * map, which the table was on a moment before, or of the tokens as they were.
 */
export function planesOn(
  tokens: unknown,
  campaign: Prisma.CampaignGetPayload<{ select: typeof PLANES_SELECT }>
): (userId: string | undefined) => boolean {
  const spiritTokens = shownSpiritTokens(tokens);
  const roles = new Map(campaign.memberships.map((m) => [m.userId, m.role]));
  return (userId) => userId !== undefined && seesSpiritPlane(roles.get(userId), campaign.spiritLayerEnabled, spiritTokens, userId);
}

/**
 * The other way round from getSpiritVisibilityBatch: one user, many
 * campaigns. Whether they see the spirit plane in each campaign they are a
 * member of: memberships and campaigns in one query each, and their own
 * tokens on the current maps a few maps at a time. A campaign they are not a
 * member of is left out of the answer.
 *
 * @param userId - The user to resolve
 * @param campaignIds - The campaigns (duplicates are de-duped)
 * @returns Map of campaignId → whether the user sees the spirit layer there
 */
export async function getSpiritVisibilityAcrossCampaigns(
  userId: string,
  campaignIds: string[]
): Promise<Map<string, boolean>> {
  const result = new Map<string, boolean>();
  const ids = [...new Set(campaignIds)];
  if (ids.length === 0) return result;

  const [memberships, campaigns] = await Promise.all([
    prisma.campaignMembership.findMany({
      where: { userId, campaignId: { in: ids } },
      select: { campaignId: true, role: true },
    }),
    prisma.campaign.findMany({
      where: { id: { in: ids } },
      select: { id: true, spiritLayerEnabled: true, currentMapId: true },
    }),
  ]);
  const roleIn = new Map(memberships.map((m) => [m.campaignId, m.role]));

  // Only where a player's own crossing over decides it.
  const crossoverMapIds = campaigns
    .filter((c) => roleIn.get(c.id) === 'PLAYER' && !c.spiritLayerEnabled && c.currentMapId)
    .map((c) => c.currentMapId!);
  const spiritTokensOn = await theirSpiritTokensOn(crossoverMapIds, [userId]);

  for (const campaign of campaigns) {
    const role = roleIn.get(campaign.id);
    if (!role) continue;
    const spiritTokens = campaign.currentMapId ? spiritTokensOn.get(campaign.currentMapId) ?? null : null;
    result.set(campaign.id, seesSpiritPlane(role, campaign.spiritLayerEnabled, spiritTokens, userId));
  }
  return result;
}

/**
 * Filter tokens based on user role and spirit layer visibility.
 *
 * 
 * - GM always sees all tokens on both layers
 * - Players/spectators only see spirit layer tokens when spirit visibility is enabled
 * - Hidden tokens (visible: false) are only visible to the GM
 * - A token with no place on the map (placeOf) goes to the GM alone, who can
 *   put it down; no page could draw it, and it stands in nobody's sight
 *
 * @param tokens - Raw token array from the map
 * @param userRole - The user's stored campaign role: `'GM'`, `'PLAYER'` or `'SPECTATOR'`
 * @param spiritVisible - Whether the spirit layer is visible to this user
 * @returns Filtered token array
 */
/**
 * A token as one non-GM recipient may see it. `filterTokensByRole` decides
 * which tokens a player is sent; this decides which fields of each one. The
 * client has a display rule for hit points (`visibleTokenHp`), but a display
 * rule protects nothing: whatever reaches the browser can be read there, so
 * what a player is not meant to know is dropped here.
 *
 * - `notes` and `statBlock` are the GM's, on every token.
 * - `hp` goes to the token's controller, and to everyone once the GM turns
 *   its bar on.
 * - `sightRadius` goes to the controller, whose client draws what they see
 *   from it; nobody needs another creature's darkvision.
 *
 * - An `obscured` token reaches anyone but its controller as a shape with no
 *   identity.
 *
 * The rule itself lives in `tokenMask.ts` (`tokenSentTo`), byte-identical
 * with the frontend copy, so the GM's Player Preview applies the same one.
 * "Own" is `controlledBy === userId`, the same test `playerSightInSteps`
 * uses. A caller that passes no `userId` is treated as controlling nothing,
 * so forgetting it can only hide too much.
 */
export function tokenForRecipient(token: Token, userId: string | undefined): Token {
  return tokenSentTo(token, userId !== undefined && token.controlledBy === userId);
}

/**
 * Whose tokens count as their own for what they are sent: a player's. A
 * spectator controls nothing, whatever `controlledBy` still says from their
 * time as a player (it is not cleared on demotion, and `canControlToken`
 * refuses them the move), so for hit points, darkvision, an obscured
 * identity and sight on a lit map they are nobody. The GM is sent everything
 * and needs no viewpoint. Every per-recipient filter asks this, so a caller
 * cannot forget the role half of the rule.
 */
export function viewerIdFor(role: string | undefined, userId: string | undefined): string | undefined {
  return role === 'PLAYER' ? userId : undefined;
}

/**
 * Whether a member may act on this token's plane: the GM anywhere, anyone
 * on the material plane, and a player on the spirit plane only while they
 * can see it. The socket move handlers and the REST token update ask this
 * before touching a token, so the two channels cannot disagree.
 */
export async function canActOnTokenPlane(
  role: string | undefined,
  token: Pick<Token, 'layer'>,
  campaignId: string,
  userId: string
): Promise<boolean> {
  if (role === 'GM' || token.layer !== 'spirit') return true;
  return getSpiritVisibility(campaignId, userId);
}

export function filterTokensByRole(
  tokens: unknown,
  userRole: string,
  spiritVisible: boolean,
  userId?: string
): Token[] {
  const tokensArray = readTokens(tokens);

  // GM sees everything (including notes)
  if (userRole === 'GM') {
    return tokensArray;
  }

  const visibleTokens = tokensArray.filter((token) => {
    // Players only see tokens on their currently active layer:
    // - Spirit layer visible (player is in spirit realm): only spirit tokens
    // - Spirit layer hidden (player is on material plane): only material tokens
    if (spiritVisible && token.layer !== 'spirit') return false;
    if (!spiritVisible && token.layer !== 'token') return false;

    // Filter out hidden tokens (only GM can see invisible tokens)
    if (!token.visible) {
      return false;
    }

    return placeOf(token.position) !== null;
  });

  // Then only the fields this recipient may see of each; a spectator is
  // nobody's controller, whatever the tokens say.
  const viewer = viewerIdFor(userRole, userId);
  return visibleTokens.map((token) => tokenForRecipient(token, viewer));
}

/** What is in line of sight of a point (reachFrom), and what casting its rays cost (SightCast): the same whether it was kept or cast again. */
interface Reach { outline: Outline; tests: number }

/**
 * What each light reaches and each player's token looks out on, kept from one
 * read of the map to the next. Every token move reads the map again, with the
 * same walls and lights as the move before, and raycasting each light afresh
 * was most of what a move cost on a lit map; and a page that opens a map asks
 * for each picture on it, which is answered by its player's sight. Keyed by
 * everything the reach is worked out from: every wall's type and ends, in
 * order, the map's size in cells and pixels, the point and radius it is taken
 * from, and what it may cost, which is more for a token than for a light. So a
 * changed wall or a moved light or token is worked out again. The REACHES_KEPT
 * used most recently are kept, and fewer when together they pass
 * REACH_CORNERS_KEPT corners, at up to CORNER_BYTES each: near 50 MB, and
 * GROUNDS_KEPT with it for the ground each is of. That is room for two hundred
 * lights that reach 100 cells each past thousands of walls, two million
 * corners, with the tokens that look at them.
 */
const REACHES_KEPT = 2_000;
export const REACH_CORNERS_KEPT = 2_200_000;
const reaches = new Map<string, Reach>();
/** The outlines among them. */
const outlinesKept = new Set<Outline>();
let reachCorners = 0;

/**
 * Each read's walls as wallsFingerprint gives them, by the read's own array,
 * so a later read never sees an old answer.
 */
const fingerprints = new WeakMap<object, string>();

/** The walls as far as sight is concerned, in a few bytes. `stored` is the array they were read from. */
function wallsFingerprint(stored: unknown, walls: WallSegment[]): string {
  const known = Array.isArray(stored) ? fingerprints.get(stored) : undefined;
  if (known !== undefined) return known;
  const ends = walls.map((w) => [w.type, w.x1, w.y1, w.x2, w.y2]);
  const fingerprint = createHash('sha256').update(JSON.stringify(ends)).digest('base64');
  if (Array.isArray(stored)) fingerprints.set(stored, fingerprint);
  return fingerprint;
}

/** All that what is in line of sight of a point is worked out from (reaches). */
const reachKey = (from: { x: number; y: number }, radiusPx: number, testsAtMost: number, wallsKey: string, { width, height, gridSize }: MapSize): string =>
  JSON.stringify([wallsKey, width, height, gridSize, from.x, from.y, radiusPx, testsAtMost]);

/** The casts given up on for what they cost, by their keys (reachKey), those met last at the end: what the GM is told of (cutShortOn). */
const cutShort = new Set<string>();
const CUT_SHORT_KEPT = 2_000;

function noteCutShort(key: string): void {
  cutShort.delete(key);
  cutShort.add(key);
  if (cutShort.size <= CUT_SHORT_KEPT) return;
  const [oldest] = cutShort;
  cutShort.delete(oldest);
}

/**
 * The tokens no more was looked through for, past all that one member's may cost
 * and come to (LOOKED_AT_MOST), as it was when their sight of a map was last
 * worked out: by the map and the member, with the walls it was worked out from.
 * Those worked out longest ago are let go where all of them take too much.
 */
const leftOut = new Map<string, { of: string; tokens: ReadonlySet<string>; forget: () => void }>();
export const LEFT_OUT_KEPT = { atMostBytes: 2_000_000 };
const leftOutKept = keptInBytes(LEFT_OUT_KEPT);
const leftOutKey = (mapId: string, viewer: string): string => JSON.stringify([mapId, viewer]);
/** What decides how much one token's look costs, besides where it stands. */
const looksThrough = (map: Pick<MapTokenSight, 'width' | 'height' | 'gridSize' | 'wallSegments'>): string =>
  JSON.stringify([wallsFingerprint(map.wallSegments, readWalls(map.wallSegments)), map.width, map.height, map.gridSize]);

function noteLeftOut(map: Omit<MapTokenSight, 'tokens'>, viewer: string | undefined, tokens: readonly string[]): void {
  if (viewer === undefined) return;
  const key = leftOutKey(map.id, viewer);
  leftOut.get(key)?.forget();
  leftOut.delete(key);
  if (tokens.length === 0) return;
  const those = { of: looksThrough(map), tokens: new Set(tokens) };
  leftOut.set(key, { ...those, forget: leftOutKept.keep(bytesHeld(those) + key.length, () => { leftOut.delete(key); }) });
}

/** Whether a cast was given up on (SightCast): one that came to its end has a corner at least. */
const isCutShort = (outline: Outline): boolean => cornersOf(outline) === 0;

/**
 * What is in line of sight of a point, as far as `radiusPx`, or without end
 * for 0: kept (reaches), or cast a few rays at a time, and nothing where that
 * takes more than `testsAtMost` (LOOKED_AT_MOST).
 */
function* reachFrom(
  from: { x: number; y: number },
  radiusPx: number,
  testsAtMost: number,
  wallsKey: string,
  wallSegs: WallSegment[],
  map: MapSize
): InSteps<Reach> {
  const key = reachKey(from, radiusPx, testsAtMost, wallsKey, map);
  const { width, height, gridSize } = map;
  const kept = reaches.get(key);
  if (kept) {
    if (isCutShort(kept.outline)) noteCutShort(key);
    // Most recently used goes last, so the first is the one to let go.
    reaches.delete(key);
    reaches.set(key, kept);
    return kept;
  }
  const { polygon, tests } = yield* visibilityInSteps({ x: from.x, y: from.y }, wallSegs, width * gridSize, height * gridSize, radiusPx, testsAtMost);
  // Somebody else's work may have come to it between two steps of this.
  const meanwhile = reaches.get(key);
  if (meanwhile) return meanwhile;
  const reach = { outline: outlineOf(polygon), tests };
  if (isCutShort(reach.outline)) noteCutShort(key);
  fileSides(reach.outline);
  const corners = cornersOf(reach.outline);
  if (corners > REACH_CORNERS_KEPT) return reach;
  reaches.set(key, reach);
  outlinesKept.add(reach.outline);
  reachCorners += corners;
  while (reaches.size > REACHES_KEPT || reachCorners > REACH_CORNERS_KEPT) {
    const oldest = reaches.entries().next().value;
    if (oldest === undefined) break;
    const [name, { outline }] = oldest;
    reaches.delete(name);
    outlinesKept.delete(outline);
    letGroundGo(outline);
    letMetGo(outline);
    reachCorners -= cornersOf(outline);
  }
  return reach;
}

/**
 * What each light of a read of a map reaches, by the read's own list of them,
 * for as long as somebody's sight on it is kept (PlayerSight's `lits`). The
 * players asked about from one read share it, or what 200 lights reach, more
 * than `reaches` has room for on a map made for it, would be kept for each.
 * The read alone keeps none of it: many are held at once, by those that wait
 * for their turn.
 */
const litsOfRead = new WeakMap<object, { walls: unknown; key: string; lits: WeakRef<Lit[]> }>();

/** What each of these lights reaches, a light or less a step: nothing for one that takes too much to tell (LOOKED_AT_MOST). `lights` is the list they were read from. */
function* litsFor(
  walls: unknown,
  lights: unknown,
  wallSegs: WallSegment[],
  enabledLights: LightSource[],
  map: MapSize
): InSteps<Lit[]> {
  const { width, height, gridSize } = map;
  const key = `${width}x${height}@${gridSize}`;
  const ofRead = Array.isArray(lights) ? litsOfRead.get(lights) : undefined;
  const known = ofRead && ofRead.walls === walls && ofRead.key === key ? ofRead.lits.deref() : undefined;
  if (known) return known;
  // Light positions are already in map-space pixels (Y=0 at top), so no flip
  // is needed.
  const wallsKey = enabledLights.length > 0 ? wallsFingerprint(walls, wallSegs) : '';
  const lits: Lit[] = [];
  for (const light of enabledLights) {
    const dimRadiusPx = light.dimRadius * gridSize;
    const { outline: reach } = yield* reachFrom(light, dimRadiusPx, LOOKED_AT_MOST.testsOfLight, wallsKey, wallSegs, map);
    lits.push({
      cx: light.x,
      cy: light.y,
      reach,
      brightPx: light.brightRadius * gridSize,
      dimPx: dimRadiusPx,
    });
    yield;
  }
  if (Array.isArray(lights)) litsOfRead.set(lights, { walls, key, lits: new WeakRef(lits) });
  return lits;
}

/** What a player's tokens make out on a lit map, built once and asked many times. */
export interface PlayerSight {
  /**
   * Whether a token is seen where it stands: always one the player controls,
   * otherwise when the visibility rule says its centre is seen, and never one
   * with no place on the map. A drag asks
   * it of the carried token at each frame's position.
   */
  seesToken(token: Pick<Token, 'position' | 'size' | 'controlledBy'>): boolean;
  /**
   * Whether one of the player's tokens makes out a point in map pixels, such
   * as a door's middle. Each viewer tests the point nudged 2 px toward
   * itself, as the client's door filter does: a closed door lies on the edge
   * of the sight it blocks.
   */
  seesPoint(x: number, y: number): boolean;
  /** What they look out from, and what each of the map's lights that shine reaches, in the lights' order: none of either where they have no token to look through. */
  viewers: readonly Viewer[];
  lits: readonly Lit[];
  /** Whether one of those was given up on for what it cost, and so sees or lights nothing (SIGHT_LIMITS), or a token was left out. */
  isCutShort: boolean;
  /** The tokens of theirs, by id, that were not looked through, past all that one member's may cost. */
  leftOut: readonly string[];
}

/**
 * How much is looked at to tell what one member sees of a lit map. It is far
 * more than any table comes to, and it is there for the map made to hold the
 * server up: a thousand tokens of one player's in sight of five thousand
 * walls, and two hundred lights with a wall between each and all of them. Past
 * it they are taken to see nothing more, so they are sent less than they would
 * be and never more: a token or a light only the ones left out can see.
 *
 * What is left out goes by their own tokens, the walls and the map's size, and
 * for one light by that light alone, so no light or token they are not sent
 * has a say in which of the others they are.
 */
export const LOOKED_AT_MOST = {
  /** What casting may cost and come to, which the page goes by too. The corners of one member's tokens are up to 24 bytes each. */
  ...SIGHT_LIMITS,
  /** How often the outlines of that cross the lines each light is asked about along (linesAsked), and what is counted for each token on top, for the light's own. */
  crossings: 10_000_000,
  crossingsEach: 50_000,
  /** The corners of what one light reaches, over all the tokens asked whether they stand in it. */
  cornersOfLight: 3_000_000,
};

/** The tokens a player looks through: those they control. Nobody's viewpoint matches nothing, not the tokens that carry no controller at all. */
const tokensLookedThrough = (tokens: readonly Token[], playerUserId: string | undefined): Token[] => (playerUserId ? tokens.filter((t) => t.controlledBy === playerUserId) : []);

/**
 * What a player's tokens look out on, among those they may have at all: one
 * line-of-sight polygon per controlled token, deliberately **unbounded** by
 * the token's sight radius.
 *
 * The radius governs how far you can make something out in the dark, not how
 * far away you can notice something that is lit — you can see a bonfire
 * across a field. So the radius is a distance that isSeen tests, and the
 * polygon answers only "is there a wall in the way".
 *
 * Tokens on one spot look out on the same, so they are one viewer, with the
 * best of what each makes out. One spot a step, and as many as LOOKED_AT_MOST
 * lets there be: the tokens past them are `leftOut`, by their ids.
 */
function* viewersAmong(
  tokens: readonly Token[], playerUserId: string | undefined, walls: unknown, wallSegs: WallSegment[],
  map: MapSize
): InSteps<{ viewers: Viewer[]; leftOut: string[] }> {
  const { height, gridSize } = map;
  const wallsKey = wallsFingerprint(walls, wallSegs);
  const viewers = new Map<string, Viewer>();
  const leftOut: string[] = [];
  let corners = 0;
  let cost = 0;
  for (const t of tokensLookedThrough(tokens, playerUserId)) {
    // Token grid coords use Y=0 at bottom (VTT standard); wall pixel coords use
    // Y=0 at top. tokenCentre puts both in the same pixel space, at the point
    // the client draws sight from. A token with no place sees nothing.
    const centre = tokenCentre(t, gridSize, height);
    if (!centre) continue;
    // 0 means none: a token with no sight radius makes nothing out in the
    // dark and relies on light (or global illumination).
    const darkvisionPx = sightRadiusInCells(t.sightRadius) * gridSize;
    const selfPx = ownReach(t.size) * gridSize;
    const spot = `${centre.x},${centre.y}`;
    const there = viewers.get(spot);
    if (there) {
      viewers.set(spot, { ...there, darkvisionPx: Math.max(there.darkvisionPx, darkvisionPx), selfPx: Math.max(there.selfPx, selfPx) });
      continue;
    }
    if (corners >= LOOKED_AT_MOST.cornersOfMember || cost >= LOOKED_AT_MOST.testsOfMember) {
      leftOut.push(t.id);
      continue;
    }
    const { outline: sight, tests } = yield* reachFrom(centre, 0, LOOKED_AT_MOST.testsOfToken, wallsKey, wallSegs, map);
    corners += cornersOf(sight);
    cost += tests;
    viewers.set(spot, { cx: centre.x, cy: centre.y, sight, darkvisionPx, selfPx });
    yield;
  }
  return { viewers: [...viewers.values()], leftOut };
}

/**
 * What a player sees of a lit map by their own tokens, a cast of rays or less
 * at a time, kept so it can be asked again: the line-of-sight polygons are the
 * expensive part, and a drag tests sixty positions a second against the same
 * ones. `tokens` are the tokens the player may have at all
 * (`filterTokensByRole`); the ones they control are the viewers. The player's
 * id is from `viewerIdFor`: undefined for a spectator, who controls no token
 * and so sees nothing. With `globalIllumination` everything in line of sight
 * counts as lit.
 */
export function* playerSightInSteps(
  tokens: Token[],
  playerUserId: string | undefined,
  walls: unknown,
  mapWidth: number,
  mapHeight: number,
  gridSize: number,
  lights: unknown,
  globalIllumination: boolean
): InSteps<PlayerSight> {
  const wallSegs = readWalls(walls);
  const enabledLights = lightsThatShine(readLights(lights));

  // Nobody on the map to look through: nothing is seen, so nothing is sent.
  // Lights deliberately do not help here — a light is not a viewer, and a
  // token-less player receiving every visible token was a position leak.
  if (tokensLookedThrough(tokens, playerUserId).length === 0) {
    return { seesToken: () => false, seesPoint: () => false, viewers: [], lits: [], isCutShort: false, leftOut: [] };
  }

  const map: MapSize = { width: mapWidth, height: mapHeight, gridSize };
  const { value: { viewers, leftOut: notLookedThrough }, heldMs: forTokens } = yield* timed(viewersAmong(tokens, playerUserId, walls, wallSegs, map));
  // What each light reaches, bounded by its own walls: the same for every
  // player, so mostly there still from the one before (litsOfRead, reaches).
  const { value: lits, heldMs: forLights } = yield* timed(litsFor(walls, lights, wallSegs, enabledLights, map));

  const elapsed = Math.round(forTokens + forLights);
  if (elapsed > 50) {
    logger.warn(`[lighting] playerSightInSteps took ${elapsed}ms for userId=${playerUserId} (${viewers.length} tokens, ${enabledLights.length} lights)`);
  }

  // The rule itself lives in visibilityRule.ts, shared byte for byte with the
  // client, so what is sent and what is drawn can never disagree. Walls first,
  // always: a light reveals what you could already have seen; it never sees on
  // your behalf. Then Global Illumination, darkvision, the token's own square,
  // and light.
  return {
    viewers,
    lits,
    leftOut: notLookedThrough,
    isCutShort: notLookedThrough.length > 0 || viewers.some(({ sight }) => isCutShort(sight)) || lits.some(({ reach }) => isCutShort(reach)),
    seesToken: (t) => {
      const centre = tokenCentre(t, gridSize, mapHeight);
      return centre !== null
        && (t.controlledBy === playerUserId || isSeen(centre, viewers, lits, globalIllumination, isPointInSight));
    },
    seesPoint: (x, y) => viewers.some((v) => {
      const dx = v.cx - x;
      const dy = v.cy - y;
      const d = Math.hypot(dx, dy) || 1;
      return isSeen({ x: x + (dx / d) * 2, y: y + (dy / d) * 2 }, [v], lits, globalIllumination, isPointInSight);
    }),
  };
}

/**
 * A wall as a member is sent it. Every wall reaches every member who may read
 * the map, since their browser works out its own sight from them, but a
 * door's lock is the GM's to reveal: anyone else is sent a locked door as a
 * closed one, which blocks sight the same way.
 */
export function wallSentTo(role: string | undefined, wall: WallSegment): WallSegment {
  return role === 'GM' ? wall : playersWall(wall);
}

/** A wall as anyone but the GM is sent it: a locked door as a closed one. */
function playersWall(wall: WallSegment): WallSegment {
  return wall.type === 'door-locked' ? { ...wall, type: 'door-closed' } : wall;
}

/** Whether two walls match in every field a member is sent. */
function sameWall(a: WallSegment, b: WallSegment): boolean {
  return a.id === b.id && a.x1 === b.x1 && a.y1 === b.y1 && a.x2 === b.x2 && a.y2 === b.y2 && a.type === b.type;
}

/**
 * Whether a wall changing from `before` to `after` changes the copy anyone
 * but the GM has. A closed door locked or unlocked does not. Such a change is
 * sent to the GM alone, and players are not sent the map again for it
 * (resendSightAfterChange), since either would tell them something had just
 * been done there.
 */
export function wallChangeReachesPlayers(before: WallSegment, after: WallSegment): boolean {
  return !sameWall(playersWall(before), playersWall(after));
}

/**
 * What a member is told of one wall changing from `before` to `after`: the
 * GM `wall:updated`; anyone else the wall as they are sent it (wallSentTo),
 * and nothing when that is the wall they have already
 * (wallChangeReachesPlayers). `extra` (an operation id) rides on the event.
 */
export function wallChangeSentTo(
  role: string | undefined,
  mapId: string,
  before: WallSegment,
  after: WallSegment,
  extra: Record<string, unknown> = {}
): { event: string; data: Record<string, unknown> } | null {
  if (role !== 'GM' && !wallChangeReachesPlayers(before, after)) return null;
  return { event: 'wall:updated', data: { mapId, segment: wallSentTo(role, after), ...extra } };
}

/** A map's walls as a member is sent them (wallSentTo). */
export function wallsSentTo(role: string | undefined, walls: unknown): WallSegment[] {
  const list = readWalls(walls);
  return role === 'GM' ? list : list.map(playersWall);
}

/**
 * Whether a map's walls replaced, from the stored list `before` to `after`,
 * changes the list anyone but the GM has. It does not when every wall they
 * are sent stays as it was, in the same order, as when the Walls panel's
 * Change type locks or unlocks closed doors.
 */
export function wallListChangeReachesPlayers(before: unknown, after: unknown): boolean {
  return playersWallsMark(before) !== playersWallsMark(after);
}

/**
 * What tells a list of a map's walls, as anyone but the GM is sent it, from
 * every other: the same for the same walls in the same order. Kept in place of
 * the list, which is as large as the map, by whatever waits to tell of a change
 * to it.
 */
export function playersWallsMark(walls: unknown): string {
  const sent = createHash('sha256');
  for (const wall of readWalls(walls)) {
    const { id, x1, y1, x2, y2, type } = playersWall(wall);
    sent.update(JSON.stringify([id, x1, y1, x2, y2, type]));
  }
  return sent.digest('base64');
}

/**
 * What a member is told of a map's walls replaced, now `after` and before that
 * the list `before` is the mark of (playersWallsMark): the GM `walls:replaced`;
 * anyone else the walls as they are sent them, and nothing when that is the list
 * they have already (wallListChangeReachesPlayers). `extra` (an operation id)
 * rides on the event.
 */
export function wallsReplacedSentTo(
  role: string | undefined,
  mapId: string,
  before: string,
  after: unknown,
  extra: Record<string, unknown> = {}
): { event: string; data: Record<string, unknown> } | null {
  if (role !== 'GM' && playersWallsMark(after) === before) return null;
  return { event: 'walls:replaced', data: { mapId, segments: wallsSentTo(role, after), ...extra } };
}

/**
 * The ground of what each light reaches and each token looks out on
 * (litGround.ts), for as long as the polygon each is of is kept (reaches), and
 * which of the lights' share any with a token's (groundsMet.ts): a token put
 * down changes what one player sees and what no light reaches. The ground of a
 * token's sight past thousands of walls is let go once it is asked of each
 * light, and those asked about longest ago where together they take more than
 * GROUNDS_KEPT: what one polygon's comes to is up to 400 KB, twice what it is
 * made with, as more of it is worked out while it is compared (groundBytes).
 */
export const GROUNDS_KEPT = { atMostBytes: 16_000_000 };
const groundsKept = keptInBytes(GROUNDS_KEPT);
const grounds = new Map<Outline, { ground: Ground; forget: () => void }>();

function groundWithin(outline: Outline, centre: Point, map: MapSize, of: GroundOf): Ground {
  const ground = grounds.get(outline)?.ground ?? groundOf(outline, centre, map, of);
  keepGround(ground);
  return ground;
}

/** Keep a ground that was asked about, with all that it has come to: one of a polygon that is kept itself. */
function keepGround(ground: Ground): void {
  const { outline } = ground;
  grounds.get(outline)?.forget();
  grounds.delete(outline);
  if (!outlinesKept.has(outline) || crossingsOf(ground) > CROSSINGS_AT_MOST.light) return;
  grounds.set(outline, { ground, forget: groundsKept.keep(groundBytes(ground), () => { grounds.delete(outline); }) });
}

function letGroundGo(outline: Outline): void {
  grounds.get(outline)?.forget();
  grounds.delete(outline);
}

/** Whether two grounds meet, and what was worked out of either for it counted (keepGround). `of` is the ground `part` is some of. */
function meet(a: Ground, part: Ground, of: Ground): boolean {
  const isShared = groundsMeet(a, part);
  for (const ground of [a, of]) if (grounds.has(ground.outline)) keepGround(ground);
  return isShared;
}

/** What the caches of this file hold, in bytes, but for their keys: for the tests, and for whoever sets how much each may. */
export const sightsKept = (): { reaches: number; grounds: number; met: number } =>
  ({ reaches: reachCorners * CORNER_BYTES, grounds: groundsKept.bytes(), met: groundsMetKept() });

/** One place a player looks out from, to be asked about one light after another. */
interface Lookout {
  /** Whether it looks out on any of the ground a light reaches, or undefined where that is not known yet. */
  known(lit: Lit): boolean | undefined;
  looksOn(lit: Lit, reached: Ground): boolean;
  ground(): Ground;
}

/** The places a player looks out from that are asked about each light: the first of them, as many as LOOKED_AT_MOST lets there be. */
function lookoutsAmong(viewers: readonly Viewer[], map: MapSize): Lookout[] {
  const lookouts: Lookout[] = [];
  let crossings = 0;
  for (const { cx, cy, sight } of viewers) {
    if (crossings >= LOOKED_AT_MOST.crossings) break;
    crossings += linesAsked(sight, map, 'sight').times + LOOKED_AT_MOST.crossingsEach;
    const met = metBy(sight, outlinesKept.has(sight));
    let made: Ground | undefined;
    const ground = () => (made ??= groundWithin(sight, { x: cx, y: cy }, map, 'sight'));
    lookouts.push({
      known: (lit) => met.known(lit.reach),
      looksOn: (lit, reached) => {
        const isShared = meet(ground(), reached, reached);
        met.note(lit.reach, isShared);
        return isShared;
      },
      ground,
    });
  }
  return lookouts;
}

/**
 * Whether any of these looks out on some of the ground a light reaches, or on
 * some of it that lies on the squares given: a light with none there is not
 * asked about further. Two pieces of ground are compared a step.
 */
function* isLookedOn(lit: Lit, lookouts: readonly Lookout[], map: MapSize, squares: Squares | undefined): InSteps<boolean> {
  let reached: Ground | undefined;
  let onSquares: Ground | undefined;
  for (const lookout of lookouts) {
    const known = lookout.known(lit);
    if (known === false) continue;
    if (known && !squares) return true;
    reached ??= groundWithin(lit.reach, { x: lit.cx, y: lit.cy }, map, 'light');
    if (squares) {
      onSquares ??= groundOn(reached, squares);
      if (crossingsOf(onSquares) === 0) return false;
    }
    yield;
    if (!known && !lookout.looksOn(lit, reached)) continue;
    if (!onSquares) return true;
    yield;
    if (meet(lookout.ground(), onSquares, reached)) return true;
  }
  return false;
}

/**
 * A map's lights as a member is sent them: the GM every one, and anyone else,
 * on a map with dynamic lighting, those that light ground one of their own
 * tokens has in line of sight. Their browser draws what they see from them,
 * and any other would tell them of a room they have not seen. A spectator and
 * a player with no token see nothing of such a map, and a map without dynamic
 * lighting is drawn without its lights, so they are sent none. On a map with
 * fog some of that ground is to be on a square their page shows (squaresShown):
 * the fog covers every other, whatever lights it.
 *
 * A light is sent whole or not at all: one round a corner whose glow they see
 * has its place in it. One that is off lights nothing (lightsThatShine), so it
 * is the GM's alone.
 */
export function* lightsSentTo(map: MapToSend, role: string | undefined, spiritVisible: boolean, userId: string | undefined): InSteps<LightSource[]> {
  if (role === 'GM') return readLights(map.lights);
  const { lights } = yield* tokensAndLightsSentTo(map, role, spiritVisible, userId);
  return yield* lights();
}

/** The lights of a map that anyone but the GM is sent, by what their own tokens see of it (`sightOf`) and the tokens they are sent (`sent`): asked about one after another, and no further than LOOKED_AT_MOST. */
function* lightsSeen(map: Omit<MapTokenSight, 'tokens'>, sightOf: SightOfMap, sent: readonly Token[]): InSteps<LightSource[]> {
  const lights = map.lightingEnabled ? lightsThatShine(readLights(map.lights)) : [];
  if (lights.length === 0) return [];
  yield* sightOf.ahead();
  const { viewers, lits } = sightOf();
  if (viewers.length === 0) return [];
  const lookouts = lookoutsAmong(viewers, map);
  const squares = map.fogEnabled ? squaresShown(map, sent) : undefined;
  const centres = sent.flatMap((token) => tokenCentre(token, map.gridSize, map.height) ?? []);
  // A token is seen by the point at its centre, and that point may be all of a
  // light's ground they see: a gap in a wall, thinner than ground is taken to be.
  const reachesAToken = ({ cx, cy, dimPx, reach }: Lit) => centres
    .filter((at) => Math.hypot(at.x - cx, at.y - cy) <= dimPx)
    .slice(0, Math.ceil(LOOKED_AT_MOST.cornersOfLight / Math.max(1, cornersOf(reach))))
    .some((at) => isPointInSight(at, reach));
  const seen: LightSource[] = [];
  for (const [i, light] of lights.entries()) {
    yield;
    if ((yield* isLookedOn(lits[i], lookouts, map, squares)) || reachesAToken(lits[i])) seen.push(light);
  }
  return seen;
}

/** Whether two lights match in every field a member is sent. */
export function sameLight(a: LightSource, b: LightSource): boolean {
  return a.id === b.id && a.x === b.x && a.y === b.y && a.brightRadius === b.brightRadius
    && a.dimRadius === b.dimRadius && a.color === b.color && a.enabled === b.enabled;
}

/**
 * Whether a map's lights replaced, from the stored list `before` to `after`,
 * may change the list anyone but the GM has (lightsSentTo). It does not when
 * every light that shines stays as it was, in the same order, whatever
 * happens to those that are off, as when Clear All in the Lights panel
 * removes only lights that are off.
 */
export function lightListChangeReachesPlayers(before: unknown, after: unknown): boolean {
  const was = lightsThatShine(readLights(before));
  const now = lightsThatShine(readLights(after));
  return was.length !== now.length || was.some((light, i) => !sameLight(light, now[i]));
}

/**
 * What a member is sent of a map, decided column by column. filterMapData
 * builds the map from these four lists and nothing else, so a column in none
 * of them reaches nobody; the map list and the campaign fetch select the first
 * two (mapSelectFor). Every column of the Map model is in exactly
 * one, and keepInStep.test.ts fails otherwise, so a column added later fails
 * the suite until someone decides who may see it and puts it in one.
 *
 * Sent to everyone, as stored but for the scale, whose two fields are sent in
 * step (scaleInStep): what every member needs to draw the map.
 */
export const MAP_FIELDS_SENT_TO_EVERYONE = [
  'id', 'campaignId', 'name', 'imageUrl', 'baseLayerUrl', 'width', 'height', 'gridSize',
  'imageCellSize', 'imageOffsetX', 'imageOffsetY',
  'gridType', 'distanceUnit', 'distancePerCell', 'feetPerSquare', 'diagonalRule', 'drawnBackground',
  'lightingEnabled', 'fogEnabled', 'globalIllumination', 'explorationEnabled', 'createdAt',
] as const satisfies readonly (keyof MapRow)[];

/**
 * Sent to the GM as stored, and left out for everyone else. The time a map
 * was last changed moves with every change of a token they are not sent, and
 * a door locked or a light that is off, so it would tell them of each.
 */
export const MAP_FIELDS_FOR_THE_GM = ['updatedAt'] as const satisfies readonly (keyof MapRow)[];

/** Decided for each recipient by filterMapData; MapFieldsDecided says what each may be. */
export const MAP_FIELDS_DECIDED_PER_RECIPIENT = [
  'tokens', 'wallSegments', 'lights', 'fogData', 'spiritLayerUrl', 'annotations',
] as const satisfies readonly (keyof MapRow)[];

/**
 * Never sent to a member. This describes the map members are sent
 * (filterMapData, and mapSelectFor). Four replies to
 * the GM alone return the stored row whole: `POST /maps`,
 * `POST /maps/import-uvtt`, `PUT /maps/:id` and `POST /maps/:id/tokens`, the
 * last two with only the tokens, walls and lights its lists hold, and its fog
 * as it is read (withReadLists in routes/maps.ts).
 */
export const MAP_FIELDS_NEVER_SENT = [] as const satisfies readonly (keyof MapRow)[];

type MapFieldSentToEveryone = (typeof MAP_FIELDS_SENT_TO_EVERYONE)[number];
type MapFieldForTheGm = (typeof MAP_FIELDS_FOR_THE_GM)[number];
type MapFieldDecidedPerRecipient = (typeof MAP_FIELDS_DECIDED_PER_RECIPIENT)[number];

/**
 * The columns a member of this role is sent as stored, as a Prisma select.
 * The map list and the campaign fetch read each map's metadata with it,
 * leaving out its tokens, walls, lights and fog, decide the spirit layer
 * address themselves, and send the scale in step as filterMapData does.
 */
export const mapSelectFor = (userRole: string) => ({
  ...Object.fromEntries(MAP_FIELDS_SENT_TO_EVERYONE.map((field) => [field, true])) as { [K in MapFieldSentToEveryone]: true },
  ...Object.fromEntries(MAP_FIELDS_FOR_THE_GM.map((field) => [field, userRole === 'GM'])) as { [K in MapFieldForTheGm]: boolean },
}) satisfies Prisma.MapSelect;

/** Each field decided for a recipient, as it is sent. */
interface MapFieldsDecided {
  /** The GM's every token; anyone else's as tokensAndLightsSentTo leaves them. */
  tokens: Token[];
  /** Every wall; for anyone but the GM a locked door as a closed one (wallsSentTo). */
  wallSegments: WallSegment[];
  /** Every light for the GM; for anyone else those that light ground their own tokens see (lightsSentTo). */
  lights: LightSource[];
  /** The GM's alone; anyone else is sent the revealed cells by their own event. */
  fogData: FogState | null;
  /** Null for anyone who cannot see the spirit layer. */
  spiritLayerUrl: string | null;
  /** Empty for everyone: nothing reads them, and a campaign import stores whatever its archive held. */
  annotations: [];
}

/** The fields decided for one recipient, every one of the list's and nothing else. */
type DecidedForRecipient = { [K in MapFieldDecidedPerRecipient]: MapFieldsDecided[K] };

/** The columns one member is sent as stored: the GM's own are absent for anyone else. */
type SentAsStored = Pick<MapRow, MapFieldSentToEveryone> & Partial<Pick<MapRow, MapFieldForTheGm>>;

/** A map as one member is sent it: the columns sent as stored, and those decided for them. */
export type MapSent = SentAsStored & DecidedForRecipient;

function mapFieldsAsStored(stored: MapRow, userRole: string): SentAsStored {
  const map = scaleInStep(stored);
  const fields = [...MAP_FIELDS_SENT_TO_EVERYONE, ...(userRole === 'GM' ? MAP_FIELDS_FOR_THE_GM : [])];
  return Object.fromEntries(fields.map((field) => [field, map[field]])) as SentAsStored;
}

/** What a map's tokens, lighting and fog are: all that decides which of its tokens and lights a member is sent. Its lights as they are stored, or as they were. */
export type MapTokenSight = Pick<
  MapRow,
  'id' | 'tokens' | 'lightingEnabled' | 'wallSegments' | 'width' | 'height' | 'gridSize' | 'globalIllumination'
  | 'fogEnabled' | 'fogData'
> & { lights: unknown };

/** Whether a token on a map with fog has its centre on a revealed square (centreCell), wherever it is asked to stand. */
export function outOfFog({ fogData, width, height }: Pick<MapRow, 'fogData' | 'width' | 'height'>): (token: Pick<Token, 'position' | 'size'>) => boolean {
  const revealed = revealedSquares(fogData, { width, height });
  return (token) => {
    const cell = centreCell(token, { width, height });
    return cell !== null && revealed(cell);
  };
}

/** The squares a token's picture covers any of, by their numbers as fog counts them. A picture shown whole and turned may reach over the squares around its own: as far as its corners do. */
function squaresUnder(token: Token, { width, height }: Pick<MapRow, 'width' | 'height'>): number[] {
  const place = placeOf(token.position);
  if (!place) return [];
  const own = sizeInCells(token.size);
  const isTurned = token.displayMode === 'full-art' && (token.rotation ?? 0) % 180 !== 0;
  const [wide, tall] = isTurned ? [Math.hypot(own.width, own.height), Math.hypot(own.width, own.height)] : [own.width, own.height];
  const covered = (from: number, own: number, side: number, limit: number): [number, number] => {
    const start = from + (own - side) / 2;
    return [Math.max(0, Math.floor(roundPosition(start))), Math.min(limit, Math.ceil(roundPosition(start + side)))];
  };
  const [left, right] = covered(place.x, own.width, wide, width);
  const [bottom, top] = covered(place.y, own.height, tall, height);
  const squares: number[] = [];
  for (let y = bottom; y < top; y += 1) for (let x = left; x < right; x += 1) squares.push((height - 1 - y) * width + x);
  return squares;
}

/** The squares of a map with fog that a page shows any of, given the tokens it is sent: those revealed, and those under each token, which it draws over the fog as light as the ground there is. */
function squaresShown(map: Omit<MapTokenSight, 'tokens'>, sent: readonly Token[]): Squares {
  const revealed = revealedSquares(map.fogData, map);
  const under = new Set(sent.flatMap((token) => squaresUnder(token, map)));
  return squaresOf(map, (square) => revealed(square) || under.has(square));
}

/**
 * Whether a change of a map's fog may change which of its lights anyone is
 * sent (lightsSentTo), asked without working out what anyone sees: `after` is
 * the fog it comes to, and `crossed` the tokens it uncovers or covers. It may
 * where a square that comes to be shown or no longer is, by the fog or by the
 * picture of one of those tokens, is one that a light which shines would reach
 * with no wall in its way.
 */
export function fogChangesLights(
  map: Pick<MapTokenSight, 'lightingEnabled' | 'lights' | 'fogData' | 'width' | 'height' | 'gridSize'>, after: FogState, crossed: readonly Token[]
): boolean {
  const shining = map.lightingEnabled ? lightsThatShine(readLights(map.lights)) : [];
  if (shining.length === 0) return false;
  const { width, height, gridSize } = map;
  const [was, is] = [revealedSquares(map.fogData, map), revealedSquares(after, map)];
  const others = new Uint8Array(width * height);
  for (let square = 0; square < others.length; square += 1) if (was(square) !== is(square)) others[square] = 1;
  for (const token of crossed) for (const square of squaresUnder(token, map)) others[square] = 1;
  /** The first square along a side that a light so far along it may reach any of, and the one after the last. */
  const within = (at: number, reach: number, side: number): [number, number] => [
    Math.max(0, Math.floor((at - reach) / gridSize)), Math.min(side, Math.ceil((at + reach) / gridSize)),
  ];
  return shining.some(({ x, y, dimRadius }) => {
    const reach = dimRadius * gridSize;
    const [[left, right], [top, bottom]] = [within(x, reach, width), within(y, reach, height)];
    for (let row = top; left < right && row < bottom; row += 1) {
      if (others.subarray(row * width + left, row * width + right).includes(1)) return true;
    }
    return false;
  });
}

/**
 * Whether anyone but the GM is sent a token of a map where it stands, for the
 * tokens the role filter keeps for them (`forRole`): one the map's fog leaves
 * them (leftByFog) that is in their sight (inSight), so on a map with fog and
 * dynamic lighting both, one that is each. Their own is theirs wherever it
 * stands. `viewer` is from viewerIdFor, so a spectator, who controls nothing,
 * is sent the tokens out of fog alone and none on a lit map. What it answers
 * can be asked again of a token put somewhere else, as a drag does.
 */
export function tokenSight(map: Omit<MapTokenSight, 'tokens'>, forRole: Token[], viewer: string | undefined): TokenSight {
  const sightOf = sightOn(map, forRole, viewer);
  const [left, seen] = [leftByFog(map, viewer), inSight(map, forRole, viewer, sightOf)];
  return Object.assign((token: TokenPlaced) => left(token) && seen(token), map.lightingEnabled ? workOf(sightOf) : NO_WORK);
}

/** What of a token decides whether a member is sent it where it stands. */
type TokenPlaced = Pick<Token, 'position' | 'size' | 'controlledBy'>;

/** Whether a member is sent a token where it stands: asked at once, or once the work of it is done `ahead`. */
export interface TokenSight {
  (token: TokenPlaced): boolean;
  ahead(): InSteps<void>;
  /** The corners of what their tokens look out on, which this keeps from when it is worked out (LOOKED_AT_MOST). */
  corners(): number;
  /** All the outlines it keeps then: those, and what each light reaches, which it shares with everybody else's of one read. It keeps nothing else of the map but its fog. */
  outlines(): Outline[];
}

/** Nothing to work out ahead, and nothing to keep. */
const NO_WORK = { *ahead(): InSteps<void> { /* Nothing. */ }, corners: () => 0, outlines: (): Outline[] => [] };

/** The GM's: every token, wherever it is. */
export const EVERY_TOKEN: TokenSight = Object.assign(() => true, NO_WORK);

/**
 * Whether light and walls let anyone but the GM see a token where it stands,
 * whatever the fog: any on a map without dynamic lighting, and on a lit one
 * what the player's own tokens among `forRole` make out, those among it.
 * What they see is worked out when it is first asked, so not at all where the
 * fog leaves nothing to ask it of.
 */
export function inSight(
  map: Omit<MapTokenSight, 'tokens'>, forRole: Token[], viewer: string | undefined, sightOf = sightOn(map, forRole, viewer)
): (token: Pick<Token, 'position' | 'size' | 'controlledBy'>) => boolean {
  if (!map.lightingEnabled) return () => true;
  return (token) => {
    if (viewer !== undefined && token.controlledBy === viewer) return placeOf(token.position) !== null;
    return sightOf().seesToken(token);
  };
}

/** Told of each time a player's sight of a lit map was worked out, by the map's id, and whether part of it was given up on (PlayerSight). */
let sightWorkedOut: (mapId: string, isCutShort: boolean) => void = () => { /* Nobody has asked. */ };

/** Have `listener` told of each. One at a time: a second takes the place of the first. */
export function onSightWorkedOut(listener: typeof sightWorkedOut): void {
  sightWorkedOut = listener;
}

/**
 * The players' tokens of a map that see nothing, and the lights that light
 * nothing, as it stands, because casting their rays was given up on, or for a
 * token because its player's others had come to all that may be looked at for
 * one (SIGHT_LIMITS). Nothing is cast for it: it is what players' sight of the
 * map came to when it was last worked out, and says nothing of a token or a
 * light nobody's sight was asked of.
 */
export function cutShortOn(map: Omit<MapTokenSight, 'tokens'> & { tokens: unknown }): { tokens: Token[]; lights: LightSource[] } {
  if (!map.lightingEnabled || cutShort.size + leftOut.size === 0) return { tokens: [], lights: [] };
  const wallsKey = wallsFingerprint(map.wallSegments, readWalls(map.wallSegments));
  const isGivenUpOn = (from: { x: number; y: number }, radiusPx: number, testsAtMost: number) => cutShort.has(reachKey(from, radiusPx, testsAtMost, wallsKey, map));
  const looks = looksThrough(map);
  const isLeftOut = ({ id, controlledBy }: Token) => {
    const theirs = controlledBy ? leftOut.get(leftOutKey(map.id, controlledBy)) : undefined;
    return theirs !== undefined && theirs.of === looks && theirs.tokens.has(id);
  };
  return {
    tokens: readTokens(map.tokens).filter((token) => {
      const centre = tokenCentre(token, map.gridSize, map.height);
      return !!token.controlledBy && token.visible && centre !== null && (isGivenUpOn(centre, 0, LOOKED_AT_MOST.testsOfToken) || isLeftOut(token));
    }),
    lights: lightsThatShine(readLights(map.lights)).filter((light) => isGivenUpOn(light, light.dimRadius * map.gridSize, LOOKED_AT_MOST.testsOfLight)),
  };
}

/** What anyone but the GM sees of a lit map: worked out once, all that is left of it when it is asked for, or in steps ahead of that. */
interface SightOfMap extends Pick<TokenSight, 'ahead' | 'corners' | 'outlines'> {
  (): PlayerSight;
}
const workOf = ({ ahead, corners, outlines }: SightOfMap) => ({ ahead, corners, outlines });

/** The work of sightOn, by a function apart from it: whoever keeps the answer would keep the map with it otherwise. */
const sightFrom = (map: Omit<MapTokenSight, 'tokens'>, forRole: Token[], viewer: string | undefined) => function* (): InSteps<PlayerSight> {
  const sight = yield* playerSightInSteps(forRole, viewer, map.wallSegments, map.width, map.height, map.gridSize, map.lights, map.globalIllumination);
  noteLeftOut(map, viewer, sight.leftOut);
  sightWorkedOut(map.id, sight.isCutShort);
  return sight;
};

/** What anyone but the GM sees of a lit map by their own tokens among `forRole`. */
function sightOn(map: Omit<MapTokenSight, 'tokens'>, forRole: Token[], viewer: string | undefined): SightOfMap {
  let known: { sight: PlayerSight } | { begin: () => InSteps<PlayerSight>; work?: InSteps<PlayerSight> } = { begin: sightFrom(map, forRole, viewer) };
  const nextStep = (): PlayerSight | undefined => {
    if ('sight' in known) return known.sight;
    const { begin, work = begin() } = known;
    // One that fails is begun again by whoever asks next, who is then told of it.
    known = { begin };
    const { done, value } = work.next();
    known = done ? { sight: value } : { begin, work };
    return done ? value : undefined;
  };
  const made = () => {
    for (;;) {
      const seen = nextStep();
      if (seen) return seen;
    }
  };
  const looks = () => ('sight' in known ? known.sight.viewers.map(({ sight }) => sight) : []);
  return Object.assign(made, {
    *ahead(): InSteps<void> { while (!nextStep()) yield; },
    corners: () => looks().reduce((sum, outline) => sum + cornersOf(outline), 0),
    outlines: () => [...looks(), ...('sight' in known ? known.sight.lits.map(({ reach }) => reach) : [])],
  });
}

/**
 * Whether a map's fog leaves anyone but the GM a token where it stands: any
 * while fog is off, and otherwise one on a revealed square, and their own
 * wherever it is. It says nothing of light (inSight).
 */
export function leftByFog(map: Pick<MapRow, 'fogEnabled' | 'fogData' | 'width' | 'height'>, viewer: string | undefined): (token: Pick<Token, 'position' | 'size' | 'controlledBy'>) => boolean {
  if (!map.fogEnabled) return () => true;
  const shown = outOfFog(map);
  return (token) => (viewer !== undefined && token.controlledBy === viewer) || shown(token);
}

/** A map as its tokens and lights are worked out for a member: its tokens as they are stored, or as they were read. */
type MapToSend = Omit<MapTokenSight, 'tokens'> & { tokens: unknown };

/** What one member is sent of a map by what their own tokens see of it, on a lit one. */
export interface SentByWhatTheySee {
  /** The GM every one, and anyone else those the role filter keeps for them where they are sent a token there (tokenSight). */
  tokens: Token[];
  /** Whether they see one of the tokens that may be theirs, wherever it stands (inSight): asked at once, or once the work of it is done `ahead`. */
  sees: TokenSight;
  /** The work of lightsSentTo, for whoever wants them. */
  lights(): InSteps<LightSource[]>;
}

/**
 * What a member is sent of a map's tokens and lights, worked out for all of it
 * once: a cast of rays or a token a step. The map's own copy (filterMapData), a
 * drag, a drop, a change of the fog, and anything that names what the map
 * sends, such as the initiative order's characters, ask this or tokenSight,
 * which answers the same of one token at a time.
 */
export function* tokensAndLightsSentTo(
  map: MapToSend, role: string | undefined, spiritVisible: boolean, userId: string | undefined
): InSteps<SentByWhatTheySee> {
  const userRole = role ?? 'PLAYER';
  const forRole = filterTokensByRole(map.tokens, userRole, spiritVisible, userId);
  if (userRole === 'GM') return { tokens: forRole, sees: EVERY_TOKEN, lights: () => lightsSentTo(map, userRole, spiritVisible, userId) };
  const viewer = viewerIdFor(userRole, userId);
  const sightOf = sightOn(map, forRole, viewer);
  const left = forRole.filter(leftByFog(map, viewer));
  const sees = Object.assign(inSight(map, forRole, viewer, sightOf), map.lightingEnabled ? workOf(sightOf) : NO_WORK);
  // Not at all where the fog leaves none but their own to ask it of.
  if (left.some((token) => viewer === undefined || token.controlledBy !== viewer)) yield* sees.ahead();
  const tokens: Token[] = [];
  for (const token of left) {
    if (sees(token)) tokens.push(token);
    yield;
  }
  return { tokens, sees, lights: () => lightsSeen(map, sightOf, tokens) };
}

/**
 * Which of these tokens of the table's map a player's or a spectator's
 * initiative order lists, where they are in it: those the role filter keeps
 * for them (visible, on their plane) and the map's fog does not cover, and
 * their own under it (leftByFog). One in the clear and out of their sight on
 * a lit map is listed, with its name and picture.
 */
export function listedInOrder(map: Omit<MapTokenSight, 'tokens'>, tokens: unknown, role: string, spiritVisible: boolean, userId: string): Token[] {
  return filterTokensByRole(tokens, role, spiritVisible, userId).filter(leftByFog(map, viewerIdFor(role, userId)));
}

/** What decides whether a token is a member's to see where it stands. */
export type TokenAsItStood = Pick<Token, 'id' | 'position' | 'size' | 'controlledBy' | 'layer' | 'visible'>;

/** That much of a token, for whoever keeps it while something waits. */
export const asItStood = ({ id, position, size, controlledBy, layer, visible }: TokenAsItStood): TokenAsItStood => ({ id, position, size, controlledBy, layer, visible });

/** A token as it stood on the table's map before a change of it. `clear` is whether the map's fog, if it has any, left it uncovered there and then. */
export type TokenVersion = Token & { clear: boolean };

/** One token a change touched, and how the pages last had it: null where players had none, since it was not there or was hidden, or where what they had is not known. */
export interface TokenChanged { id: string; was: TokenVersion | null }

/**
 * A token as a member was sent it before a change, or undefined where they
 * were not: what the map fetch gave them of it. It goes by the fog as it was,
 * and on a lit map by what they see of the map as it stands.
 *
 * A player's own token is theirs under the fog too. A shown one on the spirit
 * plane puts them there (seesSpiritPlane), so it reached them whatever plane
 * they are on by now, which its own change may have decided.
 */
function tokenSentBefore(
  { clear, ...token }: TokenVersion, seen: ReturnType<typeof inSight>,
  userRole: string, spiritVisible: boolean, userId: string | undefined
): Token | undefined {
  const viewer = viewerIdFor(userRole, userId);
  if (viewer !== undefined && token.controlledBy === viewer) {
    return filterTokensByRole([token], 'PLAYER', spiritVisible || token.layer === 'spirit', viewer)[0];
  }
  return clear && seen(token) ? filterTokensByRole([token], userRole, spiritVisible, userId)[0] : undefined;
}

/**
 * The token a member's request names, if they may know it is there: any for
 * the GM, and for anyone else one they control or are sent. Undefined for any
 * other, so that a request naming it is answered as one naming no token is.
 * `spiritVisible` is whether they see the spirit plane.
 */
function* tokenKnownTo(map: MapTokenSight, userRole: string | undefined, spiritVisible: boolean, userId: string | undefined, tokenId: string): InSteps<Token | undefined> {
  const theirs = tokenOfTheirs(map, userRole, userId, tokenId);
  if (theirs) return theirs;
  const { tokens } = yield* tokensAndLightsSentTo(map, userRole, spiritVisible, userId);
  return tokens.some((t) => t.id === tokenId) ? readTokens(map.tokens).find((t) => t.id === tokenId) : undefined;
}

/**
 * The token by that id where it is the member's whatever they are sent: any
 * for the GM, and a player's own. Asked under a map's lock, where what they
 * see of it is not worked out (tokenKnownTo): everybody else who changes the
 * map waits for that lock.
 */
export function tokenOfTheirs(map: Pick<MapRow, 'tokens'>, userRole: string | undefined, userId: string | undefined, tokenId: string): Token | undefined {
  const viewer = viewerIdFor(userRole, userId);
  return readTokens(map.tokens).find((t) => t.id === tokenId && (userRole === 'GM' || (viewer !== undefined && t.controlledBy === viewer)));
}

/**
 * tokenKnownTo, asking the database which plane they see: for every token but
 * one of theirs, so that a request naming one they may not know of takes the
 * same reads as one naming none. Worked out with the thread given back now
 * and then (`workOut`, longWork.ts), so whoever asks has it done one at a time
 * (oneForMember in websocket/mapAccess.ts, or middleware/oneAfterAnother.ts).
 */
export async function tokenNamed(
  map: MapTokenSight & Pick<MapRow, 'campaignId'>,
  userRole: string | undefined,
  userId: string | undefined,
  tokenId: string,
  workOut: WorkOut
): Promise<Token | undefined> {
  const theirs = tokenOfTheirs(map, userRole, userId, tokenId);
  if (theirs || userRole === 'GM') return theirs;
  const spiritVisible = userId !== undefined && await getSpiritVisibility(map.campaignId, userId);
  return workOut(tokenKnownTo(map, userRole, spiritVisible, userId, tokenId));
}

/**
 * A map as one member is sent it, built from the lists above: the columns
 * they are sent as stored, then each one decided for this recipient.
 *
 * - CRITICAL: Never send spirit layer data to non-privileged users
 *
 * @param mapData - The stored map row, read whole
 * @param userRole - The user's campaign role
 * @param spiritVisible - Whether the spirit layer is visible to this user
 * @returns The map safe to send to this user
 */
export function* filterMapData(
  mapData: MapRow,
  userRole: string,
  spiritVisible: boolean,
  /**
   * Who is asking. Required — pass `undefined` deliberately if there is
   * genuinely no user, never by leaving it off.
   *
   * It says which tokens are theirs, and while it was optional one of the
   * three call sites simply omitted it: the REST map fetch handed a player
   * every token on a lit map, silently, because a missing argument read exactly
   * like "this user has no lighting restrictions". Nobody controls nothing now
   * (viewerIdFor), so leaving it out can only hide too much.
   */
  userId: string | undefined
): InSteps<MapSent> {
  const theirs = yield* tokensAndLightsSentTo(mapData, userRole, spiritVisible, userId);
  return yield* mapWithDecided(mapData, userRole, spiritVisible, theirs);
}

/**
 * filterMapData for a member who is sent the map because these tokens
 * changed, or null where each is to them what it was: one they were not sent
 * before and are not now, or one changed only in what is the GM's alone of
 * it. The map arriving would tell them that something they are not sent had
 * changed. Their sight on a lit map is worked out once for both.
 */
export function* filterMapChange(mapData: MapRow, userRole: string, spiritVisible: boolean, userId: string | undefined, changed: readonly TokenChanged[]): InSteps<MapSent | null> {
  const theirs = yield* tokensAndLightsSentTo(mapData, userRole, spiritVisible, userId);
  const { tokens, sees } = theirs;
  let isSameToThem = userRole !== 'GM';
  for (const { id, was } of changed) {
    if (!isSameToThem) break;
    if (was?.clear) yield* sees.ahead();
    isSameToThem = isDeepStrictEqual(
      was ? tokenSentBefore(was, sees, userRole, spiritVisible, userId) : undefined,
      tokens.find((token) => token.id === id)
    );
    yield;
  }
  return isSameToThem ? null : yield* mapWithDecided(mapData, userRole, spiritVisible, theirs);
}

/** The map a member is sent, given which of its tokens and its lights they are. */
function* mapWithDecided(mapData: MapRow, userRole: string, spiritVisible: boolean, { tokens, lights }: SentByWhatTheySee): InSteps<MapSent> {
  const decided: DecidedForRecipient = {
    tokens,
    lights: yield* lights(),
    // Remove spirit layer URL if user shouldn't see it
    spiritLayerUrl: (userRole === 'GM' || spiritVisible) ? mapData.spiritLayerUrl : null,
    // Wall segments are sent to all roles (players need them for visibility
    // rendering), a locked door to anyone but the GM as a closed one
    wallSegments: wallsSentTo(userRole, mapData.wallSegments),
    // Fog data is GM-only (full state); players receive derived revealed-cells via WebSocket
    fogData: userRole === 'GM' ? readFog(mapData.fogData) : null,
    annotations: [],
  };
  return { ...mapFieldsAsStored(mapData, userRole), ...decided };
}
