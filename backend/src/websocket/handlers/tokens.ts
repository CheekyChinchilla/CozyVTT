// ============================================
// Token movement handlers
// token.move.start / token.move (throttled) / token.move.end
// ============================================

import { Server } from 'socket.io';
import { throttle } from '../../utils/throttle';
import { AuthenticatedFields, AuthenticatedSocket } from '../auth';
import { prisma } from '../../config/database';
import {
  canActOnTokenPlane, EVERY_TOKEN, filterTokensByRole, planesOn, PLANES_SELECT, TOKEN_SIGHT_SELECT, tokenForRecipient, tokenNamed,
  tokenOfTheirs, tokensAndLightsSentTo, tokenSight, viewerIdFor, type MapSeen, type TokenSight,
} from '../../utils/spirit-layer';
import logger from '../../utils/logger';
import { inRoom, longWork, type WorkOut } from '../../utils/longWork';
import { keptInBytes } from '../../utils/keptInBytes';
import { CORNER_BYTES, cornersOf, type Outline } from '../../utils/outline';
import { broadcastMapData, pagesOf, RateLimiter, tellingOr, type MapNews, type TokenNews, Token, tokenMoveLimiter, limiterKey, withinCeiling, toldNotMade } from '../shared';
import { readTokens, replaceToken, toJson } from '../../utils/prisma-json';
import { MAP_TURN_LIMITS, mapChangesWaiting, tellInMapTurn, withMapsLocked, positionOnMap, type MapTelling, type MapTurn } from '../../utils/mapTokens';
import { placeOf } from '../../utils/tokenCentre';
import { turnThatIsWaitedFor } from '../../services/changeThatWaits';
import { canControlToken, canMoveTokensNow, canReadMap, MOVE_SPECTATOR_REFUSAL, PAUSED_MOVE_REFUSAL } from '../../services/permissions';
import { asPage, bestEffort, campaignSockets, oncePerMemberInSteps, stillInCampaign, workOutAhead } from '../utils';
import { isRefused, mayActOnMap, NOT_IN_CAMPAIGN, oneForMember, roleIn, roleNow, roleSince, sentOn, type MapMember } from '../mapAccess';
import { inBackground } from '../../utils/backgroundWork';
import { orderCrossedBy, tokenNews, tokensAsTold, withoutTheGms } from '../fogTokens';
import { noteSightChange, noteTokensGiven, sightChangesOf, sightIsToTell, tokensGivenTo } from '../sightChanges';
import { noteCarriedPicture } from '../../utils/carriedPictures';
import { getState as getCombatState } from '../initiativeState';
import { orderFollows, resendInitiativeSoon } from './initiative';
import { lightsHeldBy, lightsOf, tellLights } from '../lightsHeld';
import { tellAsRead } from '../readAgain';
import { campaignLine, placeIn } from '../../utils/campaignLine';
import { createTurnQueue } from '../../utils/turnQueue';
import { within } from '../../utils/within';
import { failedTo } from '../../utils/failedTo';

/**
 * A drop that is saved, as much of it as says what to tell. It waits to be told,
 * so the map is not among it: that is read again where it is (tellOfDrop).
 */
interface Dropped {
  tokenId: string;
  /** Where the token stood, and where it was put. */
  from: Token['position'];
  at: Token['position'];
  /** Whom the map is sent to where the drop can only be told later. */
  news: TokenNews;
  /** Whom it is sent to besides, for a token that had no place until now. */
  given: TokenNews | null;
  /** Whether it changes what its player sees of a lit map, and whether it changes the initiative order players are sent. */
  changesSight: boolean;
  changesOrder: boolean;
}

/** How one member is sent a dragged token. */
interface FrameRecipient {
  /** The role this was decided for: it says nothing of what they may have in another. */
  role: AuthenticatedFields['role'];
  /** Whether they are sent the token where it is put (tokenSight): what they see of a lit map is worked out ahead of asking. */
  sees: TokenSight;
  /** The token as they are sent it, with only the fields they may have. */
  shown: (token: Token) => Token;
}

/**
 * Who a drag's frames may reach, and which of them have the token now.
 * `unsure` are those of `holding` who may not: what players are sent of the
 * map has changed under the drag, and what they were told of the token then
 * went by where it is stored. `taken` are the connections whose pages a frame
 * took it from, with what their member had been given by then (tokensGivenTo),
 * while what players are sent of the map stays as it was; `lost` are all it was
 * taken from since the drag began, who are given it back where the drag comes
 * to nothing, though they may not be followed any more.
 * `changes` is the map's count of such changes when this was decided
 * (sightChangesOf); once it has moved on, this is not to be sent by.
 */
interface DragAudience {
  recipients: Map<string, FrameRecipient>;
  holding: Set<string>;
  unsure: Set<string>;
  taken: Map<string, number>;
  lost: Set<string>;
  changes: number;
  /** The token as it was read to decide this, but for the GM's notes and stat block, or null where it is gone. */
  token: Token | null;
  /** How many bytes it takes, with what its members see. */
  bytes: number;
  /** Whom the map is sent to where the token can only be put back later, by it: whoever is sent the token where it stands. */
  stands: TokenNews;
}

/** One drag's frames, counted as they are taken up, and the last one sent on. */
interface Drag {
  /** The map it began on. */
  mapId: string;
  taken: number;
  sent: number;
  /** The last frame that came while who sees the token is being worked out: it goes on once that is known. Null where none waits. */
  newest: { x: number; y: number; turn: number } | null;
  /** Its pick-up named a token the sender may know of (tokenNamed). Until that is judged no frame is answered: an answer would tell the two apart. */
  named: boolean;
}

/** What a drag's frames have left behind: whom it was decided for, those who have the token since an earlier decision among them, and which of them have it. */
type DragLeft = Omit<DragAudience, 'recipients' | 'token' | 'bytes'> & { recipients: ReadonlySet<string> };
const leftOf = ({ recipients, token: _token, bytes: _bytes, ...left }: DragAudience): DragLeft => ({ ...left, recipients: new Set([...recipients.keys(), ...left.holding]) });
/** Whether what a drag has left is to be put right on a page, by its connection's id: it was decided for it, or a frame took the token from it. */
const wasReached = ({ recipients, lost }: DragLeft, id: string): boolean => recipients.has(id) || lost.has(id);

/** What a decision takes besides what its members see: the token, with all that is written on it, and who they are. */
const DECISION_BYTES = 20_000;

/** A drag nobody is decided for. */
const nobodyYet = (changes: number): DragAudience => ({ recipients: new Map(), holding: new Set(), unsure: new Set(), taken: new Map(), lost: new Set(), changes, token: null, bytes: DECISION_BYTES, stands: { gm: true, tokens: [] } });

/** Who sees the token of a drag, as last decided. */
interface DragDecision {
  seenAs: string;
  at: number;
  mapId: string;
  changes: number;
  /** Null once no frame is sent by it any more: what the players see is let go then (DRAG_DECISION_MS). */
  deciding: Promise<DragAudience> | null;
  /**
   * Whom the drag's frames have reached and left with the token, null where
   * none went to anyone. A decision that failed sent nothing, so the one
   * before it still tells: taken for none, a page a frame gave the token to
   * would be left drawing it where it was carried.
   */
  left: Promise<DragLeft | null>;
  undecided: boolean;
  /** Until when it is kept though the map has changed since: it was decided DRAG_DECIDED_AT_MOST times without keeping up. */
  keptUntil: number;
}

/** Why a socket may not move a token, in the words the client already shows. */
const OTHER_PLANE_REFUSAL = 'You cannot interact with spirit layer tokens';

const moveRefusal = (role: string | undefined): string =>
  role === 'SPECTATOR' ? MOVE_SPECTATOR_REFUSAL : 'You do not have permission to move this token';

