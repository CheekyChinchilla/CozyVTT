// ============================================
// WebSocket shared state & helpers
//
// Extracted from the former events.ts monolith so the
// per-domain handler modules can share the rate limiters, fog helpers,
// and the Token shape. Behaviour is unchanged — this is a verbatim lift.
// ============================================

import type { FogState, FogOperation } from '../types/walls';
import type { Map as MapRow, Prisma } from '@prisma/client';
import type { Server } from 'socket.io';
import type { AuthenticatedSocket } from './auth';
import { refuseRequest, type SocketAck } from './ack';
import { notMade, Refused } from '../utils/refused';
import { TooManyWaiting } from '../utils/waitingRoom';
import { filterMapChange, filterMapData, lightListChangeReachesPlayers, planesOn, PLANES_SELECT, wallsReplacedSentTo, wallsSentTo, type TokenChanged } from '../utils/spirit-layer';
import { bytesHeld } from '../utils/bytesHeld';
import { isGridOf, readFog, readLights, readTokens } from '../utils/prisma-json';
import { drawingSentTo } from '../utils/drawingRules';
import { drawingsFor, type DrawingsStateBroadcast } from '../services/mapDrawings';
import { asPage, campaignSockets, oncePerMemberInSteps, sendToReadersAmong, stillInCampaign, workOutAhead, type CampaignSocket, type SendForReader } from './utils';
import { prisma } from '../config/database';
import { canReadMap } from '../services/permissions';
import logger from '../utils/logger';
import { inBackground, inBackgroundAfter, type WaitingWork } from '../utils/backgroundWork';
import { MAP_LIMITS, MAX_FOG_CELLS } from '../validators/maps';
import { emitNewestState } from './outgoingQueue';
import type { InSteps } from '../utils/inSteps';
import { tellInMapTurn, type MapTelling, type MapTurn } from '../utils/mapTokens';
import { preparedMapSettings } from './mapNews';
import { exploredOf, tellAsRead, toldApart, type PagesTold, type ToldTo } from './readAgain';
import { noteTokensGiven } from './sightChanges';
import { forgetLights, lightsHeldBy, lightsOf, lightsToldTo, noteLights, sameLights, tellLights } from './lightsHeld';

/**
 * A token as stored in the `Map.tokens` JSON column.
 *
 * This is the single declaration of that shape for the backend — `routes/maps.ts`
 * imports it rather than keeping its own. It used to keep its own, and the two
 * drifted: this copy was missing `type`, `disposition`, `hp` and `initiative`,
 * all of which the REST routes write and the websocket handlers read. Nothing
 * caught it because every reader reached the column through `as any[]`.
 *
 * The fields the REST routes only set conditionally are optional here, because
 * tokens placed by older versions of the app genuinely do not carry them.
 */
export interface Token {
  id: string;
  characterId?: string | null;
  name: string;
  imageUrl: string;
  position: { x: number; y: number };
  size: { width: number; height: number };
  layer: 'token' | 'spirit';
  visible: boolean;
  controlledBy?: string | null;
  rotation: number;
  conditions: string[];
  metadata: Record<string, unknown>;
  type?: 'player' | 'npc' | 'object';
  disposition?: 'friendly' | 'neutral' | 'hostile' | null;
  hp?: { current: number; max: number; temp: number } | null;
  showHpBar?: boolean;
  notes?: string;
  initiative?: number | null;
  sightRadius?: number;
  displayMode?: 'pog' | 'top-down' | 'full-art';
  statBlock?: Record<string, unknown> | null;
  creatureTemplateId?: string | null;
  /** Identity hidden from players who do not control it; see utils/tokenMask.ts. GM-only on write. */
  obscured?: boolean;
}

/** One window of a flood ceiling: at most `limit` events in any `windowMs`. */
export interface CeilingWindow {
  limit: number;
  windowMs: number;
}

/** Every limiter, so the housekeeping below reaches each one without a list to keep in step. */
const everyLimiter = new Set<RateLimiter>();

/**
 * Rate Limiter for WebSocket Events
 * Tracks timestamps of recent events per user
 * Rate Limiting
 */
export class RateLimiter {
  private events: Map<string, number[]> = new Map();
  /** The longest window any check has used: how long an event can still be counted. */
  private longestWindowMs = 0;

  constructor() {
    everyLimiter.add(this);
  }

  /**
   * Check if user is within rate limit
   * @param userId - User ID
   * @param limit - Maximum number of events allowed
   * @param windowMs - Time window in milliseconds
   * @param at - When the event happened, by which `giveBack` finds it again; now unless given
   * @returns true if within limit, false if exceeded
   */
  check(userId: string, limit: number, windowMs: number, at?: number): boolean {
    return this.checkAll(userId, [{ limit, windowMs }], at);
  }

  /**
   * Whether one more event fits every window at once, counting it if so. A
   * refused event is not counted, so a flood does not push the allowance
   * further away.
   */
  checkAll(key: string, windows: readonly CeilingWindow[], now = Date.now()): boolean {
    const longest = Math.max(...windows.map((w) => w.windowMs));
    if (longest > this.longestWindowMs) this.longestWindowMs = longest;

    // Remove timestamps outside the longest window
    const recentEvents = (this.events.get(key) || []).filter((timestamp) => now - timestamp < longest);
    const within = windows.every(
      ({ limit, windowMs }) => recentEvents.filter((timestamp) => now - timestamp < windowMs).length < limit
    );
    if (within) recentEvents.push(now);
    if (recentEvents.length > 0) this.events.set(key, recentEvents);
    else this.events.delete(key);
    return within;
  }

  /**
   * Uncount the event a check counted `at` that moment: what it let through
   * was not done, so it takes up nobody's allowance. One no longer counted
   * leaves those after it as they are.
   */
  giveBack(key: string, at: number): void {
    const events = this.events.get(key);
    const counted = events?.indexOf(at) ?? -1;
    if (counted !== -1) events?.splice(counted, 1);
  }

  /**
   * Forget the events no check can count any more. Pruned by the longest
   * window this limiter has been checked with, not one the caller picks: the
   * chat cooldown runs up to five minutes, and pruning it at one let a player
   * post before their cooldown was over.
   */
  cleanup(): void {
    const now = Date.now();
    for (const [userId, timestamps] of this.events.entries()) {
      const recentEvents = timestamps.filter((timestamp) => now - timestamp < this.longestWindowMs);
      if (recentEvents.length === 0) {
        this.events.delete(userId);
      } else {
        this.events.set(userId, recentEvents);
      }
    }
  }
}

// Rate limiter instances (shared across handler modules)
export const chatMessageLimiter = new RateLimiter();
export const fogOperationLimiter = new RateLimiter(); // Max 10 fog ops/second per user

