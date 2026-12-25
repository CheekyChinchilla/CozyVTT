// ============================================
// WebSocket shared state & helpers
//
// Extracted from the former events.ts monolith so the
// per-domain handler modules can share the rate limiters, fog helpers,
// and the Token shape. Behaviour is unchanged — this is a verbatim lift.
// ============================================

import type { FogState, FogOperation } from '../types/walls';
import type { Server } from 'socket.io';
import type { AuthenticatedSocket } from './auth';
import type { SocketAck } from './ack';
import { getSpiritVisibilityBatch, filterMapData, lightsReplacedSentTo, wallsReplacedSentTo } from '../utils/spirit-layer';
import { readFog, readTokens } from '../utils/prisma-json';
import { drawingSentTo } from '../utils/drawingRules';
import { tellTwice } from '../utils/tellTwice';
import { drawingsFor, type DrawingsStateBroadcast } from '../services/mapDrawings';
import { campaignSockets, sendToReadersAmong, stillInCampaign, type SendForReader } from './utils';
import { prisma } from '../config/database';
import { canReadMap } from '../services/permissions';
import logger from '../utils/logger';
import { inBackgroundAfter, type WaitingWork } from '../utils/backgroundWork';
import { MAP_LIMITS, MAX_FOG_CELLS } from '../validators/maps';
import { emitNewestState } from './outgoingQueue';
import { inMapTurn } from '../utils/mapTokens';
import { preparedMapSettings } from './mapNews';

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
   * @returns true if within limit, false if exceeded
   */
  check(userId: string, limit: number, windowMs: number): boolean {
    return this.checkAll(userId, [{ limit, windowMs }]);
  }

  /**
   * Whether one more event fits every window at once, counting it if so. A
   * refused event is not counted, so a flood does not push the allowance
   * further away.
   */
  checkAll(key: string, windows: readonly CeilingWindow[]): boolean {
    const now = Date.now();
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
export class FogTooLargeError extends Error {
  constructor(width: number, height: number) {
    super(
      `This map is too big for fog of war and explored areas: it is ${width} by ${height} squares, ` +
      `and they work on maps of up to ${MAX_FOG_CELLS.toLocaleString('en-US')} squares ` +
      `(${MAP_LIMITS.maxSide} by ${MAP_LIMITS.maxSide}). ` +
      `Make the map smaller in Edit Map to use them.`
    );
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
  if (
    !stored
    || stored.fogCols !== expected.fogCols
    || stored.fogRows !== expected.fogRows
    || stored.revealed.length !== expected.revealed.length
  ) {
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
export function sendFogTo(socket: Pick<AuthenticatedSocket, 'id' | 'role' | 'emit'>, mapId: string, fog: FogState): void {
  if (socket.role === 'GM') emitNewestState(socket, 'fog:updated', { mapId, fogState: fog }, mapId);
  else emitNewestState(socket, 'fog:cells', fogForPlayers(mapId, fog), mapId);
}

/**
 * Send a map's fog to every socket in the campaign, by role: the GM gets the
 * full grid, everyone else their revealed cells. The socket handler and the
 * REST route both go through this, so a reveal reaches the table the same
 * way whichever path made it. Called in the map's turn, by the operation that
 * wrote `fog`. Where the pages have not been told of an edit (untold), its
 * squares are not the ones they would draw it by, so they are told of both.
 */
export async function broadcastFogState(io: Server, campaignId: string, mapId: string, fog: FogState): Promise<void> {
  if (untold.has(mapId)) {
    await tellMap(io, campaignId, mapId, { fog: 'shown' });
    return;
  }
  // A prepared map's fog is the GM's until they switch to it (canReadMap).
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { currentMapId: true } });
  const sockets = await campaignSockets(io, campaignId);
  for (const s of sockets) {
    const member = s as unknown as AuthenticatedSocket;
    if (canReadMap(member.role, mapId, campaign?.currentMapId)) sendFogTo(member, mapId, fog);
  }
}

/**
 * Send a user's explored memory to those who show it: that user's own
 * sockets in the campaign, so a second tab stays in step, and the GM sockets
 * whose Player Preview is on that user (previewingMemoryOf), so the preview
 * follows the memory as it grows. Each send is the whole memory, a few times
 * a second while a player moves, so a GM socket not previewing them is not
 * sent it. Nobody else: one player's memory is never another's to see.
 */
export async function broadcastExplorationState(
  io: Server,
  campaignId: string,
  mapId: string,
  userId: string,
  cells: number[]
): Promise<void> {
  const sockets = await campaignSockets(io, campaignId);
  // The user's own screens only for a map they may read: a write queued
  // while the table was on this map can land after it has left.
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { currentMapId: true } });
  for (const s of sockets) {
    const member = s as unknown as AuthenticatedSocket;
    const own = member.userId === userId && canReadMap(member.role, mapId, campaign?.currentMapId);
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

/** What a map's pages are told of a change to it, by tellMap. Each part is sent as the map stands. */
export interface MapNews {
  /**
   * Its whole fog. `covered` where it has started again: players would be
   * shown what the GM has not revealed by the squares they still hold, so it
   * goes before anything else. `shown` where it was switched on, after the
   * flag that says so.
   */
  fog?: 'covered' | 'shown';
  /** Its whole list of walls, which was `before` when the pages were last told: who holds the same list still is told nothing. */
  walls?: { before: unknown };
  /** Its whole list of lights, as `walls`. */
  lights?: { before: unknown };
  /** Its drawings. */
  drawings?: true;
  /** What it is drawn from, to the GM where the table is not on it; `flags` tells everyone its four flags too. */
  settings?: 'columns' | 'flags';
  /** The map itself, where the table is on it. `players` leaves out the GM. */
  map?: 'everyone' | 'players';
  /** Tokens that stand elsewhere, told to the GM one by one where the table is not on the map. */
  tokensMoved?: readonly string[];
  /** What follows once the pages have all of the above. */
  afterwards?: () => Promise<void>;
}

/**
 * What the pages of a map have not been told, by its id, because every try
 * failed. It goes with the next news of the map, in its place in the order,
 * so a map is never sent ahead of the fog that covers it.
 */
const untold = new Map<string, MapNews>();

/** Two pieces of news of one map, as one: whoever was to be told of either is. */
function bothNews(older: MapNews | undefined, news: MapNews): MapNews {
  if (!older) return news;
  return {
    drawings: news.drawings ?? older.drawings,
    afterwards: news.afterwards ?? older.afterwards,
    fog: older.fog === 'covered' ? 'covered' : news.fog ?? older.fog,
    walls: older.walls ?? news.walls,
    lights: older.lights ?? news.lights,
    settings: older.settings === 'flags' ? 'flags' : news.settings ?? older.settings,
    map: older.map === 'everyone' ? 'everyone' : news.map ?? older.map,
    tokensMoved: [...new Set([...(older.tokensMoved ?? []), ...(news.tokensMoved ?? [])])],
  };
}

/**
 * Tell a map's pages `news` of it, in the one order they can take it in: the
 * fog that covers it, its walls, its lights, its drawings, its settings, fog
 * switched on, the map or the tokens that moved, and what follows. Called in
 * the map's turn (withMapsLocked's `tell`, inMapTurn), so nothing else of the
 * map is told in between.
 *
 * Everything is read first and then sent in one step, so a read that fails
 * leaves the pages with all of it or none; what was to be told is kept
 * (untold), and goes with the next news of the map. No connection is held
 * while each player's sight is worked out. Answers whether the map itself was
 * sent: only the table's is.
 */
export async function tellMap(io: Server, campaignId: string, mapId: string, news: MapNews): Promise<boolean> {
  const all = bothNews(untold.get(mapId), news);
  untold.set(mapId, all);
  const members = await campaignSockets(io, campaignId);
  const visibility = all.map === undefined ? null : await getSpiritVisibilityBatch(
    campaignId,
    members.map((s) => (s as unknown as AuthenticatedSocket).userId).filter((id): id is string => !!id)
  );
  const drawings = all.drawings ? await drawingsFor(mapId, 'GM') : [];
  // map.changed puts every page onto the map it carries, so it only ever
  // carries the table's. Asked last, with the map, and with no wait from here
  // to the last send: the GM may have switched maps since the change, and it
  // would put the table back.
  const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, include: { campaign: { select: { currentMapId: true } } } });
  if (!map) {
    untold.delete(mapId);
    return false;
  }
  const { campaign: { currentMapId } } = map;
  const onTable = currentMapId === mapId;
  const here = stillInCampaign(members, campaignId);
  // Named as the event it sends, which the list of events is read from.
  const tellMapReadersAs = (_what: string, sendFor: SendForReader) => sendToReadersAmong(here, mapId, currentMapId, sendFor);

  // One stored before the size limits can be too large for fog.
  const tellFog = () => {
    if (!map.fogEnabled || !fogFits(map)) return;
    const fog = loadFogState(map, map.fogData);
    const cells = fogForPlayers(mapId, fog);
    tellMapReadersAs('fog:updated', (role) => (role === 'GM' ? { event: 'fog:updated', data: { mapId, fogState: fog } } : null));
    tellMapReadersAs('fog:cells', (role) => (role === 'GM' ? null : { event: 'fog:cells', data: cells }));
  };

  if (all.fog === 'covered') tellFog();
  // Open pages hold the walls and lights they loaded, and would go on drawing
  // them where they were, and send them back with their next bulk edit. They
  // are told as a bulk replace is, with no operation id, so the page that made
  // the change takes them too.
  const { walls, lights } = all;
  if (walls) tellMapReadersAs('walls:replaced', (role) => wallsReplacedSentTo(role, mapId, walls.before, map.wallSegments));
  if (lights) tellMapReadersAs('lights:replaced', (role) => lightsReplacedSentTo(role, mapId, lights.before, map.lights));
  if (all.drawings) {
    tellMapReadersAs('drawings:state', (role) => ({
      event: 'drawings:state', data: { mapId, drawings: drawings.filter((d) => drawingSentTo(role, d)) } satisfies DrawingsStateBroadcast,
    }));
  }
  // The table has what the map is drawn from in map.changed, which is never
  // sent for another map: that one's columns are the GM's alone, as it is.
  if (all.settings) {
    // With when it was changed: a page's own older answer is known by it, and
    // a change of the fog or explored areas flag alone sends no map that would say so.
    const { lightingEnabled, fogEnabled, globalIllumination, explorationEnabled, updatedAt } = map;
    const flags = { mapId, lightingEnabled, fogEnabled, globalIllumination, explorationEnabled, updatedAt };
    tellMapReadersAs('map:settings:updated', (role) => {
      if (role === 'GM' && !onTable) return { event: 'map:settings:updated', data: preparedMapSettings(mapId, map) };
      return all.settings === 'flags' ? { event: 'map:settings:updated', data: flags } : null;
    });
  }
  if (all.fog === 'shown') tellFog();
  const mapSent = onTable && visibility !== null;
  if (mapSent) {
    for (const s of here) {
      const member = s as unknown as AuthenticatedSocket;
      if (all.map === 'players' && member.role === 'GM') continue;
      const spiritVisible = member.role === 'GM' ? true : member.userId ? (visibility.get(member.userId) ?? false) : false;
      const mapData = filterMapData(map, member.role || 'PLAYER', spiritVisible, member.userId);
      s.emit('map.changed', { mapId, mapData, spiritVisible });
    }
  } else if (!onTable && all.tokensMoved?.length) {
    const moved = new Set(all.tokensMoved);
    const placed = readTokens(map.tokens).filter((token) => moved.has(token.id));
    tellMapReadersAs('token.moved', () => placed.map(({ id: tokenId, position: { x, y } }) => (
      { event: 'token.moved', data: { tokenId, mapId, x, y, movedBy: null } }
    )));
  }
  untold.delete(mapId);
  await all.afterwards?.();
  return mapSent;
}

