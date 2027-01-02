// ============================================
// Explored memory handlers: exploration:reveal / exploration:request /
// exploration:reset
//
// What each player has seen of a map, kept per user so the client can grey
// it in when it is out of sight. Stored in the FogState shape, so the fog
// helpers apply unchanged and a grid resize forgets it exactly as it forgets
// fog.
//
// The server NEVER reads MapExploration when deciding which tokens to send:
// exploration only greys in map artwork every client already holds. A forged
// reveal can therefore show a player nothing they were not already given.
// See tokensAndLightsSentTo.
// ============================================

import { Server } from 'socket.io';
import type { Prisma } from '@prisma/client';
import { AuthenticatedSocket } from '../auth';
import { prisma } from '../../config/database';
import { ExplorationRevealSchema, isOfMapAsItIs, type DrawnMap } from '../../validators/walls';
import { MAX_EXPLORATION_REPORT_CELLS, MAX_FOG_CELLS } from '../../validators/mapLimits';
import type { FogState } from '../../types/walls';
import logger from '../../utils/logger';
import { exploredOf, sendAsRead } from '../readAgain';
import { explorationRevealLimiter, limiterKey, stateRequestAllowed, toldNotMade, withinCeiling, loadFogState, applyWsFogOperation, revealedCellIndices, broadcastExplorationState, fogFits, FogTooLargeError, tellNews } from '../shared';
import { emitNewestState } from '../outgoingQueue';
import { toJson } from '../../utils/prisma-json';
import { canReadMap } from '../../services/permissions';
import { roleIn, roleSince, sentOn, type MapMember } from '../mapAccess';
import { changeThatWaits, LIVE_CHANGE } from '../../services/changeThatWaits';
import { notMade } from '../../utils/refused';
import { gmEventRefusal, holdToGm } from '../../services/gmNow';
import { inBackgroundAfter, type WaitingWork } from '../../utils/backgroundWork';
import { isOfADatabaseReplaced } from '../../utils/whoseWork';
import { firstIssueMessage } from '../../validators/issueMessages';
import { failedTo } from '../../utils/failedTo';

const MAP_SELECT = {
  campaignId: true, explorationEnabled: true, width: true, height: true, gridSize: true,
  imageCellSize: true, imageOffsetX: true, imageOffsetY: true,
  campaign: { select: { currentMapId: true } },
} as const;

/**
 * The reports one sight of the largest map is sent in: a page reports what
 * its sight covers in parts of at most MAX_EXPLORATION_REPORT_CELLS.
 */
const REPORTS_PER_SIGHT = Math.ceil(MAX_FOG_CELLS / MAX_EXPLORATION_REPORT_CELLS);

/**
 * Reports a second, per user, all their tabs together. A page reports at
 * most every 300 ms per tab, a sight of the largest map in REPORTS_PER_SIGHT
 * parts (13), so this is five times one tab's first sight of it: four tabs
 * or devices of one player seeing it at once send 52, and a few more with
 * their next reports. A dropped report's cells are never remembered, since
 * the page does not send them again.
 */
export const REVEALS_PER_SECOND = 5 * REPORTS_PER_SIGHT;

/** At most one write of a player's memory of a map in this long. */
const REVEAL_WRITE_MS = 1000;

/** Whoever reported a cell, and the sign-in they did it under, which a player's browsers each have their own of. */
interface Reporter {
  sender: MapMember;
  session: string | undefined;
}

/** Cells, each with its newest reporter. */
type ReportedCells = Map<number, Reporter>;

/**
 * Cells reported and not yet written, per map and user. Each report used to
 * read and rewrite the whole memory, a boolean per grid cell; now the cells
 * of the reports that arrive within a second are written together.
 */
interface QueuedReveal {
  io: Server;
  campaignId: string;
  mapId: string;
  userId: string;
  cells: ReportedCells;
  lastWrite: number;
  /** The map the cells were seen on: they name other places of another. */
  seenOn: DrawnMap;
  timer: WaitingWork | null;
  /** The cells of the write under way, which are no longer among `cells`. */
  writing: ReportedCells | null;
  /** How many times the map's memory was forgotten since this was made: a write under way then writes nothing. */
  forgotten: number;
}
const queuedReveals = new Map<string, QueuedReveal>();