// flood ceilings for the high-frequency map surfaces. Generous
// enough that no legitimate interaction is ever throttled (a drag emits ~60
// token.move/s; human wall/light edits are a few per second) — these exist to
// blunt a misbehaving/malicious client, so over-limit events are dropped
// silently rather than surfaced as an error toast (same policy as fog).
export const tokenMoveLimiter = new RateLimiter(); // Max 150 drag frames (token.move)/second per user
export const mapEditLimiter = new RateLimiter();   // Max MAP_EDITS_PER_SECOND wall/light edits/second per user
/** Wall and light edits one user may send a second, the eight edit events together. */
export const MAP_EDITS_PER_SECOND = 40;
/** What an edit past that ceiling is answered, when it came with an acknowledgement. */
export const TOO_MANY_MAP_EDITS_MESSAGE = 'Too many wall and light edits at once. Wait a moment, then try again.';
// Map pings are a deliberate human gesture, so the ceiling is low compared to
// the drag/edit streams above. Over-limit pings are dropped silently — an error
// toast for pressing the ping key too often is worse than nothing happening.
export const pingLimiter = new RateLimiter();      // Max 10 pings/10s per user
// Preview frames of a drawing on its way, and the laser pointer: the draw
// tool sends at most 20 a second while a stroke is drawn. Over-limit frames
// are dropped silently, as drag frames are; the stroke itself is a
// drawing:add, under SOCKET_CEILINGS below.
export const drawingPreviewLimiter = new RateLimiter();
/** Preview frames one user may send a second, every stroke and socket together. */
export const DRAWING_PREVIEWS_PER_SECOND = 60;
// Explored-memory reveals arrive as a player's vision moves; a client sends
// a few a second, and one sight of a large map in parts. Over-limit reveals
// are dropped silently.
export const explorationRevealLimiter = new RateLimiter(); // Max REVEALS_PER_SECOND reveals/second per user (handlers/exploration.ts)

/**
 * The key a per-socket flood ceiling is counted under: the user, so that
 * opening more sockets does not multiply the budget. Thirty sockets of one
 * player each at their own limit stalled the server; one player is one
 * budget. Before authentication the socket id stands in.
 */
export function limiterKey(socket: { userId?: string; id: string }): string {
  return socket.userId ?? socket.id;
}

// The requests a client makes when it opens a map or reconnects: walls,
// lights, fog, explored memory, presence, the initiative order. A client
// sends each once per load; a flood of any of them is database work for
// nothing (the initiative reply alone runs several queries), so each is
// answered at most a few times a second per user and the rest are dropped
// silently, like the other ceilings.
export const stateRequestLimiter = new RateLimiter();
const STATE_REQUESTS_PER_SECOND = 5;

export function stateRequestAllowed(socket: { userId?: string; id: string }, event: string): boolean {
  return stateRequestLimiter.check(`${limiterKey(socket)}:${event}`, STATE_REQUESTS_PER_SECOND, 1000);
}

