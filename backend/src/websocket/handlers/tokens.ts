// ============================================
// Token movement handlers
// token.move.start / token.move (throttled) / token.move.end
// ============================================

import { Server } from 'socket.io';
import { throttle } from '../../utils/throttle';
import { AuthenticatedFields, AuthenticatedSocket } from '../auth';
import { prisma } from '../../config/database';
import {
  canActOnTokenPlane, filterTokensByRole, filterTokensByLighting, planesOn, PLANES_SELECT, playerSightOnLitMap,
  tokenForRecipient, viewerIdFor,
} from '../../utils/spirit-layer';
import type { Map as MapRow, Prisma } from '@prisma/client';
import logger from '../../utils/logger';
import { broadcastMapData, tellingOr, Token, tokenMoveLimiter, limiterKey, withinCeiling } from '../shared';
import { readTokens, replaceToken, toJson } from '../../utils/prisma-json';
import { tellInMapTurn, withMapsLocked, positionOnMap, type MapTurn } from '../../utils/mapTokens';
import { placeOf } from '../../utils/tokenCentre';
import { canControlToken, canMoveTokensNow, canReadMap, PAUSED_MOVE_REFUSAL } from '../../services/permissions';
import { bestEffort, campaignSockets, oncePerMember, stillInCampaign } from '../utils';
import { NOT_IN_CAMPAIGN, roleIn, roleNow, roleSince } from '../mapAccess';
import { inBackground } from '../../utils/backgroundWork';
import { createTurnQueue } from '../../utils/turnQueue';

/** The map a drop was stored on, as it was then: what decides which of its readers see the token. */
type DroppedOn = Pick<MapRow, 'width' | 'height' | 'gridSize' | 'lightingEnabled' | 'wallSegments' | 'lights' | 'globalIllumination'>
  & { tokens: Token[] };

/** A map as it is read to decide who is sent one of its tokens. */
type MapAndCampaign = Prisma.MapGetPayload<{ include: { campaign: { select: typeof PLANES_SELECT } } }>;

/** How one member is sent a dragged token. */
interface FrameRecipient {
  /** The role this was decided for: it says nothing of what they may have in another. */
  role: AuthenticatedFields['role'];
  /** Whether they may see the token where it is put: always, off a lit map. */
  sees: (token: Token) => boolean;
  /** The token as they are sent it, with only the fields they may have. */
  shown: (token: Token) => Token;
}

/** Who a drag's frames may reach, and which of them have the token now. */
interface DragAudience {
  recipients: Map<string, FrameRecipient>;
  holding: Set<string>;
}

/** One drag's frames, counted as they are taken up, and the last one sent on. */
interface Drag {
  taken: number;
  sent: number;
}

/** Why a socket may not move a token, in the words the client already shows. */
const OTHER_PLANE_REFUSAL = 'You cannot interact with spirit layer tokens';

const moveRefusal = (role: string | undefined): string =>
  role === 'SPECTATOR' ? 'Spectators cannot move tokens' : 'You do not have permission to move this token';

/**
 * How long a drag's decision of who may see the token is reused, at most,
 * lit map or not. On a lit map the decision includes each player's line of
 * sight, which on a map of a thousand walls takes tens of milliseconds per
 * player token and per light, and every frame is tested against it, so it
 * is worked out again no more often than this.
 */