/** Not of cells that were seen in a database a restore has replaced since: their write is refused in the restored one, and would be tried again each second. */
function queueReveal(io: Server, campaignId: string, mapId: string, userId: string, cells: Iterable<readonly [cell: number, by: Reporter]>, seenOn: DrawnMap): void {
  if (isOfADatabaseReplaced()) return;
  const key = `${mapId}:${userId}`;
  let queued = queuedReveals.get(key);
  if (!queued) {
    queued = { io, campaignId, mapId, userId, cells: new Map(), lastWrite: 0, seenOn, timer: null, writing: null, forgotten: 0 };
    queuedReveals.set(key, queued);
  }
  if (!isOfMapAsItIs(queued.seenOn, seenOn)) queued.cells.clear();
  queued.seenOn = seenOn;
  for (const [cell, by] of cells) queued.cells.set(cell, by);
  scheduleRevealWrite(io, key, queued);
}

function scheduleRevealWrite(io: Server, key: string, queued: QueuedReveal): void {
  if (queued.timer || queued.writing || queued.cells.size === 0) return;
  const wait = Math.max(0, queued.lastWrite + REVEAL_WRITE_MS - Date.now());
  queued.timer = inBackgroundAfter('explored ground written', wait, () => writeQueuedReveal(io, key, queued));
}

/** The cells whose reporters are signed in still, which each session is asked of once. */
async function ofSignedIn(tx: Prisma.TransactionClient, reported: ReportedCells): Promise<number[]> {
  const signedIn = new Map<string | undefined, boolean>();
  for (const { session, sender } of reported.values()) {
    if (!signedIn.has(session)) signedIn.set(session, sender.isSignedIn === null || await sender.isSignedIn(tx));
  }
  return [...reported].flatMap(([cell, { session }]) => (signedIn.get(session) ? [cell] : []));
}