/** A per-user flood ceiling on one event, and what the sender is told when it is reached. */
export interface SocketCeiling {
  windows: readonly CeilingWindow[];
  refusal: string;
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const tokenMoves: SocketCeiling = {
  windows: [{ limit: 30, windowMs: SECOND }],
  refusal: 'Too many token moves at once. Wait a moment, then move it again.',
};
/** The GM's events, each its own budget: a click apiece in the web client, a tool call apiece from the bridge. */
const gmEvent = (what: string): SocketCeiling => ({
  windows: [{ limit: 50, windowMs: SECOND }],
  refusal: `Too many ${what} at once. Wait a moment, then try again.`,
});
/** Clearing drawings: a click and a confirmation each. */
const drawingClears: SocketCeiling = {
  windows: [{ limit: 5, windowMs: 10 * SECOND }],
  refusal: 'Too many clears of the drawings at once. Wait a few seconds, then try again.',
};
const atmosphere = gmEvent('atmosphere changes');
const spiritLayer = gmEvent('spirit layer changes');
const initiative = gmEvent('initiative changes');

/**
 * Abuse ceilings on the events a member sends by hand, each its own budget
 * per user across all their sockets. Each is at least five times the busiest
 * real use of that event, from the web client at a fast table or from the
 * community MCP bridge, whichever is higher, so nobody playing reaches one;
 * they exist to stop a script. busyTable.integration.test.ts plays that use
 * and fails if a number here drops below five times it.
 *
 * The web client sends one pick-up and one drop per drag, one change per HP
 * button, one message per send. The bridge sends one event per tool call
 * and paces only dice.
 */
export const SOCKET_CEILINGS = {
  'chat.message': {
    windows: [{ limit: 50, windowMs: SECOND }, { limit: 300, windowMs: MINUTE }],
    refusal: 'Too many chat messages at once. Wait a few seconds, then send yours again.',
  },
  // A player's initiative.roll counts against the same budget. The web
  // client's dice panel waits a short while after a refusal that starts
  // "Rate limit exceeded".
  'dice.roll': {
    windows: [{ limit: 50, windowMs: SECOND }, { limit: 200, windowMs: MINUTE }],
    refusal: 'Rate limit exceeded: too many dice rolls at once. Wait a few seconds, then roll again.',
  },
  'character.hp.update': {
    windows: [{ limit: 50, windowMs: SECOND }],
    refusal: 'Too many hit point changes at once. Wait a moment, then try again.',
  },
  'character.hp.temporary': {
    windows: [{ limit: 20, windowMs: SECOND }],
    refusal: 'Too many temporary hit point changes at once. Wait a moment, then try again.',
  },
  'character.hitdice.spend': {
    windows: [{ limit: 50, windowMs: SECOND }],
    refusal: 'Too many hit dice spent at once. Wait a moment, then try again.',
  },
  // Their own budget, apart from the drag frames: each drop is a write under
  // the map's lock, and on a lit map line of sight for every player.
  'token.move.start': tokenMoves,
  'token.move.end': tokenMoves,
  // A page joins once per socket, and again after each reconnect; a browser
  // restoring its tabs joins with all of them at once.
  authenticate: {
    windows: [{ limit: 50, windowMs: 10 * SECOND }],
    refusal: 'Too many attempts to join a campaign at once. Wait a few seconds, then reload the page.',
  },
  // The GM's. Any user can run a campaign of their own, so these are as open
  // to a script as the players' events. map.change is the costly one: the
  // whole map, rebuilt for and sent to every member.
  'map.change': gmEvent('map updates'),
  'atmosphere.effect.set': atmosphere,
  'atmosphere.audio.set': atmosphere,
  'vibe.update': atmosphere,
  'spirit_layer.toggle': spiritLayer,
  'spirit_layer.style_change': spiritLayer,
  'spirit_layer.token.toggle': spiritLayer,
  'initiative.add': initiative,
  'initiative.remove': initiative,
  'initiative.set': initiative,
  'initiative.reorder': initiative,
  'initiative.start': initiative,
  'initiative.next': initiative,
  'initiative.end': initiative,
  // The GM's own rolls; a player's count against their dice rolls.
  'initiative.roll': initiative,
  'dice.clearHistory': gmEvent('requests to clear the dice log'),
  'exploration:reset': gmEvent('explored-area resets'),
  // Drawing on the map: one add per stroke, shape or label, which is a
  // write under the map's lock, and one remove per tap of the eraser.
  'drawing:add': {
    windows: [{ limit: 20, windowMs: SECOND }, { limit: 300, windowMs: MINUTE }],
    refusal: 'Too many drawings at once. Wait a moment, then draw again.',
  },
  'drawing:remove': {
    windows: [{ limit: 20, windowMs: SECOND }],
    refusal: 'Too many drawings erased at once. Wait a moment, then try again.',
  },
  'drawing:clear_mine': drawingClears,
  'drawing:clear': drawingClears,
  // A check that the connection still answers, which the web client never
  // sends; each is answered with a `pong` to the sender.
  ping: {
    windows: [{ limit: 10, windowMs: SECOND }],
    refusal: 'Too many connection checks (ping) at once. Wait a moment, then try again.',
  },
} satisfies Record<string, SocketCeiling>;

export type CeilingEvent = keyof typeof SOCKET_CEILINGS;

/**
 * How many sockets one user may hold open at once, in every campaign
 * together. Each campaign page is one; a connection that dropped without
 * closing lingers for up to 85 seconds until its heartbeat times out. Every
 * fan-out to a campaign is worked out per socket, so this bounds how far one
 * account can multiply what the rest of the table's events cost.
 */
export const MAX_SOCKETS_PER_USER = 40;
export const TOO_MANY_SOCKETS =
  `Too many CozyVTT tabs or devices are open on this account at once (the most is ${MAX_SOCKETS_PER_USER}). Close one, then reload this page.`;

/**
 * The most events one socket may send in a second, every event together.
 * The ceilings above are each event's own, per user; this is the one place
 * every event passes, so a flood of any of them, or of events no handler
 * takes, stops here. A page at a fast table sends under 80 a second from
 * one socket (busyTable.integration.test.ts).
 */
export const SOCKET_EVENTS_PER_SECOND = 500;
/**
 * The events a page sends to join a campaign and load its map, after every
 * reconnect, when socket.io sends at once whatever the page emitted while
 * the connection was down. The budget never drops them: a page that lost one
 * stays unjoined or without its walls. Each has a small ceiling of its own
 * (SOCKET_CEILINGS, stateRequestAllowed).
 */
export const REJOIN_EVENTS: ReadonlySet<string> = new Set([
  'authenticate', 'walls:request', 'lights:request', 'fog:request_state', 'exploration:request', 'drawings:request',
  'presence.request', 'initiative.request_state',
]);
/** What a socket past it is told, once in REFUSAL_NOTICE_MS. */
export const TOO_MANY_SOCKET_EVENTS =
  'Too many messages at once from this page, so some were dropped. Reload the page if the table stops keeping up.';

/** One socket's events in the current second, for SOCKET_EVENTS_PER_SECOND. */
export interface EventBudget {
  windowStart: number;
  sent: number;
}

/**
 * Whether a socket may send one more event now, counting it. Counted in
 * windows of a second from the first event of each: a fixed count, so a
 * flood costs the check nothing more than one event does.
 */
export function withinSocketBudget(budget: EventBudget, now = Date.now()): boolean {
  if (now - budget.windowStart >= SECOND) {
    budget.windowStart = now;
    budget.sent = 0;
  }
  budget.sent += 1;
  return budget.sent <= SOCKET_EVENTS_PER_SECOND;
}

const ceilingLimiter = new RateLimiter();
/** One refusal notice per socket and event in this long; the rest are refused quietly. */
const REFUSAL_NOTICE_MS = 10 * SECOND;
const refusalNotices = new RateLimiter();

/**
 * Whether this socket's user may send one more `event` now, counting it if
 * so. Checked before any work. A refused event changes nothing; its socket
 * is told once in REFUSAL_NOTICE_MS, not once per event, and nothing is
 * logged, so a flood fills neither the socket nor the log. A request that
 * came with an acknowledgement is answered through it every time instead:
 * the client asked for an answer to that request.
 */
export function withinCeiling(socket: AuthenticatedSocket, event: CeilingEvent, ack: SocketAck | null = null): boolean {
  const ceiling: SocketCeiling = SOCKET_CEILINGS[event];
  if (ceilingLimiter.checkAll(`${limiterKey(socket)}:${event}`, ceiling.windows)) return true;
  refuseOncePerNotice(socket, ack, event, ceiling.refusal);
  return false;
}

/**
 * Refuse a request a client may send many of, as withinCeiling refuses one
 * past its ceiling: through its acknowledgement every time, and otherwise
 * with `error` once in REFUSAL_NOTICE_MS for this socket and `kind`.
 */
export function refuseOncePerNotice(socket: AuthenticatedSocket, ack: SocketAck | null, kind: string, message: string): void {
  if (ack) {
    ack({ ok: false, error: message });
  } else if (refusalNotices.check(`${socket.id}:${kind}`, 1, REFUSAL_NOTICE_MS)) {
    socket.emit('error', { message });
  }
}

/**
 * Tell the sender of `event` that its change was not made for what it had to
 * wait for (notMade): once in REFUSAL_NOTICE_MS where they have too many
 * waiting, and each time where it waited too long. False for any other error,
 * which is the handler's to answer.
 */
export function toldNotMade(socket: AuthenticatedSocket, ack: SocketAck | null, event: string, error: unknown): boolean {
  const why = notMade(error);
  if (why === null) return false;
  if (error instanceof TooManyWaiting) refuseOncePerNotice(socket, ack, `${event} waiting`, why);
  else refuseRequest(socket, ack, why);
  return true;
}

// Cleanup old events every 5 minutes, in every limiter there is. unref() so
// this housekeeping timer never holds the process open on its own (matters
// for test runners and graceful shutdown — the HTTP server keeps the process
// alive in production).
setInterval(() => {
  for (const limiter of everyLimiter) limiter.cleanup();
}, 5 * 60 * 1000).unref();

// ── Fog/Wall Helpers ─────────────────────────────────────────────────────────

/**
 * A map has more grid squares than fog can cover (MAX_FOG_CELLS). Only a map
 * stored before the size limits existed can be this large; it still loads,
 * and every fog and explored-area path answers with this message instead.
 */
export class FogTooLargeError extends Refused {
  constructor(width: number, height: number) {
    super({
      status: 409,
      error: 'Conflict',
      message: `This map is too big for fog of war and explored areas: it is ${width} by ${height} squares, ` +
        `and they work on maps of up to ${MAX_FOG_CELLS.toLocaleString('en-US')} squares ` +
        `(${MAP_LIMITS.maxSide} by ${MAP_LIMITS.maxSide}). ` +
        `Make the map smaller in Edit Map to use them.`,
    });
    this.name = 'FogTooLargeError';
  }
}

/** Whether fog can be built for a map of this size. */
export function fogFits(map: { width: number; height: number }): boolean {
  return map.width * map.height <= MAX_FOG_CELLS;
}

/**
 * A fresh, fully hidden fog grid for a map. Refuses a map with more squares
 * than MAX_FOG_CELLS, before allocating anything: the grid is a dense array,
 * and one for a map of tens of thousands of squares a side exhausted the
 * heap, which no try/catch survives.
 */
export function buildWsFogState(map: { width: number; height: number; gridSize: number }): FogState {
  if (!fogFits(map)) throw new FogTooLargeError(map.width, map.height);
  // One fog cell per grid square so fog perfectly aligns with the visible grid.
  const cellPx = map.gridSize;
  const fogCols = map.width;   // grid columns
  const fogRows = map.height;  // grid rows
  return {
    fogCols,
    fogRows,
    cellPx,
    revealed: new Array(fogCols * fogRows).fill(false),
  };
}

/**
 * Load fog state from DB, as readFog reads it. A grid of the map's columns and rows is kept, at the
 * map's cell size: a grid-size change draws the same squares larger or
 * smaller, so what was revealed stays revealed. Anything else, a different
 * width or height or a grid that is not one cell per square (such as one
 * stored before fog cells were squares), is rebuilt fully hidden.
 * Throws FogTooLargeError for a map too large for fog, whatever is stored.
 */
export function loadFogState(map: { width: number; height: number; gridSize: number }, held: unknown): FogState {
  const stored = readFog(held);
  const expected = buildWsFogState(map);
  if (!stored || !isGridOf(stored, stored.revealed.length, map)) {
    return expected; // Reset: stale/misaligned fog data
  }
  return stored.cellPx === expected.cellPx ? stored : { ...stored, cellPx: expected.cellPx };
}

export function applyWsFogOperation(fog: FogState, operation: FogOperation): void {
  const total = fog.fogCols * fog.fogRows;
  switch (operation.op) {
    case 'reveal_all':
      fog.revealed.fill(true);
      break;
    case 'hide_all':
      fog.revealed.fill(false);
      break;
    case 'reveal':
      for (const idx of operation.cells) {
        if (idx >= 0 && idx < total) fog.revealed[idx] = true;
      }
      break;
    case 'hide':
      for (const idx of operation.cells) {
        if (idx >= 0 && idx < total) fog.revealed[idx] = false;
      }
      break;
  }
}

/** A map's fog as `fog:cells` gives it to anyone but the GM: the revealed cells, never the full grid. */
function fogForPlayers(mapId: string, fog: FogState) {
  return { mapId, revealedCells: revealedCellIndices(fog), fogCols: fog.fogCols, fogRows: fog.fogRows, cellPx: fog.cellPx };
}

/** Send one socket a map's fog, by role. Whoever asks has checked that it may read the map. */
// Asks the connection itself: it sends in one step.
export function sendFogTo(socket: Pick<AuthenticatedSocket, 'id' | 'role' | 'emit'>, mapId: string, fog: FogState): void {
  if (socket.role === 'GM') emitNewestState(socket, 'fog:updated', { mapId, fogState: fog }, mapId);
  else emitNewestState(socket, 'fog:cells', fogForPlayers(mapId, fog), mapId);
}

/**
 * How a map's readers are told of its fog after an operation, as it is by
 * then, by role: the GM the full grid, everyone else their revealed cells.
 * The socket handler and the REST route both tell it by this, so a reveal
 * reaches the table the same way whichever path made it. A prepared map's fog
 * is the GM's until they switch to it (canReadMap).
 */
export function tellingFog(io: Server, campaignId: string, mapId: string): MapTelling {
  return tellingAsStored(io, campaignId, mapId, { fogData: true, width: true, height: true, gridSize: true }, (map) => {
    if (!fogFits(map)) return () => null;
    const fog = loadFogState(map, map.fogData);
    const cells = fogForPlayers(mapId, fog);
    return (role) => (role === 'GM' ? { event: 'fog:updated', data: { mapId, fogState: fog } } : { event: 'fog:cells', data: cells });
  }, { fog: 'shown' });
}

/**
 * Send a user's explored memory to those who show it: that user's own
 * sockets in the campaign, so a second tab stays in step, and the GM sockets
 * whose Player Preview is on that user (previewingMemoryOf), so the preview
 * follows the memory as it grows. Each send is the whole memory, a few times
 * a second while a player moves, so a GM socket not previewing them is not
 * sent it. Nobody else: one player's memory is never another's to see.
 * `isStored` is asked last: a memory deleted since it was written is not sent
 * after the news that it is gone.
 */
export async function broadcastExplorationState(
  io: Server,
  campaignId: string,
  mapId: string,
  userId: string,
  cells: number[],
  isStored: () => boolean = () => true
): Promise<void> {
  const sockets = await campaignSockets(io, campaignId);
  // The user's own screens only for a map they may read: a write queued
  // while the table was on this map can land after it has left.
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { currentMapId: true } });
  if (!isStored()) return;
  toldApart(exploredOf(mapId));
  sendMemoryTo(sockets, mapId, campaign?.currentMapId, userId, cells);
}