/**
 * Send every connected member the map as they are allowed to see it: the GM
 * everything, each player only what their role, plane and sight permit. One
 * resync path for a map switch, a spirit-realm crossing, a lighting or
 * Global Illumination change, and a light, wall or door change on a lit map,
 * so a player is never left holding a token the server would no longer send
 * them, or missing one it now would. `players` leaves out the GM, who is
 * sent everything whatever the light. Answers whether the map was sent: only
 * the table's is.
 *
 * It sends the map as it stands, read and sent in the map's turn (tellMap),
 * after everything an edit ahead of it had to tell, so no page is sent an
 * older map, or this one before the fog that covers it. A caller has
 * therefore given back the map's turn before it calls this. A failed read is
 * tried once more (tellTwice).
 */
export async function broadcastMapData(
  io: Server,
  campaignId: string,
  mapId: string,
  audience: 'everyone' | 'players' = 'everyone'
): Promise<boolean> {
  return tellTwice(async () => {
    // Most changes of a map the table is not on end here, waiting for nobody.
    const campaign = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { currentMapId: true } });
    return campaign?.currentMapId === mapId && inMapTurn(mapId, () => tellMap(io, campaignId, mapId, { map: audience }));
  });
}

/**
 * On a lit map, which tokens a player is sent depends on the lights, walls
 * and doors. After any of them changes, players are sent the map again as
 * they can now see it: a creature a new light shows, or a door opens onto,
 * appears at once, and one whose light goes out leaves their browser. Only
 * for the map the table is on, since players are sent no other.
 *
 * Callers ask for it only after a change to the walls or lights players are
 * sent (wallChangeReachesPlayers, lightReachesPlayers and the like in
 * utils/spirit-layer.ts). A closed door locked or unlocked, or a light that
 * is off and stays off, changes nothing a player can see, and the map
 * arriving would tell them that something had just changed.
 *
 * Changes come in bursts (a wall drawn as two segments, a replace after a
 * drag), so one re-send per map follows the last change of a burst by
 * SIGHT_RESEND_MS. Best-effort: the change is saved by then, so a failure is
 * logged and nothing else.
 */
const SIGHT_RESEND_MS = 150;
const pendingSightResends = new Map<string, WaitingWork>();

export function resendSightAfterChange(io: Server, campaignId: string, mapId: string): void {
  const key = `${campaignId}:${mapId}`;
  pendingSightResends.get(key)?.cancel();
  pendingSightResends.set(key, inBackgroundAfter('sight re-sent after a light or wall change', SIGHT_RESEND_MS, async () => {
    pendingSightResends.delete(key);
    try {
      const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: { lightingEnabled: true } });
      if (map?.lightingEnabled) await broadcastMapData(io, campaignId, mapId, 'players');
    } catch (err) {
      logger.warn('Players not sent their sight after a light or wall change; the change stands', { err, mapId });
    }
  }));
}