async function writeQueuedReveal(io: Server, key: string, queued: QueuedReveal): Promise<void> {
  queued.timer = null;
  queued.lastWrite = Date.now();
  const reported = queued.cells;
  queued.writing = reported;
  queued.cells = new Map();
  const { campaignId, mapId, userId, forgotten, seenOn } = queued;
  const isForgotten = () => queued.forgotten !== forgotten;
  try {
    // Read again: memory can be turned off, or the map moved or resized past
    // what memory can hold, within the second.
    const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: MAP_SELECT });
    if (!map || !map.explorationEnabled || !fogFits(map) || !isOfMapAsItIs(seenOn, map)) return;
    // Cells already remembered, which is what the page reports most of the
    // time it moves about known ground, are not worth a lock or a write.
    const held = await prisma.mapExploration.findUnique({ where: { mapId_userId: { mapId, userId } }, select: { explored: true } });
    const known = loadFogState(map, held?.explored);
    if ([...reported.keys()].every((cell) => cell >= known.revealed.length || known.revealed[cell])) return;
    // One writer per (map, user) at a time. Two tabs, or two reports in
    // flight, would each read the row and write back only their own cells;
    // the lock is released when the transaction ends.
    const cellsNow = await changeThatWaits(userId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}), hashtext(${userId}))`;
      if (isForgotten()) return null;
      // An edit that moves the squares holds this lock until it is saved.
      const drawn = await tx.map.findUnique({ where: { id: mapId }, select: MAP_SELECT });
      if (!drawn || !isOfMapAsItIs(seenOn, drawn)) return null;
      // The write has waited its second, and for that lock.
      const cells = await ofSignedIn(tx, reported);
      const row = await tx.mapExploration.findUnique({
        where: { mapId_userId: { mapId, userId } },
        select: { explored: true },
      });
      const explored: FogState = loadFogState(map, row?.explored);
      const before = revealedCellIndices(explored).length;
      applyWsFogOperation(explored, { op: 'reveal', cells });
      const after = revealedCellIndices(explored);
      // Nothing new: nothing to write, and nobody's memory to resend.
      if (after.length === before) return null;
      await tx.mapExploration.upsert({
        where: { mapId_userId: { mapId, userId } },
        create: { mapId, userId, explored: toJson(explored) },
        update: { explored: toJson(explored) },
      });
      return after;
    }, LIVE_CHANGE);
    if (cellsNow) await broadcastExplorationState(io, campaignId, mapId, userId, cellsNow, () => !isForgotten());
  } catch (error) {
    // It waited too long for the memory's row, or too many wait: what was seen is written with the next report, or a second from now.
    // Not of a map that has another shape by then: the squares are numbered by it. Nor of a database that was replaced (queueReveal).
    if (notMade(error) === null) logger.error('exploration:reveal failed', { err: error });
    else if (!isForgotten() && !isOfADatabaseReplaced() && isOfMapAsItIs(queued.seenOn, seenOn)) {
      // One reported again meanwhile has its newer reporter.
      for (const [cell, by] of reported) if (!queued.cells.has(cell)) queued.cells.set(cell, by);
    }
  } finally {
    queued.writing = null;
    if (queued.cells.size > 0) {
      scheduleRevealWrite(io, key, queued);
    } else {
      // Kept a second after its write, so the next report still waits its turn.
      setTimeout(() => {
        const idle = queuedReveals.get(key) === queued && !queued.timer && !queued.writing && queued.cells.size === 0;
        if (idle) queuedReveals.delete(key);
      }, REVEAL_WRITE_MS).unref?.();
    }
  }
}

/**
 * Drop what is waiting to be written for a map whose memory is being deleted,
 * and what a write under way holds of it. Answers what puts it back, for a
 * deletion that was undone.
 */
function forgetQueuedReveals(mapId: string): () => void {
  const dropped: Array<Pick<QueuedReveal, 'io' | 'campaignId' | 'userId' | 'seenOn' | 'cells'>> = [];
  for (const [key, queued] of queuedReveals) {
    if (queued.mapId !== mapId) continue;
    const { io, campaignId, userId, seenOn } = queued;
    dropped.push({ io, campaignId, userId, seenOn, cells: new Map([...(queued.writing ?? []), ...queued.cells]) });
    queued.timer?.cancel();
    queued.timer = null;
    queued.cells.clear();
    queued.forgotten += 1;
    if (!queued.writing) queuedReveals.delete(key);
  }
  return () => {
    for (const { io, campaignId, userId, seenOn, cells } of dropped) {
      // What was seen since is of the map as it is by now.
      const since = queuedReveals.get(`${mapId}:${userId}`);
      if (cells.size > 0 && (!since || isOfMapAsItIs(since.seenOn, seenOn))) queueReveal(io, campaignId, mapId, userId, cells, seenOn);
    }
  };
}

/**
 * Drop what is waiting to be written for every map; for a restore, which has
 * replaced the database it was seen in. Its write is refused there, and would
 * be tried again each second, with all that its player sees after that.
 */
export function forgetUnwrittenReveals(): void {
  for (const queued of queuedReveals.values()) {
    queued.timer?.cancel();
    queued.timer = null;
    queued.cells.clear();
    queued.forgotten += 1;
  }
  queuedReveals.clear();
}

/**
 * Delete what every player has explored of a map. Each player's memory goes
 * under that player's lock, the one a write of it holds: a write that had
 * read the old row before the delete wrote it back after, and the player kept
 * what was cleared. A player whose first memory of the map is being written
 * has no row yet, so theirs is waited for too. In a fixed order, so two of
 * these cannot wait on each other. What is reported and not yet written goes
 * with it, at once, so a write that waits for the lock writes nothing; a
 * caller whose transaction then fails calls the answer, which puts it back.
 */
export async function deleteExplored(tx: Prisma.TransactionClient, mapId: string): Promise<() => void> {
  const putBack = forgetQueuedReveals(mapId);
  try {
    const rows = await tx.mapExploration.findMany({ where: { mapId }, select: { userId: true } });
    const beingWritten = [...queuedReveals.values()].filter((queued) => queued.mapId === mapId && queued.writing);
    for (const userId of [...new Set([...rows, ...beingWritten].map((held) => held.userId))].sort()) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}), hashtext(${userId}))`;
    }
    await tx.mapExploration.deleteMany({ where: { mapId } });
  } catch (error) {
    putBack();
    throw error;
  }
  return putBack;
}

/**
 * deleteExplored in a change of its own by `sender`, which waits for the
 * reports being written (changeThatWaits), and is undone where `isWanted` says
 * no, or throws, by the time it would be saved. It is asked before anything is
 * forgotten too. It has as long as an event's change (LIVE_CHANGE), which is
 * within what a map's turn is given for telling its pages (MAP_TURN_LIMITS).
 */