/** broadcastExplorationState, among sockets the caller has found and with the current map it has read. */
function sendMemoryTo(sockets: readonly CampaignSocket[], mapId: string, currentMapId: string | null | undefined, userId: string, cells: number[]): void {
  for (const s of sockets) {
    const member = asPage(s);
    const own = member.userId === userId && canReadMap(member.role, mapId, currentMapId);
    if (own || (member.role === 'GM' && member.previewingMemoryOf === userId)) {
      emitNewestState(s, 'exploration:state', { mapId, userId, cells }, `${mapId}:${userId}`);
    }
  }
}

/** Derive the list of revealed cell indices from a FogState for player broadcasts. */
export function revealedCellIndices(fog: FogState): number[] {
  return fog.revealed.reduce<number[]>((acc, v, i) => {
    if (v) acc.push(i);
    return acc;
  }, []);
}

/** Context handed to every per-domain handler registrar. */
export interface HandlerContext {
  io: import('socket.io').Server;
  socket: import('./auth').AuthenticatedSocket;
}

/** A map's whole list of walls to be sent. `before` is the mark of what it was when the pages were last told (playersWallsMark). `apart` where it was missed twice and players had another before each: one who read the map between them holds a list that `before` says nothing of. */
interface ReplacedWalls { before: string; apart?: true }

/**
 * A map's lights to be sent, which were `before` when the pages were last told.
 * `since` is every other list there was between changes that were missed after
 * that: a page may have read the map then. `unknown` where what they were was
 * not kept (UNTOLD_KEPT).
 */
interface ReplacedLights { before: unknown; since?: readonly unknown[]; unknown?: true }

/**
 * What a map's pages are told of a change to it, by tellMap. Each part is sent
 * as the map stands, and is read as it is sent: news waits for the map's turn,
 * and longer where it was missed, so it holds nothing as large as the map.
 */
export interface MapNews {
  /**
   * Its whole fog. `covered` where it has started again: players would be
   * shown what the GM has not revealed by the squares they still hold, so it
   * goes before anything else. `shown` where it was switched on, after the
   * flag that says so.
   */
  fog?: 'covered' | 'shown';
  /** Its whole list of walls: who holds the same list still as when the pages were last told is told nothing. */
  walls?: ReplacedWalls;
  /** Its lights: each player is told what became of the ones they are sent, and nothing where those are the same. */
  lights?: ReplacedLights;
  /** Members, by user id, whose role is another: they are sent its whole lists of walls and lights whatever their pages hold, since the locks and the lights that are off are the GM's. */
  newRoles?: readonly string[];
  /** Members, by user id, who asked for its lights and could not be answered: they are sent the whole list. */
  lightsAsked?: readonly string[];
  /** Its drawings. */
  drawings?: true;
  /** What it is drawn from, to the GM where the table is not on it; `flags` tells everyone its four flags too. */
  settings?: 'columns' | 'flags';
  /** The map itself, where the table is on it, and whom it is sent to. */
  map?: MapAudience;
  /** Tokens that stand elsewhere, told to the GM one by one where the table is not on the map. */
  tokensMoved?: readonly string[];
  /** Tokens added, changed or taken away, told to the GM whole where the table is not on the map; `map` carries them where it is. */
  tokens?: readonly string[];
  /** What each page holds of explored areas: it forgets all of it, and is sent what is stored for the player it shows. */
  explored?: true;
  /** It has been deleted: the GM's pages are told so, and nothing else of it is told to anyone. */
  deleted?: true;
  /** The pages it is for, by their connections' ids, where it is not for all of them. */
  only?: ReadonlySet<string>;
}