/**
 * How long a drag's decision of who may see the token is reused, at most,
 * lit map or not. On a lit map the decision includes each player's line of
 * sight, which on a map of a thousand walls takes tens of milliseconds per
 * player token and per light, and every frame is tested against it, so it
 * is worked out again no more often than this. That sight is megabytes on a
 * large map, so it is not kept for longer either, though the token is.
 */
export const DRAG_DECISION_MS = 1000;

/**
 * `decideMs`: how long the reads of that decision may take. Frames wait for
 * it, and one that never came back would keep every later frame of the drag
 * from everyone.
 *
 * `corners`: what every player sees is kept until all of them are decided, so
 * once what those before look out on comes to this many corners, up to 24
 * bytes each, nobody more is followed: they are told of the token where it is
 * put down. A table with a few tokens each comes to a small part of it on the
 * largest map (LOOKED_AT_MOST).
 */
export const DRAG_LIMITS = { decideMs: 5_000, corners: 1_500_000 };

/** The one such decision that takes long, of the whole process, and those waiting for it, by whose campaign they are of: each keeps what all its players see. */
const longDecisions = campaignLine();

/**
 * How much the decisions kept for DRAG_DECISION_MS may take together, in the
 * whole process: past it the oldest is let go, and its drag's next frame
 * decides again. A page drags one token at a time, and one more of a map of
 * ordinary size takes tens of kilobytes.
 */
export const DRAG_SIGHTS_KEPT = { atMostBytes: 12_000_000 };
const dragSights = keptInBytes(DRAG_SIGHTS_KEPT);
/** What they take now, for the tests. */
export const dragSightsKept = (): number => dragSights.bytes();

/** The tokens one connection may be dragging at once. A page drags one: of more, the one picked up longest ago is let go for it. */
export const DRAGGED_AT_MOST = 20;

/** How often a member's page is told where a token stands whose drop was refused before anything was read, with no drag of it to put back. */
const PUT_BACKS = { limit: 10, windowMs: 1000 };
const putBackLimiter = new RateLimiter();

/** Who sees a dragged token was not decided: the drag is over, or its sender has too many of these and other work waiting, and is told so (`refused`). */
class NotDecided extends Error {
  constructor(readonly refused: string | null) { super('Who sees a token being dragged was not decided'); }
}

/**
 * How often who may see a token being dragged is decided for one frame, where
 * what players are sent of the map changes each time before that is done. A
 * player can open and close a door, or move their own token, many times a
 * second, so the frame then goes to the GM's pages alone, and players' wait
 * DRAG_UNSETTLED_MS before it is decided again.
 */
const DRAG_DECIDED_AT_MOST = 3;
const DRAG_UNSETTLED_MS = 250;

/** The number a drop gives for a side, or none that any map takes (positionOnMap). */
const numberIn = (value: unknown): number => (typeof value === 'number' ? value : Number.NaN);

