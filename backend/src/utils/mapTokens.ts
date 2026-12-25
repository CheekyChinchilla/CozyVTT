/**
 * Writing a map's tokens.
 *
 * Tokens are not rows; they are one JSON list on the map. Every write reads
 * the list, changes it and writes the whole list back, and nothing used to
 * serialise those writes: two requests that read the same list wrote each
 * other's change away. Moving tokens to another map fired a create and a
 * delete per token all at once, so every request answered success while
 * some tokens ended on neither map and others on both, and a player moving a
 * token during a GM's add or delete could lose either write. Every write to
 * a map's tokens now runs under an advisory lock on that map, inside one
 * transaction, and reads the list fresh once it holds the lock.
 */

import type { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { roundPosition } from './rules/mapGrid';
import { createTurnQueue } from './turnQueue';

/**
 * Writers in line for each map in this process (see utils/turnQueue.ts): a
 * writer waits for the one before it, holding nothing, and only then opens its
 * transaction, so a burst of edits to one map cannot take the whole pool.
 */
const mapTurns = createTurnQueue();

/**
 * How many writers in this process are waiting their turn for a map, not
 * counting the one whose turn it is. A test reads it to know a write has
 * reached the lock before it goes on.
 */
export function writersWaitingFor(mapId: string): number {
  return mapTurns.waitingFor(mapId);
}

/**
 * Run `fn` inside a transaction that holds a lock on each of the given maps
 * for its duration. The locks are taken in one order whoever asks, so two
 * moves between the same pair of maps cannot wait on each other. A caller
 * reads the tokens it changes through `tx`, after the lock, never before.
 *
 * Writers in this process take their turn for each map first (mapTurns), so
 * only one of them per map holds a connection; the advisory lock still
 * covers any other process writing the same database.
 *
 * `first` runs in the transaction before any map is locked: a write of a
 * stat block takes its package's row there (holdToPackage in
 * services/statBlockInCampaign.ts), as a change of the package takes the
 * row before the maps, so the two never wait on each other. It does not
 * wait there: where a change holds the row it undoes the transaction, which
 * gives the turn back, and the caller tries again from outside
 * (untilPackageFree), so a write waiting for the package holds no map's
 * turn and no connection. Such a transaction is given `timeout`
 * milliseconds.
 */
export async function withMapsLocked<T>(
  mapIds: string[],
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  first?: (tx: Prisma.TransactionClient) => Promise<void>,
  timeout?: number,
): Promise<T> {
  const ids = [...new Set(mapIds)].sort();
  const releases: Array<() => void> = [];
  try {
    for (const mapId of ids) releases.push(await mapTurns.turnFor(mapId));
    return await prisma.$transaction(async (tx) => {
      if (first !== undefined) await first(tx);
      for (const mapId of ids) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}))`;
      }
      return fn(tx);
    }, timeout === undefined ? undefined : { timeout });
  } finally {
    for (const release of releases.reverse()) release();
  }
}

interface Point { x: number; y: number }
interface Footprint { width: number; height: number }
/** A token's size as its map's list holds it, which nothing has checked since it was written. */
type StoredSize = { width?: unknown; height?: unknown } | null | undefined;

/**
 * The cells a token covers along each side, by the size stored for it: a
 * part of a cell counts as the whole of it, and a side that is no size at
 * all, or none stored, as one cell. Everything that asks what a token covers
 * to place it asks this, so no stored size can give a position that is no
 * number, or leave part of a token off the map.
 */
export function footprintOf(size: StoredSize): Footprint {
  const cells = (side: unknown): number => (typeof side === 'number' && Number.isFinite(side) && side > 0 ? Math.ceil(side) : 1);
  return { width: cells(size?.width), height: cells(size?.height) };
}

/** What decides the positions a map takes: how it is laid out, as its row says, and its size in cells. */
export interface PositionedMap {
  gridType: string;
  width: number;
  height: number;
}

/**
 * Why a position is not one the map takes as sent. `number`: a side is not a
 * finite number. `whole`: a fraction, on a map of squares. `outside`: the
 * token's corner is off the map.
 */
export interface PositionProblem {
  reason: 'number' | 'whole' | 'outside';
  side: 'x' | 'y';
}

/**
 * What position a map takes. Every write of a token's position asks this,
 * under the map's lock, with the map's row as read there: a token added,
 * moved or dropped, one sent from another map, and one an archive brings.
 *
 * `position` is always one the map can store: on a map of squares the
 * nearest whole square, on any other to a thousandth of a cell, the whole
 * footprint inside the map, and 0 for a side that is no number. `problem` is
 * what was wrong with the position as sent, or null. A person's or a
 * program's own placing is refused on a problem; a token that already stands
 * somewhere goes to `position`.
 *
 * Whole squares are asked for only where the type is `square`, and every
 * other type keeps a fraction.
 */
export function positionOnMap(
  map: PositionedMap,
  sent: { x?: unknown; y?: unknown } | null | undefined,
  size: StoredSize,
): { position: Point; problem: PositionProblem | null } {
  const square = map.gridType === 'square';
  const problems: PositionProblem[] = [];
  const taken = (side: 'x' | 'y', cells: number): number => {
    const value = sent?.[side];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      problems.push({ reason: 'number', side });
      return 0;
    }
    if (square && !Number.isInteger(value)) problems.push({ reason: 'whole', side });
    else if (value < 0 || value >= cells) problems.push({ reason: 'outside', side });
    return square ? Math.round(value) : roundPosition(value);
  };
  const at = { x: taken('x', map.width), y: taken('y', map.height) };
  return {
    position: clampTokenPosition(at, footprintOf(size), map),
    // A side that is not a position at all is named before one off the map.
    problem: problems.find(({ reason }) => reason !== 'outside') ?? problems[0] ?? null,
  };
}

/** A token that already stands somewhere, at the position `map` takes for it (positionOnMap), and otherwise as stored. */
export function tokenOnMap<T extends { position?: Partial<Point> | null; size?: StoredSize }>(token: T, map: PositionedMap): T & { position: Point } {
  return { ...token, position: positionOnMap(map, token.position, token.size).position };
}

/** Whether an entry of a stored token list is a token whose position can be read. */
function hasPosition(entry: unknown): entry is { position: Point; size?: StoredSize } {
  if (typeof entry !== 'object' || entry === null || !('position' in entry)) return false;
  const { position } = entry;
  return typeof position === 'object' && position !== null && 'x' in position && 'y' in position
    && Number.isFinite(position.x) && Number.isFinite(position.y);
}

/**
 * A map's stored token list with every token where `map` takes it
 * (tokenOnMap), in the order stored, and those of them that moved. An entry
 * that is no token, or whose position cannot be read, stays as it is stored
 * and in its place: an edit of the map is no reason to lose what the list
 * holds, or to be refused over it.
 */
export function tokensOnMap<T>(stored: T[], map: PositionedMap): { tokens: T[]; moved: T[] } {
  const moved: T[] = [];
  const tokens = stored.map((entry) => {
    if (!hasPosition(entry)) return entry;
    const placed = tokenOnMap(entry, map);
    if (placed.position.x === entry.position.x && placed.position.y === entry.position.y) return entry;
    moved.push(placed);
    return placed;
  });
  return { tokens, moved };
}

/**
 * A position that keeps the token's whole footprint on the map it arrives
 * on: pulled back from the far edge by its size, never below zero. A token
 * larger than the map starts at its corner. The same rule the client
 * applies when it offers a move.
 */
export function clampTokenPosition(
  position: Point,
  size: Footprint,
  map: { width: number; height: number }
): Point {
  return {
    x: Math.max(0, Math.min(position.x, map.width - size.width)),
    y: Math.max(0, Math.min(position.y, map.height - size.height)),
  };
}