/**
 * A map's walls missed twice, as one. They are sent to players where the list
 * differs from any they may have been sent since, and only there: they would
 * learn that something they are not told of had changed (a closed door locked).
 */
function bothWalls(older: ReplacedWalls | undefined, news: ReplacedWalls | undefined): ReplacedWalls | undefined {
  if (!older || !news) return older ?? news;
  return older.apart || news.apart || older.before !== news.before ? { ...older, apart: true } : older;
}

const LIGHTS_UNKNOWN: ReplacedLights = { before: [], unknown: true };

/** Lists of lights kept between changes that were missed, at most. A page that read the map before the oldest of these and never asked for its lights is told only of what is other than in `before`. */
const LISTS_SINCE_AT_MOST = 8;

/**
 * A map's lights missed twice, as one. Which of them a player is sent is not
 * known here, so each list they may have been sent since is kept, and not that
 * some light changed, which would have the pages of players who do not see it
 * sent the list they have.
 */
function bothLights(older: ReplacedLights | undefined, news: ReplacedLights | undefined): ReplacedLights | undefined {
  if (!older || !news) return older ?? news;
  if (older.unknown || news.unknown) return LIGHTS_UNKNOWN;
  const lists = [older.before];
  for (const list of [...(older.since ?? []), news.before, ...(news.since ?? [])]) {
    if (lists.every((kept) => lightListChangeReachesPlayers(kept, list))) lists.push(list);
  }
  return { before: older.before, since: lists.slice(1).slice(-LISTS_SINCE_AT_MOST) };
}

/** Whom a map is sent to where it was to go to `older` and to `news`. */
function bothAudiences(older: MapAudience | undefined, news: MapAudience | undefined): MapAudience | undefined {
  if (older === undefined || news === undefined || older === news) return older ?? news;
  if (typeof older !== 'string' && typeof news !== 'string') return bothTokenNews(older, news);
  const toGm = [older, news].some((audience) => (typeof audience === 'string' ? audience === 'everyone' : audience.gm));
  return toGm ? 'everyone' : 'players';
}

/** Whom two changes of a map's tokens are told to, as one. */
function bothTokenNews(older: TokenNews, news: TokenNews): TokenNews {
  return { gm: older.gm || news.gm, tokens: [...older.tokens, ...news.tokens], pages: new Set([...(older.pages ?? []), ...(news.pages ?? [])]) };
}

/**
 * How many bytes of what a map's pages have missed are kept: of one map, and
 * of every map together. A change's lights and tokens as they were are not
 * large, but a map can miss any number of changes, and there can be any number
 * of maps.
 */
export const UNTOLD_KEPT = { ofMap: 1_000_000, inAll: 4_000_000 };

const audienceTokens = ({ map }: MapNews): readonly TokenChanged[] => (typeof map === 'object' ? map.tokens : []);

/** The same news with nothing of what lights and tokens were: each page is sent its lights, and everyone the map, whether or not they are other to them. */
function withoutWhatWas(news: MapNews): MapNews {
  return { ...news, ...(news.lights && { lights: LIGHTS_UNKNOWN }), ...(audienceTokens(news).length > 0 && { map: 'everyone' }) };
}

/** Two pieces of news of one map, as one: whoever was to be told of either is. */
function bothNews(older: MapNews | undefined, news: MapNews): MapNews {
  if (!older) return news;
  return {
    drawings: news.drawings ?? older.drawings,
    explored: news.explored ?? older.explored,
    fog: older.fog === 'covered' ? 'covered' : news.fog ?? older.fog,
    walls: bothWalls(older.walls, news.walls),
    lights: bothLights(older.lights, news.lights),
    newRoles: [...new Set([...(older.newRoles ?? []), ...(news.newRoles ?? [])])],
    lightsAsked: [...new Set([...(older.lightsAsked ?? []), ...(news.lightsAsked ?? [])])],
    deleted: news.deleted ?? older.deleted,
    settings: older.settings === 'flags' ? 'flags' : news.settings ?? older.settings,
    map: bothAudiences(older.map, news.map),
    tokensMoved: [...new Set([...(older.tokensMoved ?? []), ...(news.tokensMoved ?? [])])],
    tokens: [...new Set([...(older.tokens ?? []), ...(news.tokens ?? [])])],
    only: older.only && news.only ? new Set([...older.only, ...news.only]) : undefined,
  };
}

/** What a map's pages have not been told, and when they are told next. */
interface UntoldNews {
  news: MapNews;
  /** How many bytes it keeps. */
  kept: number;
  /** How often it was tried on its own. */
  tries: number;
  due: number;
  waiting: WaitingWork;
}

/**
 * The news the pages of a map have missed, by the map's id, because it could
 * not be read or sent in its turn: one entry a map, however much it missed,
 * naming what to send and not holding it, so what is sent is always the map as
 * it is then, and so much of what it was before and no more (UNTOLD_KEPT). It goes with the next news of that map, in its place in the
 * order, so a map is never sent ahead of the fog that covers it, and is tried
 * on its own meanwhile, after 1 second, 2, 4 and so on to a minute. Dropped
 * once told, once the map is gone, and once nobody is connected to the
 * campaign: a page that connects reads the map itself.
 */
const untold = new Map<string, UntoldNews>();
/** `ms`: how long after it was missed the news is tried the first time. `atMostMs`: the longest between two tries. */
export const TELL_LATER = { ms: 1000, atMostMs: 60_000 };

/** The maps with news their pages have missed, for the tests. */
export function mapsWithUntoldNews(): string[] {
  return [...untold.keys()];
}

/** How many bytes all of it keeps. */
export const untoldKept = (): number => [...untold.values()].reduce((sum, { kept }) => sum + kept, 0);

/**
 * Keep news the pages of a map could not be told (MapTelling's `missed`). It
 * is tried a second later, or when what is kept already is, however many
 * changes are missed meanwhile. `ownTry` where it is that try which failed:
 * the next one comes later.
 */
export function keepNews(io: Server, campaignId: string, mapId: string, news: MapNews, ownTry = false): void {
  const held = untold.get(mapId);
  held?.waiting.cancel();
  const tries = (held?.tries ?? 0) + (ownTry ? 1 : 0);
  const next = Date.now() + Math.min(TELL_LATER.ms * 2 ** Math.min(tries, 10), TELL_LATER.atMostMs);
  const due = !ownTry && held && held.due > Date.now() ? held.due : next;
  untold.delete(mapId);
  const all = bothNews(held?.news, news);
  const isTooMuch = bytesHeld(all) > Math.min(UNTOLD_KEPT.ofMap, UNTOLD_KEPT.inAll - untoldKept());
  const kept = isTooMuch ? withoutWhatWas(all) : all;
  waitToTell(io, campaignId, mapId, { news: kept, kept: bytesHeld(kept), tries, due });
}

/**
 * Looks again within a second, whenever the next try is due, so a shutdown,
 * which disconnects every page first, is not kept waiting for it.
 */
function waitToTell(io: Server, campaignId: string, mapId: string, held: Omit<UntoldNews, 'waiting'>): void {
  const waiting = inBackgroundAfter('the pages told of a change of a map later', Math.max(0, Math.min(TELL_LATER.ms, held.due - Date.now())), async () => {
    const connected = await campaignSockets(io, campaignId).catch(() => null);
    if (untold.get(mapId)?.waiting !== waiting) return;
    if (connected?.length === 0) untold.delete(mapId);
    else if (Date.now() < held.due) waitToTell(io, campaignId, mapId, held);
    else await tellInMapTurn(mapId, { campaignId, tell: (turn) => tellMap(io, campaignId, mapId, turn, {}), missed: () => keepNews(io, campaignId, mapId, {}, true) });
  });
  untold.set(mapId, { ...held, waiting });
}