export function registerTokenHandlers(io: Server, socket: AuthenticatedSocket): void {
  /**
   * Who is sent a token's drag frames: the GM's sockets, and the players the
   * map fetch would send the token to where each frame puts it. On a lit map
   * that means their tokens can see that position, so a token carried out of
   * a player's sight stops reaching them, and they are told it has gone, at
   * the frame that takes it out; one carried into their sight is sent to
   * them there. Frames arrive up to sixty times a second, so the expensive
   * part (who may have the token at all, and each player's line of sight) is
   * decided once, on the start event or the first frame, and each frame only
   * tests its position against it. The decision is reused until
   * token.move.end clears it, or until the token is hidden, shown or moved to
   * the other plane mid-drag, which changes who may see it and so decides
   * again. Who may see it also turns on the fog, on each player's plane, on
   * a lit map on the walls, lights and their own tokens, which can change
   * mid-drag without touching the token: each such change is counted, and
   * the decision made again at the next frame (sightChangesOf). A role that
   * changed is noticed at once too (decidedFor). It is made again at least
   * every DRAG_DECISION_MS as well, for the map on screen.
   */
  const drags = new Map<string, DragDecision>();
  const seenAs = (token: Pick<Token, 'visible' | 'layer'>) => `${token.visible !== false}|${token.layer}`;
  /**
   * This connection's token.move.start and token.move.end take turns, by
   * token, in the order they arrive. An arrow key sends the two back to back,
   * and each awaits its own reads, so a drop handled beside its pick-up would
   * be judged before the drag is recorded: refused then, it would be put back
   * only on the mover's screen, and the pick-up would record a drag that
   * nothing ends. Another token's events do not wait.
   */
  const moveTurns = createTurnQueue();
  /**
   * The drag each token is in on this connection: from the arrival of its
   * token.move.start to the arrival of the next token.move.end, or until a
   * frame finds the token gone, or not the sender's before the pick-up is
   * judged, or the connection leaves the campaign. A frame takes the drag it
   * arrived in and is passed on only while that drag goes on, asked again
   * right before it is sent. A drop does not wait for the frames before it,
   * which may still be held by the throttle or reading the map, and one sent
   * after it drew the token back where it had been carried, over the drop's
   * own word or its put-back. So a frame the drop overtook goes to nobody, and
   * so does one sent with no pick-up before it. Both ends are noted as the
   * events arrive, before anything is awaited, so no order of reads lets a
   * frame by.
   *
   * A drop ends the drag whatever else becomes of it: over its flood
   * ceiling, or with a map id that is none, it is still the mover putting
   * the token down. A pick-up opens one only if it is inside its own ceiling
   * and names a token on a map this member may read; it is noted while that
   * is being read, and taken out again if there is none.
   */
  const carrying = new Map<string, Drag>();
  /** The oldest of more drags than a page has (DRAGGED_AT_MOST) goes back as it does where its carrier leaves. */
  function letGoOfOldest(campaignId: string): void {
    const [oldest] = carrying.size > DRAGGED_AT_MOST ? carrying.keys() : drags.size > DRAGGED_AT_MOST ? drags.keys() : [];
    if (oldest === undefined) return;
    const drag = drags.get(oldest);
    drags.delete(oldest);
    carrying.delete(oldest);
    if (drag) releaseHeld(campaignId, oldest, drag);
  }
  /** A token gone from this map leaves nobody to put it back for. */
  function forgetAudience(tokenId: string, mapId: string): void {
    if (drags.get(tokenId)?.mapId === mapId) drags.delete(tokenId);
  }
  function dragAudienceFor(campaignId: string, mapId: string, token: Token): Promise<DragAudience> {
    const cached = drags.get(token.id);
    const now = Date.now();
    const changes = sightChangesOf(mapId);
    const sameSight = cached !== undefined && cached.mapId === mapId && cached.seenAs === seenAs(token);
    // One still being worked out is waited for though the map has changed
    // since, or each frame that comes meanwhile would work out its own.
    if (sameSight && cached.deciding && cached.undecided) return cached.deciding;
    const kept = cached !== undefined && (cached.changes === changes || now < cached.keptUntil);
    if (sameSight && cached.deciding && kept && now - cached.at < DRAG_DECISION_MS) return cached.deciding;
    // The promise is cached, not its result, so frames that arrive while the
    // first one is still being decided wait for it instead of deciding again.
    // Decided again for the same drag, who has the token is what the frames
    // so far have left them with; a change of visibility or plane has its own
    // fan-out, so who has it then starts again from where it stands. So has a
    // change of the fog, which goes by where the token is stored, so either
    // may be true of a page then.
    const before = sameSight ? cached.left : Promise.resolve(null);
    const isOver = () => !drags.has(token.id) || socket.connected === false;
    // One of the carrier's at a time, with nothing read before its turn: a drag
    // of one token after another, thirty a second, would else keep a map for each.
    const decided = oneForMember(socket.userId, async () => {
      // Its reads are given that long. What the members see is worked out besides, in as long as it takes.
      const place = placeIn(longDecisions, campaignId);
      const { inRoom: inItsRoom, spentMs, leaveOff } = longWork({ beforeLong: place.enter, isOver });
      const work = inItsRoom(campaignId, (workOut) => decideDragAudience(campaignId, mapId, token.id, changes, workOut, isOver)).finally(place.leave);
      try {
        return await within(DRAG_LIMITS.decideMs, 'Deciding who sees a token being dragged', work, spentMs);
      } catch (error) {
        // One whose drag is over is decided for nobody.
        throw isOver() ? new NotDecided(null) : error;
      } finally {
        leaveOff();
      }
    }, isOver);
    const deciding = decided.then(async (audience) => {
      if (isRefused(audience)) throw new NotDecided(audience.refused === NOT_IN_CAMPAIGN ? null : audience.refused);
      const left = await before;
      if (left) audience.lost = left.lost;
      if (left && left.changes === changes) {
        audience.holding = left.holding;
        audience.unsure = left.unsure;
        audience.taken = left.taken;
      } else if (left) {
        for (const id of left.holding) audience.holding.add(id);
        audience.unsure = new Set(audience.holding);
      }
      return audience;
    });
    const left = deciding.then(leftOf, (err: unknown) => {
      if (!(err instanceof NotDecided)) logger.warn('Who sees a token being dragged could not be decided', { err, mapId });
      return before;
    });
    const decision: DragDecision = { seenAs: seenAs(token), at: now, mapId, changes, deciding, left, undecided: true, keptUntil: 0 };
    drags.set(token.id, decision);
    letGoOfOldest(campaignId);
    // One that failed, or took too long, is not kept: the next frame decides again.
    deciding.then(({ bytes }) => {
      decision.undecided = false;
      const letGo = () => { decision.deciding = null; };
      const forget = dragSights.keep(bytes, letGo);
      setTimeout(() => {
        letGo();
        forget();
      }, Math.max(0, now + DRAG_DECISION_MS - Date.now())).unref();
    }, () => {
      decision.undecided = false;
      decision.deciding = null;
    });
    return deciding;
  }
  async function decideDragAudience(campaignId: string, mapId: string, tokenId: string, changes: number, workOut: WorkOut, isOver: () => boolean): Promise<DragAudience> {
    const audience = nobodyYet(changes);
    const members = await campaignSockets(io, campaignId);
    const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, include: { campaign: { select: PLANES_SELECT } } });
    if (!map || map.campaignId !== campaignId || isOver()) return audience;
    const tokens = readTokens(map.tokens);
    const token = tokens.find((t) => t.id === tokenId);
    if (!token) return audience;
    audience.token = withoutTheGms(token);
    audience.stands = tokenNews(map, [], [tokenId]);
    // The fog, as it is stored, is kept with what is asked of it.
    if (map.fogEnabled) audience.bytes += map.width * map.height * 8;
    const seesSpirits = planesOn(tokens, map.campaign);
    let corners = 0;
    /** What the lights reach is the same for all of them, so it is counted once. */
    const outlines = new Set<Outline>();
    const recipientFor = oncePerMemberInSteps(function* (role, userId) {
      if (role !== 'GM' && corners >= DRAG_LIMITS.corners) return null;
      const recipient = frameRecipient({ role, userId }, map, tokens, tokenId, seesSpirits);
      if (!recipient) return null;
      yield* recipient.sees.ahead();
      corners += recipient.sees.corners();
      for (const outline of recipient.sees.outlines()) outlines.add(outline);
      return recipient;
    });
    const others = members.filter((s) => s.id !== socket.id);
    await workOutAhead({ workOut }, others, campaignId, mapId, map.campaign.currentMapId, recipientFor.ahead);
    for (const s of stillInCampaign(others, campaignId)) {
      const recipient = recipientFor(s);
      if (!recipient) continue;
      audience.recipients.set(s.id, recipient);
      if (recipient.sees(token)) audience.holding.add(s.id);
    }
    for (const outline of outlines) audience.bytes += cornersOf(outline) * CORNER_BYTES;
    return audience;
  }

  /**
   * How one member is sent a token while it is dragged, or null when they
   * may not have it wherever it goes: every GM, and a player for whom the
   * role filter keeps it (visible, on their plane), with the line of sight
   * their tokens have on a lit map, and the fog of one with fog. A
   * map the GM is preparing is theirs until they switch to it.
   */
  // Asks the connection itself: a frame is for a member as they are when it is sent.
  function frameRecipient(
    { role, userId }: Pick<AuthenticatedFields, 'role' | 'userId'>,
    map: Omit<MapSeen, 'tokens'>,
    tokens: Token[],
    tokenId: string,
    seesSpirits: ReturnType<typeof planesOn>
  ): FrameRecipient | null {
    if (!canReadMap(role, map.id, map.campaign.currentMapId)) return null;
    if (role === 'GM') return { role, sees: EVERY_TOKEN, shown: (t) => t };
    if (!userId) return null;
    const forRole = filterTokensByRole(tokens, role ?? 'PLAYER', seesSpirits(userId), userId);
    if (!forRole.some((t) => t.id === tokenId)) return null;
    const viewer = viewerIdFor(role, userId);
    return { role, sees: tokenSight(map, forRole, viewer), shown: (t) => tokenForRecipient(t, viewer) };
  }

  /**
   * Whether each of these members is sent a token of the map where it stands,
   * worked out ahead, and the token as they are sent it; null for one who may
   * not have it anywhere (frameRecipient). What a member sees of the map is
   * asked and let go before the next one's is worked out.
   */
  async function whoSeesWhereItStands(
    turn: Pick<MapTurn, 'workOut'>, members: Awaited<ReturnType<typeof campaignSockets>>, campaignId: string, map: Omit<MapSeen, 'tokens'>, tokens: Token[], token: Token
  ): Promise<(connection: unknown) => { isSeen: boolean; shown: Token } | null> {
    const seesSpirits = planesOn(tokens, map.campaign);
    const seenBy = oncePerMemberInSteps(function* (role, userId) {
      const recipient = frameRecipient({ role, userId }, map, tokens, token.id, seesSpirits);
      if (!recipient) return null;
      yield* recipient.sees.ahead();
      return { isSeen: recipient.sees(token), shown: recipient.shown(token) };
    });
    await workOutAhead(turn, members, campaignId, map.id, map.campaign.currentMapId, seenBy.ahead);
    return seenBy;
  }

  /**
   * Who a recipient is told moved the token. An obscured token's controller
   * is part of what obscuring hides (the roster maps the id to a name), so
   * while a token is obscured only the GM and the mover's own screens learn
   * who moved it; anyone else is told null.
   */
  function moverShownTo(token: Pick<Token, 'obscured'>, recipient: AuthenticatedSocket): string | null {
    const mover = socket.userId ?? null;
    if (token.obscured !== true) return mover;
    return recipient.role === 'GM' || recipient.userId === socket.userId ? mover : null;
  }

  /**
   * A drop that is saved, to everyone the map fetch would send the token to,
   * and as it would send it (tokensAndLightsSentTo): every GM, and a player for whom
   * the role filter keeps it (visible, on their plane) where it now stands in
   * their sight on a lit map and out of the fog of one with fog, with the
   * token itself in case they did not have it. The map is read here: nothing
   * else changes it in this turn, so the token stands where it was put. Who is
   * on which map and plane is read with it, and all of it again where that
   * changes before it is told (tellAsRead): a map switch or a new role takes no
   * turn. A map the GM is preparing reaches only GMs, as its
   * fetch does. Each recipient is told of the mover what they may know. It
   * takes the campaign the drop was made in, since the connection may have
   * left it, or joined another.
   *
   * A player who is not sent it where it stands is told it has gone if they
   * had it, from where it stood (`from`) or from the drag, and nothing at all
   * if not: a word of a token they do not see would count it for them, and
   * time it. Nor is one told whose page a frame took it from: they were told
   * then, and a second word would time the drop. That holds while what players
   * are sent of the map is as the frame found it (`changes` is the map's count
   * as the drop was stored) and their page has been given nothing since. On a
   * lit map a player's own token takes their sight with it, so they are given
   * every other token it now sees, and told of each they had that it does not;
   * and ahead of those, of the lights it now sees and those it does not.
   */
  async function tellOfDrop(turn: MapTurn, campaignId: string, mapId: string, { tokenId, from }: Dropped, sawTheDrag: DragLeft | null, changes: number, orElse: MapNews): Promise<void> {
    const taken = sawTheDrag?.changes === changes ? sawTheDrag.taken : undefined;
    await tellAsRead(pagesOf(io, campaignId, mapId, orElse), async (members) => {
      const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: TOKEN_SIGHT_SELECT });
      const tokens = readTokens(map?.tokens);
      const written = tokens.find((token) => token.id === tokenId);
      if (!map || !written) return null;
      const { campaign } = map;
      const stored = { ...map, tokens };
      const seesSpirits = planesOn(tokens, campaign);
      const before = { ...map, tokens: tokensAsTold(mapId, tokens.map((token) => (token === written ? { ...token, position: from } : token))) };
      // What each player had, and has: never with a token opening the map would
      // not have given them, and never with the GM's notes.
      const sentOf = oncePerMemberInSteps(function* (role = 'PLAYER', userId) {
        const byId = (tokens: Token[]) => new Map(tokens.map((t) => [t.id, t]));
        const { tokens, lights } = yield* tokensAndLightsSentTo(stored, role, seesSpirits(userId), userId);
        const hasLights = yield* lights();
        const { tokens: held } = yield* tokensAndLightsSentTo(before, role, seesSpirits(userId), userId);
        return {
          viewer: viewerIdFor(role, userId), had: byId(held), has: byId(tokens), hasLights,
          mayHave: filterTokensByRole([written], role, seesSpirits(userId), userId).length > 0,
        };
      });
      const hadLights = lightsOf(before, seesSpirits);
      await workOutAhead(turn, members, campaignId, mapId, campaign.currentMapId, function* (page) {
        yield* sentOf.ahead(page);
        if (stored.lightingEnabled && !lightsHeldBy(page, mapId)) yield* hadLights.ahead(page);
      });
      return { members, currentMapId: campaign.currentMapId, stored, written, sentOf, hadLights };
    }, (read) => turn.send(() => {
      const told = new Set<string>();
      if (!read) return told;
      const { members, currentMapId, stored, written, sentOf, hadLights } = read;
      const { x, y } = written.position;
      // The sender included, as confirmation that the write went through.
      for (const s of stillInCampaign(members, campaignId)) {
        const member = asPage(s);
        const { userId } = member;
        if (userId === undefined || !canReadMap(member.role, mapId, currentMapId)) continue;
        const moved = { tokenId, mapId, x, y, movedBy: moverShownTo(written, member) };
        if (member.role === 'GM') {
          s.emit('token.moved', moved);
          told.add(userId);
          continue;
        }
        const { viewer, had, has, mayHave, hasLights } = sentOf(s);
        const hasOtherLights = stored.lightingEnabled && tellLights(member, mapId, hasLights, { had: () => hadLights(s) });
        // A change of the walls or lights this page has not been sent yet: what
        // it let them see they never had, and the map it is sent with takes
        // from them what they no longer see.
        const leftToMap = stored.lightingEnabled && sightIsToTell(mapId, s.id);
        const theirs = viewer !== undefined && written.controlledBy === viewer;
        const seen = has.get(tokenId);
        // One a frame took it from is told nothing now, and was told of its
        // going since a request of theirs may have been read.
        if (hasOtherLights || seen || had.has(tokenId) || sawTheDrag?.holding.has(s.id)) told.add(userId);
        if (seen) {
          s.emit('token.moved', moved);
          if (stored.lightingEnabled || (stored.fogEnabled && !theirs)) give(member, seen, mapId);
        } else if (taken?.get(s.id) !== tokensGivenTo(userId) && ((had.has(tokenId) && !leftToMap) || (mayHave && sawTheDrag?.holding.has(s.id)))) {
          s.emit('token:disappeared', { tokenId, mapId });
        }
        if (!theirs || !stored.lightingEnabled) continue;
        for (const [id, token] of has) {
          if (id !== tokenId && token.controlledBy !== viewer) give(member, token, mapId);
        }
        if (leftToMap) continue;
        for (const id of had.keys()) {
          if (id !== tokenId && !has.has(id)) s.emit('token:disappeared', { tokenId: id, mapId });
        }
      }
      return told;
    }));
  }

  /** Send a member a token of the map, in place of the one their page may have. */
  function give(member: AuthenticatedSocket, token: Token, mapId: string): void {
    member.emit('token:appeared', { token, mapId });
    if (member.userId) noteTokensGiven(member.userId);
  }

  /**
   * What was decided for a member of the drag, while their connection still
   * has the role it was decided for. Someone who was a GM then and is a
   * player now is sent nothing by it, or a hidden token's frames would go on
   * reaching them until it is made again; the next frame makes it again.
   */
  function decidedFor(member: AuthenticatedSocket, audience: DragAudience, tokenId: string): FrameRecipient | null {
    const recipient = audience.recipients.get(member.id);
    if (!recipient) return null;
    if (recipient.role === member.role) return recipient;
    const decided = drags.get(tokenId);
    if (decided) decided.at = 0;
    return null;
  }

  /**
   * Whether a member's page has the token, as far as the drag's frames and
   * the fog tell: the GM's are told nothing of tokens as the fog changes.
   */
  function surelyHas(member: AuthenticatedSocket, audience: Pick<DragAudience, 'holding' | 'unsure' | 'changes'>, mapId: string): boolean {
    if (!audience.holding.has(member.id)) return false;
    return member.role === 'GM' || (!audience.unsure.has(member.id) && audience.changes === sightChangesOf(mapId));
  }

  /**
   * Who is decided for a drag, and the campaign's connections, for what is
   * sent before anything else is awaited: decided again if the fog or the
   * token changed while they were read. `token` is as the caller read it when
   * the map's count of changes was `readAt`; where one has come since, it is
   * answered as the decision read it, or a name the GM has just covered would
   * go out with it. Where the map keeps changing first, `settled` is false:
   * what was decided is then good for the GM alone, who is sent every token
   * wherever it is.
   */
  async function dragTold(
    campaignId: string, mapId: string, token: Token, readAt: number
  ): Promise<{ audience: DragAudience; token: Token; members: Awaited<ReturnType<typeof campaignSockets>>; settled: boolean }> {
    for (let tries = 1; ; tries += 1) {
      const audience = await dragAudienceFor(campaignId, mapId, token);
      // Decided once for the whole drag, so each event goes only to those of
      // them still in this campaign: a socket that authenticated into another
      // since is not sent its old table's token positions. Reading the room
      // is in memory, with no database work per frame.
      const members = await campaignSockets(io, campaignId);
      const settled = audience.changes === sightChangesOf(mapId);
      if (settled || tries === DRAG_DECIDED_AT_MOST) {
        const decided = drags.get(token.id);
        if (!settled && decided && Date.now() >= decided.keptUntil) decided.keptUntil = Date.now() + DRAG_UNSETTLED_MS;
        return { audience, members, token: audience.changes === readAt ? token : audience.token ?? token, settled };
      }
    }
  }

  /**
   * The start of a drag, to the members decided for it who have the token
   * where it stands.
   */
  async function emitDragStart(campaignId: string, asRead: Token, readAt: number, mapId: string): Promise<void> {
    const { audience, token, members, settled } = await dragTold(campaignId, mapId, asRead, readAt);
    for (const s of members) {
      const member = asPage(s);
      if (!settled && member.role !== 'GM') continue;
      if (decidedFor(member, audience, token.id) && audience.holding.has(s.id)) {
        s.emit('token.move.start', { tokenId: token.id, mapId, movedBy: moverShownTo(token, member) });
      }
    }
  }

  /**
   * One drag frame. Each member decided for the drag is tested at the
   * frame's position: one who sees it there is sent the frame, and first the
   * token itself if they do not have it; one who had it and no longer sees
   * it is told it has gone, and sent nothing more until it comes back.
   * `asRead` is the token as this frame read it, at the map's count of
   * changes `readAt` (dragTold), and `currentMapId` the campaign's: the audience is
   * kept for up to DRAG_DECISION_MS, and a map the table has left since is
   * the GM's again from the next frame on. The frame is `drag`'s, its
   * `turn`th: it goes out only while that drag goes on (`carrying`), and not
   * once a later one has. Where what players see keeps changing before it is
   * decided (dragTold), it goes to the GM's pages, and the others catch up at a
   * later frame or the drop. Each frame does its own reads, so one read slowly
   * was sent after the next, and a hold let go, whose last frame has the
   * token at home, was left drawn wherever that slow one had it.
   */
  async function emitDragFrame(campaignId: string, asRead: Token, readAt: number, mapId: string, currentMapId: string | null, x: number, y: number, drag: Drag, turn: number): Promise<void> {
    const goesOn = () => carrying.get(asRead.id) === drag && turn > drag.sent;
    if (!goesOn()) return;
    const { audience, token, members, settled } = await dragTold(campaignId, mapId, asRead, readAt);
    // The last wait is over: what follows is sent before anything else runs.
    if (!goesOn()) return;
    const there: Token = { ...token, position: { x, y } };
    drag.sent = turn;
    for (const s of members) {
      const member = asPage(s);
      if (!settled && member.role !== 'GM') continue;
      const recipient = decidedFor(member, audience, token.id);
      if (!recipient) continue;
      // Their page is on the new map, and holds nothing of this one to put back.
      if (!canReadMap(member.role, mapId, currentMapId)) {
        audience.holding.delete(s.id);
        continue;
      }
      const has = surelyHas(member, audience, mapId);
      audience.unsure.delete(s.id);
      if (recipient.sees(there)) {
        // The GM's pages have every token, with what only they are sent of it.
        if (!has && member.role !== 'GM') {
          const shown = recipient.shown(there);
          noteCarriedPicture(member, shown.imageUrl);
          give(member, shown, mapId);
          audience.holding.add(s.id);
        }
        s.emit('token.moved', { tokenId: token.id, mapId, x, y, dragging: true, movedBy: moverShownTo(token, member) });
      } else if (audience.holding.delete(s.id)) {
        s.emit('token:disappeared', { tokenId: token.id, mapId });
        audience.lost.add(s.id);
        if (member.userId) audience.taken.set(s.id, tokensGivenTo(member.userId));
      }
    }
  }

  /**
   * A drag that ended with no word of where the token went: it goes back
   * where it stands on the screens the drag's frames reached, the carrier's
   * among them while it is in `campaignId`.
   *
   * A drag let go without a drop stays recorded until then, and the GM may
   * since have hidden the token and moved it somewhere secret, so who is
   * told is decided again from the map as it is, as for a refused drop: a
   * screen the map would not give the token to now is told it has gone.
   */
  async function putBackAfterDrag(campaignId: string, tokenId: string, drag: DragDecision): Promise<void> {
    const audience = await drag.left ?? leftOf(nobodyYet(drag.changes));
    const { mapId } = drag;
    // Read and sent in the map's turn, so an edit that moves the token is not told in between.
    await tellInMapTurn(mapId, tellingOr(io, campaignId, mapId, { map: { ...audience.stands, pages: audience.holding }, tokens: [tokenId] }, async (turn) => {
      const members = await campaignSockets(io, campaignId);
      const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: TOKEN_SIGHT_SELECT });
      const tokens = readTokens(map?.tokens);
      const token = tokens.find((t) => t.id === tokenId);
      if (!map || !token) return;
      const seenBy = await whoSeesWhereItStands(turn, members.filter((s) => s.id === socket.id || wasReached(audience, s.id)), campaignId, map, tokens, token);
      const back = { tokenId, mapId, x: token.position.x, y: token.position.y, movedBy: null };
      turn.send(() => {
        const told = new Set<string>();
        // Everyone decided for the drag, not only those still holding it: a
        // frame may have carried it out of someone's sight, and they are
        // given it back if it stands in their view.
        for (const s of stillInCampaign(members, campaignId)) {
          // The carrier's own screen drew the drag itself.
          const carrier = s.id === socket.id;
          if (!carrier && !wasReached(audience, s.id)) continue;
          const member = asPage(s);
          // A map the table has left since is the GM's again: nothing of it,
          // the token going included, goes to anyone else.
          if (!canReadMap(member.role, mapId, map.campaign.currentMapId)) continue;
          const seen = seenBy(s);
          if (seen?.isSeen) {
            if (!carrier && !surelyHas(member, audience, mapId)) give(member, seen.shown, mapId);
            s.emit('token.moved', back);
          } else if (carrier || audience.holding.has(s.id)) {
            s.emit('token:disappeared', { tokenId, mapId });
          } else continue;
          if (member.userId) told.add(member.userId);
        }
        return told;
      });
    }), { sender: socket.userId });
  }

  /**
   * The carrier is gone from `campaignId`: every token it was carrying there
   * goes back (putBackAfterDrag). Putting it down or letting it go is the
   * carrier's to send, so a tab that closed, a connection that dropped
   * mid-hold, a carrier taken out of the campaign (whose connection stays
   * open, refused everything there) and one whose connection joined another
   * campaign each left the token drawn at the last frame on everyone else's
   * screen.
   */
  function releaseHeldTokens(campaignId: string): void {
    const held = [...drags.entries()];
    drags.clear();
    carrying.clear();
    for (const [tokenId, drag] of held) releaseHeld(campaignId, tokenId, drag);
  }
  function releaseHeld(campaignId: string, tokenId: string, drag: DragDecision): void {
    inBackground('a token let go when its carrier left', () =>
      bestEffort('token drag release', () => putBackAfterDrag(campaignId, tokenId, drag)));
  }

  /**
   * How a drop that is refused is told: the token goes back where it stands.
   * The mover's screen has already drawn it where it was dropped, and if the
   * drag began here with frames this socket was allowed to send (`sawTheDrag`),
   * the frames reached everyone the drag went to. Tell them where the token is;
   * the correction names no mover, since nobody moved it. The mover is told even
   * with no drag recorded: its pick-up was refused too, or never sent. Only a
   * screen that opening the map now would give the token to: the drag may be
   * long over (a cancelled hold sends no token.move.end), and the GM may since
   * have hidden the token and moved it somewhere secret. On a lit map a frame
   * may have taken the token from a screen, or given it one that cannot see
   * where it stands, and so may one under the fog; each is put back in step. The
   * map is read in its turn, and told in it.
   */
  function puttingBack(campaignId: string, mapId: string, tokenId: string, sawTheDrag: DragLeft | null): MapTelling {
    return tellingOr(io, campaignId, mapId, { map: { gm: true, tokens: [{ id: tokenId, was: null }], pages: sawTheDrag?.holding }, tokens: [tokenId] }, async (turn) => {
      const members = await campaignSockets(io, campaignId);
      const now = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: TOKEN_SIGHT_SELECT });
      const tokens = readTokens(now?.tokens);
      const held = tokens.find((t) => t.id === tokenId);
      if (!now || !held) return;
      const seenBy = await whoSeesWhereItStands(turn, members.filter((s) => s.id === socket.id || (sawTheDrag && wasReached(sawTheDrag, s.id))), campaignId, now, tokens, held);
      const back = { tokenId, mapId, x: held.position.x, y: held.position.y, movedBy: null };
      turn.send(() => {
        const told = new Set<string>();
        for (const s of stillInCampaign(members, campaignId)) {
          const mover = s.id === socket.id;
          if (!mover && !(sawTheDrag && wasReached(sawTheDrag, s.id))) continue;
          const member = asPage(s);
          const seen = seenBy(s);
          if (seen?.isSeen) {
            if (!mover && sawTheDrag && !surelyHas(member, sawTheDrag, mapId)) give(member, seen.shown, mapId);
            s.emit('token.moved', back);
          } else if (!mover && seen && sawTheDrag?.holding.has(s.id)) {
            s.emit('token:disappeared', { tokenId, mapId });
          } else continue;
          if (member.userId) told.add(member.userId);
        }
        return told;
      });
    });
  }

  /**
   * A drop past its ceiling, or past the 20 of its sender's events that may
   * wait, or that names no map, is not judged and nothing is written, but its
   * drag is over: the token goes back, after the pick-up that began the drag has
   * been judged and before the next one is, so its caller has the token's turn.
   * With no drag recorded, as where its pick-up was refused as well, the mover's
   * own screen alone is told where the token stands (`mapId`, the map the drop or
   * its pick-up names).
   */
  async function putBackUnjudged(campaignId: string, tokenId: string, mapId: string | undefined): Promise<void> {
    const drag = drags.get(tokenId);
    drags.delete(tokenId);
    await bestEffort('token put back after a drop past its limits', async () => {
      if (drag) return putBackAfterDrag(campaignId, tokenId, drag);
      // Another campaign's map is not waited for.
      const role = roleIn(socket, campaignId);
      if (mapId === undefined || !(await mayActOnMap(mapId, { campaignId, role }))) return;
      await tellInMapTurn(mapId, puttingBack(campaignId, mapId, tokenId, null), { sender: socket.userId, isGm: role === 'GM' });
    });
  }
  /** Whether a drop that no pick-up came before may be put back, of a member who sends more of them than are judged (PUT_BACKS). */
  const mayPutBack = () => putBackLimiter.check(limiterKey(socket), PUT_BACKS.limit, PUT_BACKS.windowMs);
  // For the helpers that take the socket out of its campaign, each of which
  // calls it (clearCampaignFromLiveSockets, clearDeletedCampaignFromLiveSockets,
  // and `authenticate` into another one).
  socket.releaseHeldTokens = releaseHeldTokens;

  socket.on('disconnect', () => {
    if (socket.campaignId) releaseHeldTokens(socket.campaignId);
    else drags.clear();
  });

  /**
   * What a pick-up or a drop names: the map, with the campaign's status for
   * the pause rule and its current map, since one the GM is preparing is not a
   * player's to touch until it is shown (canReadMap, the rule its fetch
   * applies); the role its sender has by now; and the token, where they may
   * know of it: one a player is not sent and does not control is no token to
   * them. `readAt` is the map's count of changes as it was read. The map itself
   * is not among it: a drop waits its turn on the map, and each that did would keep one.
   * Nor are the GM's notes and stat block of the token.
   */
  function tokenOfMove(sender: MapMember, mapId: string, tokenId: string, isGone?: () => boolean) {
    const { campaignId, userId } = sender;
    return oneForMember(userId, () => inRoom(campaignId, async (workOut) => {
      const readAt = sightChangesOf(mapId);
      const map = await prisma.map.findUnique({
        where: { id: mapId, campaignId },
        include: { campaign: { select: { status: true, currentMapId: true } } },
      });
      const role = await roleSince(socket, sender);
      if (role === undefined) return { refused: NOT_IN_CAMPAIGN };
      if (!map || map.campaignId !== campaignId || !canReadMap(role, mapId, map.campaign.currentMapId)) return { refused: 'Map not found' };
      const token = await tokenNamed(map, role, userId, tokenId, workOut);
      return { role, readAt, token: token && withoutTheGms(token), isThere: token !== undefined || readTokens(map.tokens).some((t) => t.id === tokenId), status: map.campaign.status };
    }), isGone);
  }

  /**
   * What a drag's frame is judged by of its map, in one read, as it is asked up
   * to sixty times a second. The frame may wait for who sees the token to be
   * decided, so it is given the one token and no more of the map.
   */
  async function mapOfFrame(campaignId: string, mapId: string, tokenId: string): Promise<{ width: number; height: number; status: string; currentMapId: string | null; token: Token | undefined } | null> {
    const map = await prisma.map.findUnique({
      where: { id: mapId, campaignId },
      select: { width: true, height: true, campaignId: true, tokens: true, campaign: { select: { status: true, currentMapId: true } } },
    });
    if (!map || map.campaignId !== campaignId) return null;
    const token = readTokens(map.tokens).find((t) => t.id === tokenId);
    return { width: map.width, height: map.height, ...map.campaign, token: token && withoutTheGms(token) };
  }

  /**
   * TOKEN.MOVE.START - User begins dragging a token
   * Validates permission and broadcasts to campaign
   */
  socket.on('token.move.start', async (data: { tokenId: unknown; mapId: unknown }) => {
    let done: (() => void) | undefined;
    let forgetUnlessFound: (() => void) | undefined;
    try {
      if (!socket.campaignId) {
        socket.emit('error', { message: 'Not authenticated to a campaign' });
        return;
      }

      // Flood ceiling, before any work: a start reads the whole map before
      // any of its refusals, and on a lit map decides line of sight for the
      // drag. A drag sends one, so it has a budget of its own, apart from
      // the frames.
      if (!withinCeiling(socket, 'token.move.start')) return;
      const { campaignId, userId, role: sentAs } = socket;
      const sender = sentOn(socket, { campaignId, role: sentAs });

      const { tokenId, mapId } = data;

      if (typeof tokenId !== 'string' || !tokenId || typeof mapId !== 'string' || !mapId) {
        socket.emit('error', { message: 'tokenId and mapId required' });
        return;
      }

      // Its frames count from here. A pick-up refused below for any other
      // reason than naming no token leaves them to their own checks, which
      // are the same: a session resumed mid-drag lets the rest through.
      const drag: Drag = { mapId, taken: 0, sent: 0, newest: null, named: false };
      carrying.delete(tokenId);
      carrying.set(tokenId, drag);
      letGoOfOldest(campaignId);
      const forget = () => {
        if (carrying.get(tokenId) === drag) carrying.delete(tokenId);
      };
      forgetUnlessFound = forget;

      // After this token's last drop has been judged, which reads the drag, and
      // put back where it was refused, which waits for the map.
      done = await turnThatIsWaitedFor(userId, moveTurns, tokenId, Date.now() + MAP_TURN_LIMITS.waitMs, { room: mapChangesWaiting });

      // A new drag: whoever this token's frames went to last time is decided
      // afresh, in case the last drag never reached token.move.end. Cleared
      // before the first read, so frames sent right behind this event share
      // the one decision instead of making one this then throws away.
      drags.delete(tokenId);

      const named = await tokenOfMove(sender, mapId, tokenId, () => socket.connected === false);
      if ('refused' in named) {
        socket.emit('error', { message: named.refused });
        return;
      }
      const { role, token, readAt, status } = named;
      if (!token) {
        socket.emit('error', { message: 'Token not found' });
        return;
      }
      forgetUnlessFound = undefined;
      drag.named = true;

      // The same rule the REST update route applies, so the channels cannot
      // drift: the GM, or a player (never a spectator) who controls it.
      if (!canControlToken(role, token.controlledBy, userId)) {
        socket.emit('error', { message: moveRefusal(role) });
        return;
      }

      // The same plane rule the REST update route applies.
      if (!(await canActOnTokenPlane(role, token, campaignId, userId!))) {
        socket.emit('error', { message: OTHER_PLANE_REFUSAL });
        return;
      }

      // And the same session rule: a player's drag waits for the session.
      if (!canMoveTokensNow(role, status)) {
        socket.emit('error', { message: PAUSED_MOVE_REFUSAL });
        return;
      }

      // The table it has left meanwhile has the token put back (releaseHeldTokens).
      if (roleIn(socket, campaignId) === undefined) return;
      try {
        await emitDragStart(campaignId, token, readAt, mapId);
      } catch (error) {
        if (!(error instanceof NotDecided)) throw error;
        if (error.refused === null) return;
        // Nobody has been sent anything of it, or is sent its frames.
        forgetUnlessFound = forget;
        drags.delete(tokenId);
        socket.emit('error', { message: error.refused });
        return;
      }

      logger.debug('token.move.start', { tokenId, userId, mapId });
    } catch (error) {
      if (toldNotMade(socket, null, 'token.move.start', error)) return;
      logger.error('token.move.start failed', { err: error });
      socket.emit('error', { message: failedTo('start token movement') });
    } finally {
      forgetUnlessFound?.();
      done?.();
    }
  });

  /**
   * TOKEN.MOVE - Position updates during drag (throttled to 60/s)
   * Validates coordinates and broadcasts to campaign
   */
  const handleTokenMove = throttle(async (socket: AuthenticatedSocket, campaignId: string, data: { tokenId: string; mapId: string; x: number; y: number }, drag: Drag) => {
    try {
      // Flood ceiling: drop excess frames silently — the 16ms throttle
      // already paces legitimate drags well under this limit. Frames have
      // this budget to themselves; the start and the drop have their own.
      if (!tokenMoveLimiter.check(limiterKey(socket), 150, 1000)) {
        return;
      }
      let turn = ++drag.taken;
      const { tokenId, mapId } = data;
      let { x, y } = data;

      // Of those that come while who sees the token is being worked out one
      // waits, with nothing read, and the last of them goes on in its place:
      // they come sixty a second, and it may be long. One that fails is told
      // to nobody, and the next frame decides again.
      const decision = drags.get(tokenId);
      if (decision?.undecided) {
        const isFirst = drag.newest === null;
        drag.newest = { x, y, turn };
        if (!isFirst) return;
        try {
          await decision.deciding;
          ({ x, y, turn } = drag.newest);
        } finally {
          drag.newest = null;
        }
      }

      const readAt = sightChangesOf(mapId);
      const map = await mapOfFrame(campaignId, mapId, tokenId);

      const role = roleIn(socket, campaignId);
      if (!map || role === undefined || !canReadMap(role, mapId, map.currentMapId)) {
        return; // Silently ignore invalid map during rapid updates
      }

      // Validate coordinates are within map bounds
      if (x < 0 || x >= map.width || y < 0 || y >= map.height) {
        if (drag.named) socket.emit('error', { message: 'Token position out of bounds' });
        return;
      }

      const { token: movingToken } = map;

      // Who may move this token, the same checks token.move.start makes. A
      // pick-up it refused still opens the drag, and control can be taken
      // away during one, so this cannot lean on that one. Refusals are
      // silent because this fires up to 60 times a second and an error per
      // frame would be its own problem; token.move.end answers properly.
      if (!movingToken) {
        // Deleted, or sent to another map, while it was carried: its drag is
        // over, and one put back needs a pick-up of its own.
        if (carrying.get(tokenId) === drag) carrying.delete(tokenId);
        forgetAudience(tokenId, mapId);
        return;
      }

      if (!canControlToken(role, movingToken.controlledBy, socket.userId)) {
        // The sender may not be sent this token at all, or not any more: the
        // drag ends as one of no token does, or the answer to a later frame,
        // and what each takes from their allowance, would tell the two apart.
        if (carrying.get(tokenId) === drag) carrying.delete(tokenId);
        return;
      }

      // The plane rule, as on the start and the drop. It reads the database
      // only for a spirit-layer token moved by someone other than the GM.
      // Its sender's role or campaign may change meanwhile: the next frame is
      // judged by it.
      if (!(await canActOnTokenPlane(role, movingToken, campaignId, socket.userId!)) || roleIn(socket, campaignId) !== role) {
        return;
      }

      // A player's frames are dropped through a pause too, or the token
      // would still wander on everyone else's screen.
      if (!canMoveTokensNow(role, map.status)) {
        return;
      }

      // To those decided for the drag who can see this position (on a lit
      // map; everyone decided for it otherwise). Marked as a frame: a page
      // draws the token where it is being carried but leaves where it
      // stands, which decides sight and explored memory, until the drop, so
      // carrying a player's token about reveals nothing on the way.
      await emitDragFrame(campaignId, movingToken, readAt, mapId, map.currentMapId, x, y, drag, turn);
    } catch (error) {
      // The next frame has it decided again.
      if (error instanceof NotDecided) return;
      logger.error('token.move failed', { err: error });
    }
  }, 16); // 16ms = ~60fps (1000ms / 60fps = 16.67ms)

  socket.on('token.move', (data: { tokenId: unknown; mapId: unknown; x: unknown; y: unknown } | null | undefined) => {
    // Outside a drag, or naming no token or another map than it was picked up
    // on: dropped before it costs a read. So is one with a side that is not a
    // finite number, which is no position on any map. All in silence, as they
    // may come sixty a second, and what else one carries is not kept.
    const { tokenId, mapId, x, y } = data ?? {};
    const drag = typeof tokenId === 'string' ? carrying.get(tokenId) : undefined;
    // A connection that leaves its campaign carries nothing any more, so one in a drag is in one.
    if (typeof tokenId !== 'string' || !drag || drag.mapId !== mapId || !socket.campaignId) return;
    if (typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) return;
    handleTokenMove(socket, socket.campaignId, { tokenId, mapId: drag.mapId, x, y }, drag);
  });

  /**
   * TOKEN.MOVE.END - User finishes dragging (final position)
   * Updates database and broadcasts to campaign
   */
  socket.on('token.move.end', async (data: { tokenId: unknown; mapId: unknown; x: unknown; y: unknown }) => {
    let done: (() => void) | undefined;
    /** What puts the token back where it stands, once its turn has come, should the drop fail on its way. */
    let putBack: (() => Promise<void>) | undefined;
    try {
      if (!socket.campaignId) {
        socket.emit('error', { message: 'Not authenticated to a campaign' });
        return;
      }

      // The drag ends here for its frames, whatever becomes of the drop: one
      // refused below has still put the token down.
      const { tokenId, mapId } = data ?? {};
      const drop = { x: numberIn(data?.x), y: numberIn(data?.y) };
      const carried = typeof tokenId === 'string' ? carrying.get(tokenId) : undefined;
      if (typeof tokenId === 'string') carrying.delete(tokenId);
      /** The map it is put back on where it is not judged: the one it names, or the one it was picked up on. */
      const putBackOn = typeof mapId === 'string' && mapId ? mapId : carried?.mapId;
      const { campaignId, userId, role: sentAs } = socket;
      const sender = sentOn(socket, { campaignId, role: sentAs });

      // Flood ceiling, before any work: each drop is a write under the
      // map's lock and, on a lit map, line of sight for every player. A drag
      // ends with one, so the drops have a budget of their own; the frames
      // keep theirs.
      const isWithinCeiling = withinCeiling(socket, 'token.move.end');

      // Where it was dropped is judged under the map's lock, below, since the
      // map decides what it takes, and a refused drop is put back.
      if (isWithinCeiling && (typeof tokenId !== 'string' || !tokenId || typeof mapId !== 'string' || !mapId)) {
        socket.emit('error', { message: 'Invalid token move data' });
      }
      if (typeof tokenId !== 'string' || !tokenId) return;
      if (!isWithinCeiling || typeof mapId !== 'string' || !mapId) {
        if (!carried && !mayPutBack()) return;
        // As one of this member's, or it would go before a pick-up of theirs that waits behind more of theirs.
        done = await moveTurns.askFor(tokenId, userId).turn;
        await putBackUnjudged(campaignId, tokenId, putBackOn);
        return;
      }

      // After this token's pick-up, so the drag it began is recorded. It waits
      // for its last drop too, with one limit for that and the map.
      const until = Date.now() + MAP_TURN_LIMITS.waitMs;
      putBack = async () => {
        const inTurn = await moveTurns.askFor(tokenId, userId).turn;
        try {
          await putBackUnjudged(campaignId, tokenId, mapId);
        } finally {
          inTurn();
        }
      };
      done = await turnThatIsWaitedFor(userId, moveTurns, tokenId, until, { room: mapChangesWaiting });
      putBack = () => putBackUnjudged(campaignId, tokenId, mapId);

      const named = await tokenOfMove(sender, mapId, tokenId);
      if ('refused' in named) {
        socket.emit('error', { message: named.refused });
        await putBackUnjudged(campaignId, tokenId, mapId);
        return;
      }
      const { role, token, isThere, status } = named;
      if (!isThere) {
        forgetAudience(tokenId, mapId);
        socket.emit('error', { message: 'Token not found' });
        return;
      }

      // The drag is over; the next one is decided afresh. Who its frames
      // went to is kept for the drop, below.
      const decided = drags.get(tokenId);
      const sawTheDrag = decided ? await decided.left : null;
      drags.delete(tokenId);
      /** Whom this is told to where it can only be told later, by the map: with whoever is sent the token, those whose pages the drag left it on. */
      const pages = sawTheDrag?.holding;

      /** A drop refused before the map's lock is asked for: put back by the map as it is now. */
      const putBackAsItStands = () => tellInMapTurn(mapId, puttingBack(campaignId, mapId, tokenId, sawTheDrag), { sender: userId, isGm: role === 'GM' });
      putBack = putBackAsItStands;

      // One a player is not sent and does not control is no token to them. A
      // drag they began while they did is put back on the others' screens.
      if (!token) {
        socket.emit('error', { message: 'Token not found' });
        if (sawTheDrag) await putBackAsItStands();
        return;
      }

      // See token.move.start: one rule, shared with the REST update route.
      // Control can be taken away mid-drag (a demotion, a new controller).
      if (!canControlToken(role, token.controlledBy, userId)) {
        socket.emit('error', { message: moveRefusal(role) });
        await putBackAsItStands();
        return;
      }

      // The same plane rule the REST update route applies.
      if (!(await canActOnTokenPlane(role, token, campaignId, userId!))) {
        socket.emit('error', { message: OTHER_PLANE_REFUSAL });
        await putBackAsItStands();
        return;
      }

      // And the same session rule: a player's move waits for the session.
      // A pause can land after the token was picked up.
      if (!canMoveTokensNow(role, status)) {
        socket.emit('error', { message: PAUSED_MOVE_REFUSAL });
        await putBackAsItStands();
        return;
      }

      // Update token position, in the list as it is under the map's lock: a
      // GM's add or delete landing during the drag used to be written away.
      // The drop is asked of the map there (positionOnMap), by its type and
      // size and the token's size as they are then, the rule the client
      // applies before it sends a drop; everyone, the mover included, is
      // told where it went.
      // Judged by the map read before the lock, a token the GM grew or a map
      // the GM shrank meanwhile was left hanging off the edge. Who is told,
      // and on a lit map what each player sees, is judged by the token and
      // the map as they are there too: a token the GM hid, a map the GM lit
      // or a door the GM closed meanwhile was judged as it had been.
      // Asks nobody last: it asks under the map's lock, and writes only that
      // map's row.
      const dropped = await withMapsLocked([mapId], async (tx) => {
        const fresh = await tx.map.findUniqueOrThrow({
          where: { id: mapId },
          select: { ...TOKEN_SIGHT_SELECT, gridType: true, campaign: { select: { status: true, ...PLANES_SELECT } } },
        });
        const tokens = readTokens(fresh.tokens);
        const index = tokens.findIndex((t) => t.id === tokenId);
        // The rules above, asked again of the mover, the token and the session
        // as they are now: the token may have been given to someone else, or
        // be one they are not sent any more, which is said before anything of it.
        const now = await roleNow(tx, sender);
        const seesSpirits = planesOn(tokens, fresh.campaign)(userId);
        const refused = now === undefined ? NOT_IN_CAMPAIGN
          : !canReadMap(now, mapId, fresh.campaign.currentMapId) ? 'Map not found'
            : index === -1 ? 'Token not found'
              : now === 'GM' ? null
                : !canControlToken(now, tokens[index].controlledBy, userId) ? moveRefusal(now)
                  : tokens[index].layer === 'spirit' && !seesSpirits ? OTHER_PLANE_REFUSAL
                    : !canMoveTokensNow(now, fresh.campaign.status) ? PAUSED_MOVE_REFUSAL : null;
        if (refused) {
          // Whether they are sent one that is not theirs is worked out below, with the lock given back.
          const isTheirs = tokenOfTheirs(fresh, now, userId, tokenId) !== undefined;
          return { refused, stands: index !== -1, unlessUnknown: refused === moveRefusal(now) && !isTheirs ? { role: now } : null };
        }
        const { position, problem } = positionOnMap(fresh, drop, tokens[index].size);
        if (problem) {
          return {
            refused: problem.reason === 'outside' ? 'Token position out of bounds' : 'Invalid token move data',
            stands: true,
            unlessUnknown: null,
          };
        }
        const was = tokens[index];
        const written = { ...was, position };
        await tx.map.update({ where: { id: mapId }, data: { tokens: toJson(replaceToken(fresh.tokens, written)) } });
        const isLit = fresh.lightingEnabled;
        const given = tokenNews(fresh, [], [tokenId]);
        return {
          tokenId, from: was.position, at: position,
          news: tokenNews(fresh, [was], [tokenId]),
          given: placeOf(was.position) ? null : { ...given, gm: false },
          changesSight: isLit && !!written.controlledBy,
          // A combatant comes into players' order as it comes out from under the
          // fog, and leaves it as it goes there. On a lit map whose character one
          // is follows each player's sight, which their own tokens take with them.
          changesOrder: orderCrossedBy(campaignId, fresh, was, written)
            || (isLit && getCombatState(campaignId).combatants.length > 0 && orderFollows(campaignId, fresh, [written])),
        };
      }, {
        sender: userId,
        isGm: role === 'GM',
        until,
        // In the map's turn, or an edit that moved the token since could be
        // told first, and this then put the token back where it was.
        telling: (result) => {
          // A drop the map does not take, such as one past the edge after the
          // GM made it smaller during the drag, is put back as the refusals
          // above are. A token deleted meanwhile has gone from every screen
          // already.
          if ('refused' in result) return result.stands ? puttingBack(campaignId, mapId, tokenId, sawTheDrag) : null;
          const changes = sightChangesOf(mapId);
          // What its player sees goes with it, of a token somebody else is carrying too.
          if (result.changesSight) noteSightChange(mapId);
          const orElse: MapNews = { map: { ...result.news, pages }, tokens: [tokenId] };
          return tellingOr(io, campaignId, mapId, orElse, (turn) => tellOfDrop(turn, campaignId, mapId, result, sawTheDrag, changes, orElse));
        },
      });
      if ('refused' in dropped) {
        const { refused, unlessUnknown: asked } = dropped;
        // One they are not sent any more is no token to them, and they are not told whose it is.
        const known = asked && await oneForMember(userId, () => inRoom(campaignId, async (workOut) => {
          const now = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: { ...TOKEN_SIGHT_SELECT, campaignId: true } });
          return now !== null && await tokenNamed(now, asked.role, userId, tokenId, workOut) !== undefined;
        }), () => socket.connected === false);
        const answer = !asked ? refused : isRefused(known) ? known.refused : known ? refused : 'Token not found';
        socket.emit('error', { message: answer });
        return;
      }
      // A token that had no place was the GM's alone, and what it sees
      // begins here: the players who are sent it are sent the map, which is
      // read after the telling above, so a token hidden meanwhile is not among
      // what they get.
      if (dropped.given) await broadcastMapData(io, campaignId, mapId, dropped.given);
      if (dropped.changesOrder) resendInitiativeSoon(campaignId);

      logger.debug('token.move.end', { tokenId, ...dropped.at, userId });
    } catch (error) {
      if (!toldNotMade(socket, null, 'token.move.end', error)) {
        logger.error('token.move.end failed', { err: error });
        socket.emit('error', { message: failedTo('finalize token movement') });
      }
      // Where it is stored by now: a save that was given up on may have been made.
      if (putBack) await bestEffort('token put back after a drop that failed', putBack);
    } finally {
      done?.();
    }
  });
}