export const DRAG_DECISION_MS = 1000;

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
   * again. Who may see it also turns on each player's plane, their role, the
   * map on screen, and on a lit map the walls, lights and their own tokens,
   * which can change mid-drag without touching the token, so the decision is
   * made again at least every DRAG_DECISION_MS as well. A role that changed
   * is noticed at once (decidedFor).
   */
  const drags = new Map<string, { seenAs: string; at: number; mapId: string; deciding: Promise<DragAudience> }>();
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
   * frame finds the token gone or the connection leaves the campaign. A
   * frame takes the drag it arrived in and is passed on only while that drag
   * goes on, asked again right before it is sent. A drop does not wait for
   * the frames before it, which may still be held by the throttle or reading
   * the map, and one sent after it drew the token back where it had been
   * carried, over the drop's own word or its put-back. So a frame the drop
   * overtook goes to nobody, and so does one sent with no pick-up before it.
   * Both ends are noted as the events arrive, before anything is awaited, so
   * no order of reads lets a frame by.
   *
   * A drop ends the drag whatever else becomes of it: over its flood
   * ceiling, or with a map id that is none, it is still the mover putting
   * the token down. A pick-up opens one only if it is inside its own ceiling
   * and names a token on a map this member may read; it is noted while that
   * is being read, and taken out again if there is none.
   */
  const carrying = new Map<string, Drag>();
  /** A token gone from this map leaves nobody to put it back for. */
  function forgetAudience(tokenId: string, mapId: string): void {
    if (drags.get(tokenId)?.mapId === mapId) drags.delete(tokenId);
  }
  function dragAudienceFor(campaignId: string, mapId: string, token: Token): Promise<DragAudience> {
    const cached = drags.get(token.id);
    const now = Date.now();
    const sameSight = cached !== undefined && cached.mapId === mapId && cached.seenAs === seenAs(token);
    if (sameSight && now - cached.at < DRAG_DECISION_MS) return cached.deciding;
    // The promise is cached, not its result, so frames that arrive while the
    // first one is still being decided wait for it instead of deciding again.
    // Decided again for the same drag, who has the token is what the frames
    // so far have left them with; a change of visibility or plane has its own
    // fan-out, so who has it then starts again from where it stands.
    const previous = sameSight ? cached.deciding : null;
    const deciding = decideDragAudience(campaignId, mapId, token.id).then(async (audience) => {
      const before = previous ? await previous.catch(() => null) : null;
      if (before) audience.holding = before.holding;
      return audience;
    });
    drags.set(token.id, { seenAs: seenAs(token), at: now, mapId, deciding });
    return deciding;
  }
  async function decideDragAudience(campaignId: string, mapId: string, tokenId: string): Promise<DragAudience> {
    const audience: DragAudience = { recipients: new Map(), holding: new Set() };
    const members = await campaignSockets(io, campaignId);
    const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, include: { campaign: { select: PLANES_SELECT } } });
    if (!map || map.campaignId !== campaignId) return audience;
    const tokens = readTokens(map.tokens);
    const token = tokens.find((t) => t.id === tokenId);
    if (!token) return audience;
    const recipientFor = frameRecipients(map, tokens, tokenId);
    for (const s of stillInCampaign(members, campaignId)) {
      if (s.id === socket.id) continue;
      const recipient = recipientFor(s);
      if (!recipient) continue;
      audience.recipients.set(s.id, recipient);
      if (recipient.sees(token)) audience.holding.add(s.id);
    }
    return audience;
  }

  /**
   * How one member is sent a token while it is dragged, or null when they
   * may not have it wherever it goes: every GM, and a player for whom the
   * role filter keeps it (visible, on their plane), with the line of sight
   * their tokens have on a lit map. A map the GM is preparing is theirs
   * until they switch to it.
   */
  function frameRecipient(
    { role, userId }: Pick<AuthenticatedFields, 'role' | 'userId'>,
    map: MapAndCampaign,
    tokens: Token[],
    tokenId: string,
    seesSpirits: ReturnType<typeof planesOn>
  ): FrameRecipient | null {
    if (!canReadMap(role, map.id, map.campaign.currentMapId)) return null;
    if (role === 'GM') return { role, sees: () => true, shown: (t) => t };
    if (!userId) return null;
    const forRole = filterTokensByRole(tokens, role ?? 'PLAYER', seesSpirits(userId), userId);
    if (!forRole.some((t) => t.id === tokenId)) return null;
    const viewer = viewerIdFor(role, userId);
    const shown = (t: Token) => tokenForRecipient(t, viewer);
    if (!map.lightingEnabled) return { role, sees: () => true, shown };
    const sight = playerSightOnLitMap(
      forRole, viewer, map.wallSegments,
      map.width, map.height, map.gridSize, map.lights, map.globalIllumination
    );
    return { role, sees: (t) => sight.seesToken(t), shown };
  }

  /** frameRecipient for each connection asked of, worked out once for each member. */
  function frameRecipients(map: MapAndCampaign, tokens: Token[], tokenId: string): (connection: unknown) => FrameRecipient | null {
    const seesSpirits = planesOn(tokens, map.campaign);
    return oncePerMember((role, userId) => frameRecipient({ role, userId }, map, tokens, tokenId, seesSpirits));
  }

  /**
   * Who a recipient is told moved the token. An obscured token's controller
   * is part of what obscuring hides (the roster maps the id to a name), so
   * while a token is obscured only the GM and the mover's own screens learn
   * who moved it; anyone else is told null.
   */
  function moverShownTo(token: Token, recipient: AuthenticatedSocket): string | null {
    const mover = socket.userId ?? null;
    if (token.obscured !== true) return mover;
    return recipient.role === 'GM' || recipient.userId === socket.userId ? mover : null;
  }

  /**
   * A drop that is saved, to everyone the map fetch would send the token to,
   * and as it would send it: every GM, and a player for whom the role filter
   * keeps it (visible, on their plane) and, on a lit map, whose tokens see it.
   * The token and the map are as they were when it was stored, which nothing
   * has changed in this turn since. Who is on which map and plane is read
   * here: a map switch or a new role takes no turn. A map the GM is preparing
   * reaches only GMs, as its fetch does. Each recipient is told of the mover
   * what they may know. It takes the campaign the drop was made in, since the
   * connection may have left it, or joined another.
   */
  async function tellOfDrop(turn: MapTurn, campaignId: string, mapId: string, written: Token, stored: DroppedOn): Promise<void> {
    const tokenId = written.id;
    const { x, y } = written.position;
    const members = await campaignSockets(io, campaignId);
    const campaign = await prisma.campaign.findUnique({ where: { id: campaignId }, select: PLANES_SELECT });
    if (!campaign) return;
    const seesSpirits = planesOn(stored.tokens, campaign);
    // The plane and hidden-token rules (filterTokensByRole, the same call the
    // map fetch makes) come first, then line of sight, so a player is never
    // sent a token here that opening the map would not have given them, and
    // the payloads carry no GM notes.
    const tokensOf = oncePerMember((role, userId) => {
      const viewer = viewerIdFor(role, userId);
      const forRole = filterTokensByRole(stored.tokens, role ?? 'PLAYER', seesSpirits(userId), userId);
      const visible = !stored.lightingEnabled ? [] : filterTokensByLighting(
        forRole, viewer, stored.wallSegments, stored.width, stored.height, stored.gridSize, true, stored.lights, stored.globalIllumination
      );
      return { viewer, forRole, visibleById: new Map(visible.map((t) => [t.id, t])) };
    });
    turn.send(() => {
      // The sender included, as confirmation that the write went through.
      for (const s of stillInCampaign(members, campaignId)) {
        const member = s as unknown as AuthenticatedSocket;
        if (!canReadMap(member.role, mapId, campaign.currentMapId)) continue;
        const moved = { tokenId, mapId, x, y, movedBy: moverShownTo(written, member) };
        if (member.role === 'GM') {
          s.emit('token.moved', moved);
          continue;
        }
        if (!member.userId) continue;
        const { viewer, forRole, visibleById } = tokensOf(s);
        // Only a token this player may have at all is ever named to them:
        // hidden and off-plane tokens are not in forRole, so no
        // token:disappeared carries their ids.
        const mayHave = forRole.some((t) => t.id === tokenId);
        if (!stored.lightingEnabled) {
          if (mayHave) s.emit('token.moved', moved);
          continue;
        }

        const seen = visibleById.get(tokenId);
        if (seen) {
          // Visible: position update AND the full token (frontend deduplicates),
          // in case this player did not have it yet.
          s.emit('token.moved', moved);
          s.emit('token:appeared', { token: seen, mapId });
        } else if (mayHave) {
          s.emit('token:disappeared', { tokenId, mapId });
        }

        // If a player moved their OWN token, their view changed: re-sync all
        // OTHER tokens so those that left or entered view go at once.
        if (viewer && written.controlledBy === viewer) {
          for (const otherToken of forRole) {
            if (otherToken.id === tokenId) continue; // already handled above
            // Skip own tokens — always included by filterTokensByLighting
            if ((otherToken as Token).controlledBy === viewer) continue;
            const other = visibleById.get(otherToken.id);
            if (other) {
              s.emit('token:appeared', { token: other, mapId });
            } else {
              s.emit('token:disappeared', { tokenId: otherToken.id, mapId });
            }
          }
        }
      }
    });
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
   * The start of a drag, to the members decided for it who have the token
   * where it stands.
   */
  async function emitDragStart(campaignId: string, token: Token, mapId: string): Promise<void> {
    const audience = await dragAudienceFor(campaignId, mapId, token);
    // Decided once for the whole drag, so each event goes only to those of
    // them still in this campaign: a socket that authenticated into another
    // since is not sent its old table's token positions. Reading the room
    // is in memory, with no database work per frame.
    for (const s of await campaignSockets(io, campaignId)) {
      const member = s as unknown as AuthenticatedSocket;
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
   * `currentMapId` is the campaign's as this frame read it: the audience is
   * kept for up to DRAG_DECISION_MS, and a map the table has left since is
   * the GM's again from the next frame on. The frame is `drag`'s, its
   * `turn`th: it goes out only while that drag goes on (`carrying`), and not
   * once a later one has. Each frame does its own reads, so one read slowly
   * was sent after the next, and a hold let go, whose last frame has the
   * token at home, was left drawn wherever that slow one had it.
   */
  async function emitDragFrame(campaignId: string, token: Token, mapId: string, currentMapId: string | null, x: number, y: number, drag: Drag, turn: number): Promise<void> {
    const goesOn = () => carrying.get(token.id) === drag && turn > drag.sent;
    if (!goesOn()) return;
    const audience = await dragAudienceFor(campaignId, mapId, token);
    const there: Token = { ...token, position: { x, y } };
    const members = await campaignSockets(io, campaignId);
    // The last wait is over: what follows is sent before anything else runs.
    if (!goesOn()) return;
    drag.sent = turn;
    for (const s of members) {
      const member = s as unknown as AuthenticatedSocket;
      const recipient = decidedFor(member, audience, token.id);
      if (!recipient) continue;
      // Their page is on the new map, and holds nothing of this one to put back.
      if (!canReadMap(member.role, mapId, currentMapId)) {
        audience.holding.delete(s.id);
        continue;
      }
      if (recipient.sees(there)) {
        if (!audience.holding.has(s.id)) {
          s.emit('token:appeared', { token: recipient.shown(there), mapId });
          audience.holding.add(s.id);
        }
        s.emit('token.moved', { tokenId: token.id, mapId, x, y, dragging: true, movedBy: moverShownTo(token, member) });
      } else if (audience.holding.delete(s.id)) {
        s.emit('token:disappeared', { tokenId: token.id, mapId });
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
  async function putBackAfterDrag(campaignId: string, tokenId: string, drag: { mapId: string; deciding: Promise<DragAudience> }): Promise<void> {
    const audience = await drag.deciding;
    const { mapId } = drag;
    // Read and sent in the map's turn, so an edit that moves the token is not told in between.
    await tellInMapTurn(mapId, tellingOr(io, campaignId, mapId, { map: 'everyone', tokens: [tokenId] }, async (turn) => {
      const members = await campaignSockets(io, campaignId);
      const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, include: { campaign: { select: PLANES_SELECT } } });
      const tokens = readTokens(map?.tokens);
      const token = tokens.find((t) => t.id === tokenId);
      if (!map || !token) return;
      const recipientFor = frameRecipients(map, tokens, tokenId);
      const back = { tokenId, mapId, x: token.position.x, y: token.position.y, movedBy: null };
      turn.send(() => {
        // Everyone decided for the drag, not only those still holding it: a
        // frame may have carried it out of someone's sight, and they are
        // given it back if it stands in their view.
        for (const s of stillInCampaign(members, campaignId)) {
          if (s.id !== socket.id && !audience.recipients.has(s.id)) continue;
          // A map the table has left since is the GM's again: nothing of it,
          // the token going included, goes to anyone else.
          if (!canReadMap((s as unknown as AuthenticatedSocket).role, mapId, map.campaign.currentMapId)) continue;
          const recipient = recipientFor(s);
          // The carrier's own screen drew the drag itself.
          const holds = s.id === socket.id || audience.holding.has(s.id);
          if (recipient?.sees(token)) {
            if (!holds) s.emit('token:appeared', { token: recipient.shown(token), mapId });
            s.emit('token.moved', back);
          } else if (holds) {
            s.emit('token:disappeared', { tokenId, mapId });
          }
        }
      });
    }));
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
    for (const [tokenId, drag] of held) {
      inBackground('a token let go when its carrier left', () =>
        bestEffort('token drag release', () => putBackAfterDrag(campaignId, tokenId, drag)));
    }
  }

  /**
   * A drop past its ceiling is not judged and nothing is written, but its
   * drag is over: the token goes back, after the pick-up that began the drag
   * has been judged and before the next one is. Only the drop that ends a
   * drag comes here, and a drag needs a pick-up inside its own ceiling, so
   * drops alone, however many, cost nothing past the refusal.
   */
  async function putBackUnjudged(campaignId: string, tokenId: string): Promise<void> {
    const done = await moveTurns.turnFor(tokenId);
    try {
      const drag = drags.get(tokenId);
      drags.delete(tokenId);
      if (drag) await bestEffort('token put back after a drop past its ceiling', () => putBackAfterDrag(campaignId, tokenId, drag));
    } finally {
      done();
    }
  }
  // For the helpers that take the socket out of its campaign, each of which
  // calls it (clearCampaignFromLiveSockets, clearDeletedCampaignFromLiveSockets,
  // and `authenticate` into another one).
  socket.releaseHeldTokens = releaseHeldTokens;

  socket.on('disconnect', () => {
    if (socket.campaignId) releaseHeldTokens(socket.campaignId);
    else drags.clear();
  });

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

      const { tokenId, mapId } = data;

      if (typeof tokenId !== 'string' || !tokenId || typeof mapId !== 'string' || !mapId) {
        socket.emit('error', { message: 'tokenId and mapId required' });
        return;
      }

      // Its frames count from here. A pick-up refused below for any other
      // reason than naming no token leaves them to their own checks, which
      // are the same: a session resumed mid-drag lets the rest through.
      const drag: Drag = { taken: 0, sent: 0 };
      carrying.set(tokenId, drag);
      forgetUnlessFound = () => {
        if (carrying.get(tokenId) === drag) carrying.delete(tokenId);
      };

      // After this token's last drop has been judged, which reads the drag.
      done = await moveTurns.turnFor(tokenId);

      // A new drag: whoever this token's frames went to last time is decided
      // afresh, in case the last drag never reached token.move.end. Cleared
      // before the first read, so frames sent right behind this event share
      // the one decision instead of making one this then throws away.
      drags.delete(tokenId);

      // Fetch the map, with the campaign's status for the pause rule below
      // and its current map: a map the GM is preparing is not a player's to
      // touch until it is shown (canReadMap, the rule its fetch applies)
      const map = await prisma.map.findUnique({
        where: { id: mapId, campaignId },
        include: { campaign: { select: { status: true, currentMapId: true } } },
      });

      // Asked again of a member whose role or campaign changed meanwhile.
      const role = await roleSince(socket, { campaignId, userId, role: sentAs });
      if (role === undefined) {
        socket.emit('error', { message: NOT_IN_CAMPAIGN });
        return;
      }
      if (!map || map.campaignId !== campaignId || !canReadMap(role, mapId, map.campaign.currentMapId)) {
        socket.emit('error', { message: 'Map not found' });
        return;
      }

      // Get tokens array
      const tokensArray = readTokens(map.tokens);
      const token = tokensArray.find((t) => t.id === tokenId);

      if (!token) {
        socket.emit('error', { message: 'Token not found' });
        return;
      }
      forgetUnlessFound = undefined;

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
      if (!canMoveTokensNow(role, map.campaign.status)) {
        socket.emit('error', { message: PAUSED_MOVE_REFUSAL });
        return;
      }

      // The table it has left meanwhile has the token put back (releaseHeldTokens).
      if (roleIn(socket, campaignId) === undefined) return;
      await emitDragStart(campaignId, token, mapId);

      logger.debug('token.move.start', { tokenId, userId, mapId });
    } catch (error) {
      logger.error('token.move.start failed', { err: error });
      socket.emit('error', { message: 'Failed to start token movement' });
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
    const turn = ++drag.taken;
    try {
      // Flood ceiling: drop excess frames silently — the 16ms throttle
      // already paces legitimate drags well under this limit. Frames have
      // this budget to themselves; the start and the drop have their own.
      if (!tokenMoveLimiter.check(limiterKey(socket), 150, 1000)) {
        return;
      }

      const { tokenId, mapId, x, y } = data;

      // A side that is not a finite number is no position on any map: the
      // frame goes to nobody.
      if (!tokenId || !mapId || !Number.isFinite(x) || !Number.isFinite(y)) {
        return; // Silently ignore invalid data during rapid updates
      }

      // Single fetch covers bounds validation AND the spirit-layer check below
      // (this handler fires up to ~60×/s during a drag, so one query per frame
      // instead of two is the meaningful per-frame win).
      const map = await prisma.map.findUnique({
        where: { id: mapId, campaignId },
        select: { width: true, height: true, campaignId: true, tokens: true, campaign: { select: { status: true, currentMapId: true } } },
      });

      const role = roleIn(socket, campaignId);
      if (!map || map.campaignId !== campaignId || role === undefined || !canReadMap(role, mapId, map.campaign.currentMapId)) {
        return; // Silently ignore invalid map during rapid updates
      }

      // Validate coordinates are within map bounds
      if (x < 0 || x >= map.width || y < 0 || y >= map.height) {
        socket.emit('error', { message: 'Token position out of bounds' });
        return;
      }

      // Get the token to check if it's a spirit layer token
      const movingTokens = readTokens(map.tokens);
      const movingToken = movingTokens.find((t) => t.id === tokenId);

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
      if (!canMoveTokensNow(role, map.campaign.status)) {
        return;
      }

      // To those decided for the drag who can see this position (on a lit
      // map; everyone decided for it otherwise). Marked as a frame: a page
      // draws the token where it is being carried but leaves where it
      // stands, which decides sight and explored memory, until the drop, so
      // carrying a player's token about reveals nothing on the way.
      await emitDragFrame(campaignId, movingToken, mapId, map.campaign.currentMapId, x, y, drag, turn);
    } catch (error) {
      logger.error('token.move failed', { err: error });
    }
  }, 16); // 16ms = ~60fps (1000ms / 60fps = 16.67ms)

  socket.on('token.move', (data: { tokenId: string; mapId: string; x: number; y: number } | null | undefined) => {
    // Outside a drag, or naming no token: dropped before it costs a read.
    const drag = data ? carrying.get(data.tokenId) : undefined;
    // A connection that leaves its campaign carries nothing any more, so one in a drag is in one.
    if (data && drag && socket.campaignId) handleTokenMove(socket, socket.campaignId, data, drag);
  });

  /**
   * TOKEN.MOVE.END - User finishes dragging (final position)
   * Updates database and broadcasts to campaign
   */
  socket.on('token.move.end', async (data: { tokenId: unknown; mapId: unknown; x: unknown; y: unknown }) => {
    let done: (() => void) | undefined;
    try {
      if (!socket.campaignId) {
        socket.emit('error', { message: 'Not authenticated to a campaign' });
        return;
      }

      // The drag ends here for its frames, whatever becomes of the drop: one
      // refused below has still put the token down.
      const carried = typeof data?.tokenId === 'string' && carrying.delete(data.tokenId) ? data.tokenId : null;
      const { campaignId, userId, role: sentAs } = socket;

      // Flood ceiling, before any work: each drop is a write under the
      // map's lock and, on a lit map, line of sight for every player. A drag
      // ends with one, so the drops have a budget of their own; the frames
      // keep theirs.
      if (!withinCeiling(socket, 'token.move.end')) {
        if (carried) await putBackUnjudged(campaignId, carried);
        return;
      }

      const { tokenId, mapId, x: dropX, y: dropY } = data;

      // Where it was dropped is judged under the map's lock, below, since the
      // map decides what it takes, and a refused drop is put back.
      if (typeof tokenId !== 'string' || !tokenId || typeof mapId !== 'string' || !mapId) {
        socket.emit('error', { message: 'Invalid token move data' });
        return;
      }

      // After this token's pick-up, so the drag it began is recorded.
      done = await moveTurns.turnFor(tokenId);

      // Fetch the map, with the campaign's status for the pause rule below
      // and its current map, for whether this socket may move tokens on it
      // and who is told
      const map = await prisma.map.findUnique({
        where: { id: mapId, campaignId },
        include: { campaign: { select: { status: true, currentMapId: true } } },
      });

      // Asked again of a member whose role or campaign changed meanwhile.
      const role = await roleSince(socket, { campaignId, userId, role: sentAs });
      if (role === undefined) {
        socket.emit('error', { message: NOT_IN_CAMPAIGN });
        return;
      }
      if (!map || map.campaignId !== campaignId || !canReadMap(role, mapId, map.campaign.currentMapId)) {
        socket.emit('error', { message: 'Map not found' });
        return;
      }

      // Get tokens array
      const tokensArray = readTokens(map.tokens);
      const tokenIndex = tokensArray.findIndex((t) => t.id === tokenId);

      if (tokenIndex === -1) {
        forgetAudience(tokenId, mapId);
        socket.emit('error', { message: 'Token not found' });
        return;
      }

      const token = tokensArray[tokenIndex];
      // The drag is over; the next one is decided afresh. Who its frames
      // went to is kept for a refused drop, below.
      const sawTheDrag = drags.get(tokenId)?.deciding;
      drags.delete(tokenId);

      /**
       * A refused drop: the mover's screen has already drawn it, and if the
       * drag began here with frames this socket was allowed to send
       * (`sawTheDrag`), the frames reached everyone the drag went to. Tell
       * them where the token is; the correction names no mover, since nobody
       * moved it. The mover is told even with no drag recorded: its pick-up
       * was refused too, or never sent, and its screen has the token where
       * it was dropped. Only a screen that opening the map now would give the
       * token to: the drag may be long over (a cancelled hold sends no
       * token.move.end), and the GM may since have hidden the token and moved
       * it somewhere secret. On a lit map a frame may have taken the token
       * from a screen, or given it one that cannot see where it stands; each
       * is put back in step. The map is read in its turn, and told in it.
       */
      const puttingBack = tellingOr(io, campaignId, mapId, { map: 'everyone', tokens: [tokenId] }, async (turn) => {
        const audience = sawTheDrag ? await sawTheDrag : null;
        const members = await campaignSockets(io, campaignId);
        const now = await prisma.map.findUnique({ where: { id: mapId, campaignId }, include: { campaign: { select: PLANES_SELECT } } });
        const tokens = readTokens(now?.tokens);
        const held = tokens.find((t) => t.id === tokenId);
        if (!now || !held) return;
        const recipientFor = frameRecipients(now, tokens, tokenId);
        const back = { tokenId, mapId, x: held.position.x, y: held.position.y, movedBy: null };
        turn.send(() => {
          for (const s of stillInCampaign(members, campaignId)) {
            if (s.id !== socket.id && !audience?.recipients.has(s.id)) continue;
            const recipient = recipientFor(s);
            const holds = s.id === socket.id || audience === null || audience.holding.has(s.id);
            if (recipient && recipient.sees(held)) {
              if (!holds) s.emit('token:appeared', { token: recipient.shown(held), mapId });
              s.emit('token.moved', back);
            } else if (holds && s.id !== socket.id && recipient) {
              s.emit('token:disappeared', { tokenId, mapId });
            }
          }
        });
      });
      /** A drop refused before the map's lock is asked for: put back by the map as it is now. */
      const putBackAsItStands = () => tellInMapTurn(mapId, puttingBack);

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
      if (!canMoveTokensNow(role, map.campaign.status)) {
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
      const dropped = await withMapsLocked([mapId], async (tx) => {
        const fresh = await tx.map.findUniqueOrThrow({
          where: { id: mapId },
          select: {
            tokens: true, gridType: true, width: true, height: true, gridSize: true,
            lightingEnabled: true, wallSegments: true, lights: true, globalIllumination: true,
            campaign: { select: { status: true, ...PLANES_SELECT } },
          },
        });
        const tokens = readTokens(fresh.tokens);
        const index = tokens.findIndex((t) => t.id === tokenId);
        if (index === -1) return { refused: 'Token not found', stands: false };
        // The rules above, asked again of the mover, the token and the session
        // as they are now: the token may have been given to someone else.
        const now = await roleNow(tx, { campaignId, userId, role: sentAs });
        if (now !== 'GM') {
          const refused = now === undefined ? NOT_IN_CAMPAIGN : !canReadMap(now, mapId, fresh.campaign.currentMapId) ? 'Map not found'
            : !canControlToken(now, tokens[index].controlledBy, userId) ? moveRefusal(now)
              : tokens[index].layer === 'spirit' && !planesOn(tokens, fresh.campaign)(userId) ? OTHER_PLANE_REFUSAL
                : !canMoveTokensNow(now, fresh.campaign.status) ? PAUSED_MOVE_REFUSAL : null;
          if (refused) return { refused, stands: true };
        }
        const { position, problem } = positionOnMap(fresh, { x: dropX, y: dropY }, tokens[index].size);
        if (problem) {
          return {
            refused: problem.reason === 'outside' ? 'Token position out of bounds' : 'Invalid token move data',
            stands: true,
          };
        }
        const hadPlace = placeOf(tokens[index].position) !== null;
        tokens[index] = { ...tokens[index], position };
        await tx.map.update({ where: { id: mapId }, data: { tokens: toJson(replaceToken(fresh.tokens, tokens[index])) } });
        return { written: tokens[index], stored: { ...fresh, tokens }, hadPlace };
      }, {
        // In the map's turn, or an edit that moved the token since could be
        // told first, and this then put the token back where it was.
        telling: (result) => {
          // A drop the map does not take, such as one past the edge after the
          // GM made it smaller during the drag, is put back as the refusals
          // above are. A token deleted meanwhile has gone from every screen
          // already.
          if ('refused' in result) return result.stands ? puttingBack : null;
          const { written, stored } = result;
          return tellingOr(io, campaignId, mapId, { map: 'everyone', tokens: [tokenId] }, (turn) => tellOfDrop(turn, campaignId, mapId, written, stored));
        },
      });
      if ('refused' in dropped) {
        socket.emit('error', { message: dropped.refused });
        return;
      }
      // A token that had no place was the GM's alone, and what it sees
      // begins here: players are sent the map, which is read after the telling
      // above, so a token hidden meanwhile is not among what they get.
      if (!dropped.hadPlace) await broadcastMapData(io, campaignId, mapId, 'players');

      logger.debug('token.move.end', { tokenId, ...dropped.written.position, userId });
    } catch (error) {
      logger.error('token.move.end failed', { err: error });
      socket.emit('error', { message: 'Failed to finalize token movement' });
    } finally {
      done?.();
    }
  });
}