/** Drop what the pages of a map have missed, now that they were told `told`. What was kept since that was read is of a later change, and stays. */
function forgetNews(mapId: string, told: MapNews | undefined): void {
  const held = untold.get(mapId);
  if (!held || held.news !== told) return;
  held.waiting.cancel();
  untold.delete(mapId);
}

/** How a map's pages are told `news` of it (tellMap), and what is kept when they cannot be: the same news. */
export function tellingNews(io: Server, campaignId: string, mapId: string, news: MapNews): MapTelling {
  return { campaignId, tell: (turn) => tellMap(io, campaignId, mapId, turn, news), missed: () => keepNews(io, campaignId, mapId, news) };
}

/** Tell a map's pages `news` of it, in a turn of its own. A caller has therefore given back the map's turn before it calls this. */
export async function tellNews(io: Server, campaignId: string, mapId: string, news: MapNews): Promise<void> {
  await tellInMapTurn(mapId, tellingNews(io, campaignId, mapId, news));
}

/**
 * Whom a change of a map is told, for tellAsRead: every page of the campaign,
 * and one that joins as they are told `news` in a turn of its own, after what
 * waits for the map's turn already.
 */
export function pagesOf(io: Server, campaignId: string, mapId: string, news: MapNews): PagesTold<CampaignSocket> {
  const { only } = news;
  return {
    campaignId,
    pages: async () => {
      const members = await campaignSockets(io, campaignId);
      return only ? members.filter(({ id }) => only.has(id)) : members;
    },
    later: only ? undefined : (pages) => inBackground('a page told that joined while a map’s pages were', () => tellNews(io, campaignId, mapId, { ...news, only: pages })),
  };
}

/**
 * How those who may read a map are told of one change to it by the change's
 * own events, `sendFor` each reader's role (`_what` names the event they stand
 * for, which the list of events is read from). `orElse` is the news that says
 * the same: it is kept when they cannot be told, and told in place of the
 * events where they have missed something before this, since an event says how
 * to change what a page holds, which is then not what it was.
 */
export function tellingChange(io: Server, campaignId: string, mapId: string, _what: string, sendFor: SendForReader, orElse: MapNews): MapTelling {
  return tellingOr(io, campaignId, mapId, orElse, (turn) => tellAsRead(pagesOf(io, campaignId, mapId, orElse), async (members) => ({
    members,
    campaign: await prisma.campaign.findUnique({ where: { id: campaignId }, select: { currentMapId: true } }),
  }), ({ members, campaign }) => {
    turn.send(() => sendToReadersAmong(stillInCampaign(members, campaignId), mapId, campaign?.currentMapId ?? null, sendFor));
  }));
}

/**
 * tellingChange, for a change whose events carry what is as large as the map,
 * its fog or its whole list of walls: `columns` of the map are read as they are
 * told, and what each reader is sent is made of those.
 */
export function tellingAsStored<S extends Prisma.MapSelect>(
  io: Server, campaignId: string, mapId: string, columns: S, sendFor: (map: Prisma.MapGetPayload<{ select: S }>) => SendForReader, orElse: MapNews
): MapTelling {
  return tellingOr(io, campaignId, mapId, orElse, (turn) => tellAsRead(pagesOf(io, campaignId, mapId, orElse), async (members) => ({
    members,
    map: await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: columns }),
    campaign: await prisma.campaign.findUnique({ where: { id: campaignId }, select: { currentMapId: true } }),
  }), ({ members, map, campaign }) => {
    turn.send(() => (map ? sendToReadersAmong(stillInCampaign(members, campaignId), mapId, campaign?.currentMapId ?? null, sendFor(map)) : new Set()));
  }));
}

/** How a map's readers are told that its whole list of walls is another: as it is by then, each where their copy is not what `walls` says it was. `extra` is an operation id. */
export function tellingWallsReplaced(io: Server, campaignId: string, mapId: string, walls: ReplacedWalls, extra: Record<string, unknown> = {}): MapTelling {
  return tellingAsStored(io, campaignId, mapId, { wallSegments: true }, (map) => (role) => (
    wallsReplacedSentTo(role, mapId, walls.before, map.wallSegments, extra)
  ), { walls });
}

/** tellingChange, for a change whose events differ by more than the reader's role: `tell` reads and sends them itself. */
export function tellingOr(io: Server, campaignId: string, mapId: string, orElse: MapNews, tell: MapTelling['tell']): MapTelling {
  return {
    campaignId,
    tell: (turn) => (untold.has(mapId) ? tellMap(io, campaignId, mapId, turn, orElse) : tell(turn)),
    missed: () => keepNews(io, campaignId, mapId, orElse),
  };
}

/** Sends a change's own event to those of `members` it is for, from the map as it was read, and answers which, by their user ids. */
type OwnEvent = (members: readonly CampaignSocket[], map: MapRow) => ReadonlySet<string>;

/**
 * Tell a map's pages `asked` of it and what they have missed (untold), in the
 * one order they can take it in: the fog that covers it, its walls, its
 * lights, its drawings, its settings, fog switched on, the map or the tokens
 * that changed, and explored areas. `own` goes ahead of the map.
 *
 * Everything is read first, the map last, and then sent in one step, so a
 * read that fails leaves the pages with all of it or none, and nothing else of
 * the map is told in between; it is all read again where the table went to
 * another map or a player explored more of it meanwhile (tellAsRead). What
 * each player is sent is worked out between the two, one after another, while
 * the server sees to everybody else (MapTurn's workOut). No connection is held
 * for it.
 */
export async function tellMap(io: Server, campaignId: string, mapId: string, turn: MapTurn, asked: MapNews, own?: OwnEvent): Promise<void> {
  const missed = untold.get(mapId)?.news;
  const news = bothNews(missed, asked);
  const holds = news.explored ? [exploredOf(mapId)] : [];
  await tellAsRead({ ...pagesOf(io, campaignId, mapId, news), holds }, async (members, first) => {
    const read = await readForPages(members, campaignId, mapId, news);
    const { sent } = read;
    // Read again for what a player explored, it is worked out as it is sent: they do every second, and it would never go.
    if (sent && (first || !news.explored)) await workOutAhead(turn, members, campaignId, mapId, sent.currentMapId, (page) => workedOutFor(page, mapId, news, sent));
    return read;
  }, (read) => {
    turn.send(() => sendToPages(campaignId, mapId, news, read, own));
    forgetNews(mapId, missed);
  });
}

/** What tellMap sends `news` from. */
async function readForPages(members: CampaignSocket[], campaignId: string, mapId: string, news: MapNews) {
  const drawings = news.drawings ? await drawingsFor(mapId, 'GM') : [];
  const shown = new Set(members.map(asPage).map((page) => page.previewingMemoryOf ?? page.userId));
  const memories = !news.explored ? [] : await prisma.mapExploration.findMany({
    where: { mapId, userId: { in: [...shown].filter((id) => id !== undefined) } }, select: { userId: true, explored: true },
  });
  // map.changed puts every page onto the map it carries, so it only ever
  // carries the table's. Asked last, with the map, and with no wait from here
  // to the last send: the GM may have switched maps since the change, and it
  // would put the table back. Who is on the spirit plane is decided by the
  // same row, so by the tokens of the map that is sent.
  const row = await prisma.map.findUnique({ where: { id: mapId, campaignId }, include: { campaign: { select: PLANES_SELECT } } });
  return { members, drawings, memories, sent: row && sentOfMap(mapId, news, row) };
}