export async function deleteExploredNow(
  sender: string | undefined,
  mapId: string,
  isWanted: (tx: Prisma.TransactionClient) => boolean | Promise<boolean> = () => true,
): Promise<void> {
  const askWanted = async (tx: Prisma.TransactionClient) => {
    if (!(await isWanted(tx))) throw new Error('The explored areas are no longer to be deleted');
  };
  let putBack: (() => void) | undefined;
  try {
    await changeThatWaits(sender, async (tx) => {
      // What an attempt that was undone had forgotten.
      putBack?.();
      putBack = undefined;
      await askWanted(tx);
      putBack = await deleteExplored(tx, mapId);
      await askWanted(tx);
    }, LIVE_CHANGE);
  } catch (error) {
    putBack?.();
    throw error;
  }
}

const RESET_GM_ONLY = 'Only GMs can reset explored areas';

export function registerExplorationHandlers(io: Server, socket: AuthenticatedSocket): void {
  /**
   * exploration:reveal — a player's vision covered these cells; remember them (a GM names a player with userId to record theirs).
   * Any member; the GM only for a player. Throttled to REVEALS_PER_SECOND per user; over-limit reveals are dropped.
   * Written at most once a second per map and user (queueReveal).
   * A GM may name another member and write that player's memory: Player
   * Preview records what the previewed token has seen, so a table the GM
   * drives alone still accrues it. The user's whole memory is then sent to
   * their own sockets and to the GM sockets previewing them, so a preview
   * follows it live (broadcastExplorationState).
   */
  socket.on('exploration:reveal', async (data: unknown) => {
    try {
      if (!socket.campaignId || !socket.userId) return;
      if (!explorationRevealLimiter.check(limiterKey(socket), REVEALS_PER_SECOND, 1000)) return;

      const parsed = ExplorationRevealSchema.safeParse(data);
      if (!parsed.success) {
        socket.emit('error', { message: firstIssueMessage(parsed.error, 'Invalid exploration data') });
        return;
      }
      const { mapId, cells, userId: named, ...seen } = parsed.data;
      const { campaignId, userId: senderId, role } = socket;
      const sender = sentOn(socket, { campaignId, role });
      const isGM = role === 'GM';
      // The page reports as the GM only for the player Player Preview shows,
      // so a report of the GM's own memory comes from no page; each would
      // write, and send back, the whole map's memory. Dropped without an
      // answer, before anything is read.
      if (isGM && (named === undefined || named === senderId)) return;

      // A prepared map is the GM's until they switch to it, for writes as
      // for reads (canReadMap). A report is sent by the page on its own and
      // can cross a map switch, or memory being turned off, in flight, so
      // one that no longer applies is dropped without an error: the page
      // shows socket errors in the dice panel.
      const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: MAP_SELECT });
      if (!map || map.campaignId !== campaignId || !canReadMap(role, mapId, map.campaign.currentMapId)) return;
      if (!map.explorationEnabled) return;
      // A map stored before the size limits can be too large to remember.
      // exploration:request says so; this one is sent by the page as vision
      // moves, so it is dropped without a word.
      if (!fogFits(map)) return;
      // Its cells are numbered as on the map the page drew. A page that has
      // not heard of an edit yet, or slept through it, names other places.
      if (!isOfMapAsItIs(seen, map)) return;

      let userId = senderId;
      if (named !== undefined && named !== senderId) {
        if (!isGM) {
          socket.emit('error', { message: 'You can only record your own explored memory' });
          return;
        }
        const member = await prisma.campaignMembership.findUnique({
          where: { userId_campaignId: { userId: named, campaignId } },
          select: { userId: true },
        });
        if (!member) {
          socket.emit('error', { message: 'That user is not a member of this campaign' });
          return;
        }
        // Player Preview shows the table's map, so a report for someone else
        // on a map the table is not on would remember ground they never saw
        // once the table goes there. Dropped as quietly as the rest: one can
        // cross a map switch in flight.
        if (map.campaign.currentMapId !== mapId) return;
        userId = named;
      }
      // Asked again of a member whose role or campaign changed meanwhile.
      const roleByNow = await roleSince(socket, sender);
      if (roleByNow === undefined || (isGM && roleByNow !== 'GM')) return;
      const by: Reporter = { sender, session: socket.sessionId };
      // Past the map's edge there is nothing to remember, and what is kept until the write has no other limit than the map's squares.
      const onTheMap = cells.filter((cell) => cell < map.width * map.height);
      if (onTheMap.length > 0) queueReveal(io, campaignId, mapId, userId, onTheMap.map((cell) => [cell, by] as const), map);
    } catch (error) {
      logger.error('exploration:reveal failed', { err: error });
    }
  });

  /**
   * exploration:request — what this user has explored on a map. A GM may name
   * another user, for Player Preview; anyone else gets their own.
   */
  socket.on('exploration:request', async (data: { mapId?: unknown; userId?: unknown }) => {
    try {
      if (!socket.campaignId || !socket.userId) return;
      const userId = socket.role === 'GM' && typeof data?.userId === 'string' ? data.userId : socket.userId;
      // A GM naming a player is previewing them: that player's memory is
      // the one this socket follows from now on (broadcastExplorationState).
      // Before the limit, so a preview switched faster than it allows still
      // follows the player now shown; it reads nothing.
      if (socket.role === 'GM') socket.previewingMemoryOf = userId === socket.userId ? undefined : userId;
      if (!stateRequestAllowed(socket, 'exploration:request')) return;
      const mapId = typeof data?.mapId === 'string' ? data.mapId : null;
      if (!mapId) return;

      const { campaignId } = socket;
      const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: MAP_SELECT });
      if (!map || map.campaignId !== campaignId) return;
      // A prepared map is the GM's alone; a player is answered only about
      // the map the campaign is showing, and only a GM about someone else.
      // Asked before the read and again before the answer.
      const mayHave = (): boolean => {
        const role = roleIn(socket, campaignId);
        return role !== undefined && canReadMap(role, mapId, map.campaign.currentMapId) && (role === 'GM' || userId === socket.userId);
      };
      if (!mayHave() || !map.explorationEnabled) return;

      await sendAsRead([exploredOf(mapId)], () => prisma.mapExploration.findUnique({
        where: { mapId_userId: { mapId, userId } },
        select: { explored: true },
      }), (row) => {
        if (!mayHave()) return;
        const explored: FogState = loadFogState(map, row?.explored);
        emitNewestState(socket, 'exploration:state', { mapId, userId, cells: revealedCellIndices(explored) }, `${mapId}:${userId}`);
      });
    } catch (error) {
      if (error instanceof FogTooLargeError) {
        socket.emit('error', { message: error.message });
        return;
      }
      logger.error('exploration:request failed', { err: error });
    }
  });

  /**
   * exploration:reset — GM forgets every player's explored areas on a map.
   */
  socket.on('exploration:reset', async (data: { mapId?: unknown }) => {
    try {
      if (!socket.campaignId) return;
      if (!withinCeiling(socket, 'exploration:reset')) return;
      if (socket.role !== 'GM') {
        socket.emit('error', { message: RESET_GM_ONLY });
        return;
      }
      const mapId = typeof data?.mapId === 'string' ? data.mapId : null;
      if (!mapId) {
        socket.emit('error', { message: 'mapId required' });
        return;
      }
      const { campaignId, role } = socket;
      const sender = sentOn(socket, { campaignId, role });
      const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: { campaignId: true } });
      if (!map || map.campaignId !== campaignId) {
        socket.emit('error', { message: 'Map not found' });
        return;
      }
      // It waits for the reports being written (deleteExplored).
      await deleteExploredNow(sender.userId, mapId, async (tx) => {
        await holdToGm(tx, sender);
        return true;
      });
      // In the map's turn, after any telling that read them before this.
      await tellNews(io, campaignId, mapId, { explored: true });
    } catch (error) {
      if (toldNotMade(socket, null, 'exploration:reset', error)) return;
      const refused = gmEventRefusal(error, RESET_GM_ONLY);
      if (refused) {
        socket.emit('error', { message: refused });
        return;
      }
      logger.error('exploration:reset failed', { err: error });
      socket.emit('error', { message: failedTo('reset explored areas') });
    }
  });
}
