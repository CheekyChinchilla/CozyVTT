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
import type { Token } from '../websocket/shared';
import { changeTokens } from './prisma-json';
import { roundPosition } from './rules/mapGrid';
import { clampTokenPosition, placeOf, type StoredPosition, type StoredSize } from './tokenCentre';
import logger from './logger';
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

/** What withMapsLocked may be given beside the change itself. */
export interface MapChange<T> {
  /**
   * Runs in the transaction before any map is locked: a write of a stat
   * block takes its package's row there (holdToPackage in
   * services/statBlockInCampaign.ts), as a change of the package takes the
   * row before the maps, so the two never wait on each other. It does not
   * wait there: where a change holds the row it undoes the transaction, which
   * gives the turn back, and the caller tries again from outside
   * (untilPackageFree), so a write waiting for the package holds no map's
   * turn and no connection.
   */
  first?: (tx: Prisma.TransactionClient) => Promise<void>;
  /** How many milliseconds the transaction is given. */
  timeout?: number;
  /**
   * Tells the pages of the change, once it is committed and before any other
   * writer of these maps has its turn, so what the next change starts from is
   * what the pages have been told. It holds no connection and no database
   * lock but those of its own reads, and is given what the change answered. A
   * failure is logged and the change stands. It may not write to these maps:
   * it would wait for itself.
   */
  tell?: (result: T) => Promise<void>;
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
 */
export async function withMapsLocked<T>(
  mapIds: string[],
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  { first, timeout, tell }: MapChange<T> = {},
): Promise<T> {
  const ids = [...new Set(mapIds)].sort();
  const releases: Array<() => void> = [];
  try {
    for (const mapId of ids) releases.push(await mapTurns.turnFor(mapId));
    const result = await prisma.$transaction(async (tx) => {
      if (first !== undefined) await first(tx);
      for (const mapId of ids) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}))`;
      }
      return fn(tx);
    }, timeout === undefined ? undefined : { timeout });
    await tell?.(result).catch((error: unknown) => {
      logger.warn('The table was not told of a change of a map; the change stands', { err: error });
    });
    return result;
  } finally {
    for (const release of releases.reverse()) release();
  }
}

interface Point { x: number; y: number }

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
  sent: StoredPosition,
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
    position: clampTokenPosition(at, size, map),
    // A side that is not a position at all is named before one off the map.
    problem: problems.find(({ reason }) => reason !== 'outside') ?? problems[0] ?? null,
  };
}

/**
 * A token that already stands somewhere, at the position `map` takes for it
 * (positionOnMap), and otherwise as stored. One with no place (placeOf) stays
 * as it is stored altogether: neither an edit of its map nor a move to another
 * is a reason to put it somewhere it never was.
 */
export function tokenOnMap(token: Token, map: PositionedMap): Token {
  return placeOf(token.position) ? { ...token, position: positionOnMap(map, token.position, token.size).position } : token;
}

/**
 * A map's stored token list, to be written back, with every token where `map`
 * takes it (tokenOnMap), and those of them that moved. `carried` says where
 * an edit takes a token first (tokenWithPicture in utils/picturePlacement.ts);
 * the map is asked once, of that place, so nothing is rounded twice.
 */
export function tokensOnMap(
  stored: unknown,
  map: PositionedMap,
  carried: (token: Token) => Token = (token) => token,
): { tokens: unknown[]; moved: Token[] } {
  const moved: Token[] = [];
  const tokens = changeTokens(stored, (token) => {
    const placed = tokenOnMap(carried(token), map);
    if (placed === token || (placed.position.x === token.position.x && placed.position.y === token.position.y)) return token;
    moved.push(placed);
    return placed;
  });
  return { tokens, moved };
}