/**
 * What each member is sent of a map as its row was read, worked out once for
 * each: `whole` the map, `forChange` the map where `news` tells of its tokens
 * and null to anyone it changes nothing for, and its lights, now and as they were
 * before `news` of them.
 */
function sentOfMap(mapId: string, news: MapNews, { campaign, ...map }: MapRow & { campaign: Prisma.CampaignGetPayload<{ select: typeof PLANES_SELECT }> }) {
  const { currentMapId } = campaign;
  const seesSpirits = planesOn(map.tokens, campaign);
  const mapFor = (changed: readonly TokenChanged[] | null) => oncePerMemberInSteps(function* (role = 'PLAYER', userId) {
    const spiritVisible = role === 'GM' || seesSpirits(userId);
    const mapData = yield* (changed ? filterMapChange(map, role, spiritVisible, userId, changed) : filterMapData(map, role, spiritVisible, userId));
    return mapData && { mapId, mapData, spiritVisible };
  });
  /** Whom the map goes to: nobody, where the table is on another. */
  const audience = currentMapId === mapId ? news.map : undefined;
  const [whole, forChange] = [mapFor(null), mapFor(audience === undefined || typeof audience === 'string' ? null : audience.tokens)];
  // Where no token changed it goes to the pages named and nobody else, so what
  // the others see is not worked out.
  const nothing = Object.assign(() => null, { *ahead(): InSteps<void> { /* Nothing to work out. */ } });
  const isForPagesAlone = audience !== undefined && typeof audience !== 'string' && audience.tokens.length === 0;
  const lightsWere = news.lights?.unknown ? [] : [news.lights?.before, ...(news.lights?.since ?? [])].map((lights) => lightsOf(map, seesSpirits, lights));
  return {
    map, currentMapId, audience, whole,
    /** The map a page is sent with the news, or null. */
    mapOf: (page: { id: string; role?: string }) => {
      if (typeof audience !== 'string' && audience?.pages?.has(page.id)) return whole;
      return isForPagesAlone && page.role !== 'GM' ? nothing : forChange;
    },
    lightsNow: lightsOf(map, seesSpirits),
    /** The lights each member was sent before the news, one for each time they may have been: the first that of whoever was sent none since. */
    lightsWere,
    /** What to take a page to hold that was sent none: undefined where that depends on when it read the map, or is not known. */
    lightsBefore: (page: unknown) => {
      const [before, ...since] = lightsWere.map((were) => were(page));
      return before && since.every((lights) => sameLights(before, lights)) ? before : undefined;
    },
  };
}

/** Whether a page's member is one of these. */
const isAmong = (page: AuthenticatedSocket, members: readonly string[] | undefined): boolean => page.userId !== undefined && members?.includes(page.userId) === true;
/** Whether a page is sent the map's whole list of lights with `news`, whatever it holds. */
const isSentEveryLight = (page: AuthenticatedSocket, news: MapNews): boolean => isAmong(page, news.newRoles) || isAmong(page, news.lightsAsked);

/** The work of what sendToPages sends one page that is not the GM's, to be done ahead of it. */
function* workedOutFor(
  page: AuthenticatedSocket, mapId: string, news: MapNews, { map, currentMapId, audience, whole, mapOf, lightsNow, lightsWere, lightsBefore }: ReturnType<typeof sentOfMap>
): InSteps<void> {
  try {
    if (audience !== undefined) {
      yield* mapOf(page).ahead(page);
      if (mapOf(page)(page)) return;
    }
    const whatever = isSentEveryLight(page, news);
    if (!news.lights && !whatever) return;
    yield* lightsNow.ahead(page);
    const told = lightsToldTo(page, mapId);
    if (!whatever && !told) for (const were of lightsWere) yield* were.ahead(page);
    // On a lit map the map goes with lights that are others to them.
    const were = whatever ? undefined : told ?? lightsBefore(page);
    if (currentMapId === mapId && map.lightingEnabled && !(were && sameLights(were, lightsNow(page)))) yield* whole.ahead(page);
  } catch {
    // sendToPages comes to it again, says so, and sends the rest.
  }
}

/** Send a map's pages `news` of it from what was read. Waits for nothing. Returns whom anything was sent. */
function sendToPages(
  campaignId: string, mapId: string, news: MapNews,
  { members, drawings, memories, sent }: Awaited<ReturnType<typeof readForPages>>,
  own?: OwnEvent
): ToldTo {
  const here = stillInCampaign(members, campaignId);
  const told = new Set<string>();
  /** Where some of it failed, who had been sent it by then is not known. */
  let isKnown = true;
  const isTold = (userId: string | undefined) => { if (userId) told.add(userId); };
  const currentMapId = sent?.currentMapId ?? null;
  // Named as the event it sends, which the list of events is read from. One
  // that a stored value keeps from being worked out is left out: another try
  // would do no better, and the pages are still told the rest.
  const attempt = (what: string, send: () => void) => {
    try {
      send();
    } catch (error) {
      isKnown = false;
      logger.error('Part of what the pages are told of a map could not be worked out; the rest is sent', { err: error, event: what, mapId });
    }
  };
  const tellThoseAs = (what: string, members: readonly CampaignSocket[], sendFor: SendForReader) => attempt(what, () => {
    for (const userId of sendToReadersAmong(members, mapId, currentMapId, sendFor)) told.add(userId);
  });
  const tellMapReadersAs = (what: string, sendFor: SendForReader) => tellThoseAs(what, here, sendFor);
  if (!sent) {
    if (news.deleted) tellMapReadersAs('map.deleted', (role) => (role === 'GM' ? { event: 'map.deleted', data: { mapId } } : null));
    return isKnown ? told : 'everyone';
  }
  const { map, audience, whole, mapOf, lightsNow, lightsBefore } = sent;
  const onTable = currentMapId === mapId;

  // The map each page is sent, the last thing it is told, worked out before
  // anything is sent: a page's lights are those of the map it is sent.
  const maps = new Map<CampaignSocket, NonNullable<ReturnType<typeof whole>>>();
  for (const s of audience === undefined ? [] : here) {
    if (asPage(s).role === 'GM' && (typeof audience === 'string' ? audience === 'players' : !audience?.gm)) continue;
    attempt('map.changed', () => {
      const theirs = mapOf(asPage(s))(s);
      if (theirs) maps.set(s, theirs);
    });
  }

  // One stored before the size limits can be too large for fog.
  const tellFog = () => {
    if (!map.fogEnabled || !fogFits(map)) return;
    const fog = loadFogState(map, map.fogData);
    const cells = fogForPlayers(mapId, fog);
    tellMapReadersAs('fog:updated', (role) => (role === 'GM' ? { event: 'fog:updated', data: { mapId, fogState: fog } } : null));
    tellMapReadersAs('fog:cells', (role) => (role === 'GM' ? null : { event: 'fog:cells', data: cells }));
  };

  // A page takes its lights from their own events, and leaves those of the map
  // it is sent for the one it has open as they are. So with the map it is told
  // of a difference between its lights and the ones it now has. One that was
  // sent none yet asks for them itself.
  const tellLightsOfMap = () => {
    for (const s of here) {
      const page = asPage(s);
      if (!canReadMap(page.role, mapId, currentMapId)) continue;
      const whateverItHolds = isSentEveryLight(page, news);
      attempt('lights:replaced', () => {
        if (page.role === 'GM') {
          if (!lights && !whateverItHolds) return;
          emitNewestState(page, 'lights:replaced', { mapId, lights: readLights(map.lights) }, mapId);
          isTold(page.userId);
          return;
        }
        const withMap = maps.get(s);
        if (!lights && !whateverItHolds && !withMap) return;
        const has = withMap?.mapData.lights ?? lightsNow(s);
        if (!lights && !whateverItHolds && !lightsHeldBy(page, mapId)) {
          noteLights(page, mapId, has);
          return;
        }
        if (whateverItHolds) forgetLights(page);
        const were = lights && !whateverItHolds ? lightsToldTo(page, mapId) ?? lightsBefore(s) : undefined;
        if (tellLights(page, mapId, has, { had: () => were })) isTold(page.userId);
        else if (!lights || (were && sameLights(were, has))) return;
        // On a lit map its tokens are others too.
        if (!withMap && onTable && map.lightingEnabled) {
          const theirs = whole(s);
          if (theirs) maps.set(s, theirs);
        }
      });
    }
  };

  if (news.fog === 'covered') tellFog();
  // Open pages hold the walls and lights they loaded, and would go on drawing
  // them where they were, and send them back with their next bulk edit. They
  // are told as a bulk replace is, with no operation id, so the page that made
  // the change takes them too.
  const { walls, lights } = news;
  if (walls) tellMapReadersAs('walls:replaced', (role) => (
    walls.apart ? { event: 'walls:replaced', data: { mapId, segments: wallsSentTo(role, map.wallSegments) } } : wallsReplacedSentTo(role, mapId, walls.before, map.wallSegments)
  ));
  tellThoseAs('walls:replaced', here.filter((s) => isAmong(asPage(s), news.newRoles)), (role) => (
    { event: 'walls:replaced', data: { mapId, segments: wallsSentTo(role, map.wallSegments) } }
  ));
  // A page draws a lit map dark but for its lights. So it has them before the
  // word that dynamic lighting is on, and keeps them until the word that it is off.
  if (map.lightingEnabled) tellLightsOfMap();
  if (news.drawings) {
    tellMapReadersAs('drawings:state', (role) => ({
      event: 'drawings:state', data: { mapId, drawings: drawings.filter((d) => drawingSentTo(role, d)) } satisfies DrawingsStateBroadcast,
    }));
  }
  // The table has what the map is drawn from in map.changed, which is never
  // sent for another map: that one's columns are the GM's alone, as it is.
  if (news.settings) {
    const { lightingEnabled, fogEnabled, globalIllumination, explorationEnabled, updatedAt } = map;
    const flags = { mapId, lightingEnabled, fogEnabled, globalIllumination, explorationEnabled };
    tellMapReadersAs('map:settings:updated', (role) => {
      if (role === 'GM' && !onTable) return { event: 'map:settings:updated', data: preparedMapSettings(mapId, map) };
      if (news.settings !== 'flags') return null;
      // The GM's with when it was changed: a page's own older answer is known
      // by it, and a change of the explored areas flag alone sends no map that
      // would say so. It is the GM's alone (MAP_FIELDS_FOR_THE_GM).
      return { event: 'map:settings:updated', data: role === 'GM' ? { ...flags, updatedAt } : flags };
    });
  }
  if (!map.lightingEnabled) tellLightsOfMap();
  if (news.fog === 'shown') tellFog();
  for (const userId of own?.(here, map) ?? []) told.add(userId);
  for (const [s, theirs] of maps) {
    attempt('map.changed', () => {
      s.emit('map.changed', theirs);
      const page = asPage(s);
      isTold(page.userId);
      if (page.userId) noteTokensGiven(page.userId);
    });
  }
  if (!onTable) {
    const tokens = new Map(readTokens(map.tokens).map((token) => [token.id, token]));
    // A page that holds the token takes the one it is sent in its place.
    const changed = news.tokens ?? [];
    const moved = (news.tokensMoved ?? []).filter((id) => !changed.includes(id));
    tellMapReadersAs('token.moved', () => moved.flatMap((id) => tokens.get(id) ?? []).map(({ id: tokenId, position: { x, y } }) => (
      { event: 'token.moved', data: { tokenId, mapId, x, y, movedBy: null } }
    )));
    tellMapReadersAs('token:appeared', () => changed.flatMap((id) => tokens.get(id) ?? []).map((token) => ({ event: 'token:appeared', data: { token, mapId } })));
    tellMapReadersAs('token:disappeared', () => changed.filter((id) => !tokens.has(id)).map((tokenId) => ({ event: 'token:disappeared', data: { tokenId, mapId } })));
  }
  if (news.explored) {
    toldApart(exploredOf(mapId));
    tellMapReadersAs('exploration:state', () => ({ event: 'exploration:state', data: { mapId, userId: null, cells: [] } }));
    if (map.explorationEnabled && fogFits(map)) {
      for (const { userId, explored } of memories) {
        attempt('exploration:state', () => sendMemoryTo(here, mapId, currentMapId, userId, revealedCellIndices(loadFogState(map, explored))));
      }
    }
  }
  return isKnown ? told : 'everyone';
}

/**
 * Whom a change of some of a map's tokens is told to: a member to whom one of
 * `tokens` is not what it was (filterMapChange), the GM unless they were told
 * already, and `pages`, the connections whose pages a drag may have left the
 * token on. A token changed twice is named twice, as it was before each.
 */
export interface TokenNews { gm: boolean; tokens: readonly TokenChanged[]; pages?: ReadonlySet<string> }

/** Whom a map is sent to: everyone at its table, everyone but the GM, or whoever a change of its tokens is told to. */
export type MapAudience = 'everyone' | 'players' | TokenNews;

/**
 * Send every connected member the map as they are allowed to see it: the GM
 * everything, each player only what their role, plane and sight permit. One
 * resync path for a map switch, a spirit-realm crossing, a lighting or
 * Global Illumination change, and a light, wall or door change on a lit map,
 * so a player is never left holding a token the server would no longer send
 * them, or missing one it now would. `players` leaves out the GM, who is
 * sent everything whatever the light; TokenNews is for a change that only those
 * who are sent one of its tokens are to hear of (tokenNews). Only the table's
 * map is sent.
 *
 * It sends the map as it stands, read and sent in the map's turn (tellNews),
 * after everything an edit ahead of it had to tell, so no page is sent an
 * older map, or this one before the fog that covers it. It never fails: a map
 * that cannot be read now is sent later.
 */
export async function broadcastMapData(
  io: Server,
  campaignId: string,
  mapId: string,
  audience: MapAudience = 'everyone'
): Promise<void> {
  // Most changes of a map the table is not on end here, waiting for nobody.
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { currentMapId: true } }).catch(() => null);
  if (campaign && campaign.currentMapId !== mapId) return;
  await tellNews(io, campaignId, mapId, { map: audience });
}
