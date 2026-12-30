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
import type { Token } from '../websocket/shared';
import { changeTokens } from './prisma-json';
import { gridTypeOf, roundPosition } from './rules/mapGrid';
import { clampTokenPosition, placeOf, type StoredPosition, type StoredSize } from './tokenCentre';
import { ANSWER_BY_MS, inBackground } from './backgroundWork';
import logger from './logger';
import { isForWantOfPlace, longWork, type WorkOut } from './longWork';
import { createTurnQueue, TurnNotInTime, WAITED_AT_MOST_MS } from './turnQueue';
import { createWaitingRoom } from './waitingRoom';
import { within } from './within';
import { askBriefly, changeThatWaits, KEPT_AT_ONCE, turnThatIsWaitedFor } from '../services/changeThatWaits';
import { notMade } from './refused';
import { toldApart, turnOf, type ToldTo } from '../websocket/readAgain';

/**
 * Writers in line for each map in this process (see utils/turnQueue.ts): a
 * writer waits for the one before it, holding nothing, and only then opens its
 * transaction, so a burst of edits to one map cannot take the whole pool. The
 * changes are made in the order they came, but no member has more than a few
 * places in the line, and the GM's are made after a few of the others' at
 * most, however many members send them.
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
 * How many changes may wait their turn at a map at once: of one sender, and of
 * everyone, shared out evenly where more would (utils/waitingRoom.ts). They
 * are counted apart from the other changes that wait (WAITING_AT_ONCE), and
 * there may be more: a GM erasing walls sends one for each, and a turn takes
 * as long as the players' pages take to be told.
 */
export const MAP_CHANGES_WAITING = { each: 100, all: 400, ...KEPT_AT_ONCE };
export const mapChangesWaiting = createWaitingRoom(MAP_CHANGES_WAITING);

/** Who a change of a map is counted as, and how it waits for the others'. */
export interface WhoseChange {
  /** Whose change it is, by their id: how many of theirs may wait (MAP_CHANGES_WAITING), and what it is made after. What the server changes once they have changed something is theirs too. */
  sender?: string;
  /** Whether they sent it as the GM of the map's table, whose changes wait for a few of the others' at most (TURNS_BEFORE_THE_GM in utils/turnQueue.ts). It says nothing of what they may change. */
  isGm?: boolean;
}

/**
 * Wait for the turn of each of the given maps as one of `sender`'s changes,
 * no longer than `until` (turnThatIsWaitedFor). They are taken in one order
 * whoever asks; the returned function gives them all back.
 */
async function turnsFor(ids: readonly string[], { sender, isGm }: WhoseChange, until: number): Promise<() => void> {
  const releases: Array<() => void> = [];
  const release = () => { for (const giveBack of releases.reverse()) giveBack(); };
  try {
    for (const mapId of ids) releases.push(await turnThatIsWaitedFor(sender, mapTurns, mapId, until, { room: mapChangesWaiting, goesAhead: isGm }));
  } catch (error) {
    release();
    throw error;
  }
  return release;
}

/** How long after a failure the pages are told once more. */
const TELL_AGAIN_MS = 250;

/**
 * How long a change may wait for a map, and how long a map's turn may be held,
 * so that a read that never comes back holds one map for a while and not until
 * the server restarts.
 *
 * `waitMs`: for the turn and for the map itself together, after which the
 * change is given up and its sender told so. The page waits ten seconds for
 * an answer to an event. `ownMs`: the same for a change the server makes by
 * itself once something else was changed, which nobody waits for and nobody
 * would send again. `connectMs`:
 * for a connection, each time it asks.
 * `tellMs`: for telling its pages, both tries together, less the time spent
 * working out what they are sent (MapTurn's `workOut`), which waits for no
 * database, only for other work of the kind, and has a limit of its own
 * (LONG_WORK_LIMITS): seconds on a map of thousands of walls. The rest is a few
 * reads of milliseconds; a try that waits for a connection fails after
 * CONNECT_TIMEOUT_MS (5 seconds), and two of those and the wait between them
 * fit. `saveMs`: beyond the time a change's transaction is given, which it is
 * undone after, so what is saved is not given up on.
 */
export const MAP_TURN_LIMITS = { waitMs: 7_000, ownMs: 60_000, connectMs: 2_000, tellMs: 12_000, saveMs: 5_000 };

/** The time Prisma gives a transaction that asks for none. */
const TRANSACTION_MS = 5000;

/** A map's turn, as whoever tells the pages in it holds it. */
export interface MapTurn {
  /**
   * Work out what the pages are sent, ahead of sending it, with the server's
   * thread given back now and then to everybody else (givingWay). The turn
   * is not given back for the time it takes, a long piece's wait for another
   * campaign's to be done among it. A page's share at a time (workOutAhead in
   * websocket/utils.ts), so a map with many waits its turn between them. A long
   * piece fails here where there is no room for it to wait, and all that is done
   * in the turn is begun again (longWork.ts).
   */
  workOut: WorkOut;
  /**
   * Run `emit`, which sends and waits for nothing. Everything told in a turn
   * is sent through here, once all of it has been read: when the turn was
   * given back meanwhile (MAP_TURN_LIMITS), newer news may have gone, so this
   * fails and nothing is sent. `emit` answers whom it sent anything, by their
   * user ids: a request of theirs for the map is answered from a newer read
   * (websocket/answerAsRead.ts), and one of anybody else is not kept waiting, which would
   * tell them of news that was not for them.
   */
  send(emit: () => ToldTo): void;
  /** Whether the turn has been given back. */
  readonly over: boolean;
}

/**
 * How a map's pages are told of something, in its turn. It waits for the turn,
 * and for a place to be read in, for as long as other work takes, so neither
 * function may hold what is as large as a map: `tell` reads that itself, and
 * holds of the change what names it.
 */
export interface MapTelling {
  /** The campaign the map is of, as whose work the telling counts. */
  campaignId: string;
  /**
   * Reads what the pages are sent, then sends it through the turn. It holds no
   * connection and no database lock but those of its own reads. It fails when
   * it cannot read something, and is then run once more, and once more too where
   * what it read has no room to wait (LongWork's `inRoom`), so it sends nothing
   * before it has read and worked out everything. It may not ask for the same map's turn
   * again: it would wait for itself.
   */
  tell: (turn: MapTurn) => Promise<void>;
  /** Called when the pages could not be told, or there was no place for the work in time, before anyone else has the turn: keeps the news, for later (keepNews in websocket/shared.ts). */
  missed: () => void;
}

/**
 * Tell the pages, then give the turn back. Returns once they have been told,
 * once a first try has failed, or after ANSWER_BY_MS: what is told is saved
 * already, so its caller is answered while the second try goes on holding the
 * turn. All of it is counted (utils/backgroundWork.ts), so a shutdown lets it
 * end. It never fails: what could not be told is `missed`.
 */
async function tellThenRelease(mapIds: readonly string[], { campaignId, tell, missed }: MapTelling, release: () => void): Promise<void> {
  let over = false;
  const { inRoom, spentMs, leaveOff } = longWork();
  const turnWith = (workOut: WorkOut): MapTurn => ({
    get over() { return over; },
    workOut,
    send(emit) {
      if (over) throw new Error("The map's turn is over, so nothing is sent");
      // Of one that fails on its way, whoever may have been sent some of it.
      let to: ToldTo = 'everyone';
      try {
        to = emit();
      } finally {
        for (const mapId of mapIds) toldApart(turnOf(mapId), to);
      }
    },
  });
  const telling = () => inRoom(campaignId, (workOut) => tell(turnWith(workOut)));
  let timer: ReturnType<typeof setTimeout> | undefined;
  await new Promise<void>((answer) => {
    const tries = async () => {
      try {
        await telling();
      } catch (error) {
        if (over) return;
        // Another try would wait for the same places, and those behind for both.
        if (isForWantOfPlace(error)) throw error;
        logger.warn('The pages could not be told of a change of a map; trying once more', { err: error });
        answer();
        await new Promise((again) => setTimeout(again, TELL_AGAIN_MS));
        if (!over) await telling();
      }
    };
    timer = setTimeout(answer, ANSWER_BY_MS);
    inBackground('the pages told of a change of a map', async () => {
      try {
        await within(MAP_TURN_LIMITS.tellMs, 'Telling the pages', tries(), spentMs);
      } catch (error) {
        logger.warn('The pages were not told of a change of a map yet; the change stands', { err: error });
        over = true;
        missed();
      } finally {
        over = true;
        leaveOff();
        release();
        answer();
      }
    });
  });
  clearTimeout(timer);
}

/**
 * Tell a map's pages something in its turn, with no transaction and no
 * database lock: the map as it stands, or one just made. A change of the map
 * is saved in its turn, and one of its walls, lights, fog, drawings, tokens
 * or settings is told in it too (withMapsLocked's `telling`), so a row read here
 * holds nothing of those the pages have not been told, or are still to be
 * (keepNews), and nothing newer is told before this. It waits for the changes
 * of this map ahead of it in the line, and for no lock of the database, such
 * as those the update of a game system holds on many maps for as long as it
 * takes. Returns as tellThenRelease does, and never fails.
 *
 * `asked` is whose event asks for it, such as a refused drop that is put
 * back. It is one of their changes that wait for the map then, and past
 * MAP_CHANGES_WAITING, or once it has waited as long as a change may, it is
 * `missed`: kept as what the pages could not be told is, of which there is one
 * for each map however much that comes to. So is what the server tells by
 * itself, once it has waited for as long as anyone waits for a map
 * (WAITED_AT_MOST_MS).
 */
export async function tellInMapTurn(mapId: string, telling: MapTelling, asked?: WhoseChange): Promise<void> {
  let release: () => void;
  try {
    release = await (asked === undefined
      ? mapTurns.turnFor(mapId, WAITED_AT_MOST_MS)
      : turnThatIsWaitedFor(asked.sender, mapTurns, mapId, Date.now() + MAP_TURN_LIMITS.waitMs, { room: mapChangesWaiting, goesAhead: asked.isGm }));
  } catch (error) {
    if (!(error instanceof TurnNotInTime) && notMade(error) === null) throw error;
    logger.warn('The pages were not told of a map yet: its turn did not come', { err: error });
    telling.missed();
    return;
  }
  await tellThenRelease([mapId], telling, release);
}

/**
 * Do `work` in a map's turn, where its pages are told nothing of it meanwhile,
 * and answer what it comes to: for whoever is answered from a read of the map,
 * and sends nothing to anybody else. It fails once it has had the time that
 * telling the pages has (MAP_TURN_LIMITS), and the turn is given back then: it
 * asks whether that is `over` before it answers. It is begun again where what it
 * read has no room to wait (LongWork's `inRoom`), and holds nothing of the map
 * until it is, as a telling holds nothing. It waits for the turn for `waitMs`
 * at most, where that is less than anyone does (WAITED_AT_MOST_MS), and changes
 * nothing, so it is not one of the changes that wait for the map.
 */
export async function inMapTurn<T>(campaignId: string, mapId: string, work: (turn: Pick<MapTurn, 'workOut' | 'over'>) => Promise<T>, waitMs = Infinity): Promise<T> {
  const release = await mapTurns.turnFor(mapId, Math.min(waitMs, WAITED_AT_MOST_MS));
  let over = false;
  const { inRoom, spentMs, leaveOff } = longWork();
  try {
    return await within(MAP_TURN_LIMITS.tellMs, 'Reading a map in its turn', inRoom(campaignId, (workOut) => work({ workOut, get over() { return over; } })), spentMs);
  } finally {
    over = true;
    leaveOff();
    release();
  }
}

/** What withMapsLocked may be given beside the change itself. */
export interface MapChange<T> extends WhoseChange {
  /** When it stops waiting for the maps, where that is not MAP_TURN_LIMITS.waitMs from now. */
  until?: number;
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
  /**
   * Runs in the transaction once it has the maps, before the change, and once
   * more after it: asks what no lock keeps as it was, such as the sender's role
   * and whether they are signed in still. A change can wait for rows beside its
   * maps, such as a drawing or its author's account, for as long as `timeout`.
   * One that fails undoes it, with nothing made.
   */
  mayStill?: (tx: Prisma.TransactionClient) => Promise<void>;
  /** How many milliseconds the transaction is given at least once it has the maps, and may wait for each lock after them. */
  timeout?: number;
  /**
   * Called once the change is saved, before the pages are told: answers its
   * sender. Not called of a save that failed or was given up on, whose sender
   * is answered as of a failure, though it may be found to be stored.
   */
  saved?: (result: T) => void;
  /**
   * How the pages are told of the change (MapTelling), given what it answered,
   * or null where there is nothing to tell. They are told once it is committed
   * and before any other writer or telling of these maps has its turn, so what
   * they are sent comes in the order it was saved. Asked too of a change that
   * may be stored though its save failed, whose `missed` is then called: the
   * pages are sent the map as it is, whichever it was.
   */
  telling?: (result: T) => MapTelling | null;
}

/**
 * Run `fn` inside a transaction that holds a lock on each of the given maps
 * for its duration. The locks are taken in one order whoever asks, so two
 * moves between the same pair of maps cannot wait on each other. A caller
 * reads the tokens it changes through `tx`, after the lock, never before.
 *
 * Writers in this process take their turn for each map first (mapTurns), so
 * only one of them per map holds a connection; the advisory lock still
 * covers any other process writing the same database, and the update of a game
 * system, which locks the maps it changes without a turn. That, and the
 * deletion of the campaign, can have a map for many seconds, and one person
 * can change many maps at once, so a writer asks for the lock and the map's
 * row for a moment and waits for them holding no connection
 * (changeThatWaits). `fn` is run once, with both held. A writer that has not
 * had them after MAP_TURN_LIMITS.waitMs fails with WaitedTooLong, and one past
 * MAP_CHANGES_WAITING with TooManyWaiting, having changed nothing. So a caller
 * has already been shown to belong to the campaign of every map it names: one
 * that has not would hold up another campaign's table (withMapLockedFor in
 * websocket/mapAccess.ts, for the socket events that name a map).
 *
 * News of the change that is not read again as it is sent goes in `telling`,
 * not after this returns: by then a later change of the map may have been told.
 */
export async function withMapsLocked<T>(
  mapIds: string[],
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  { sender, isGm, until = Date.now() + MAP_TURN_LIMITS.waitMs, first, mayStill, timeout = TRANSACTION_MS, saved, telling }: MapChange<T> = {},
): Promise<T> {
  const ids = [...new Set(mapIds)].sort();
  const release = await turnsFor(ids, { sender, isGm }, until);
  const howTold = (result: T): MapTelling | null => {
    try {
      return telling?.(result) ?? null;
    } catch (error) {
      logger.error('What the pages are told of a change of a map could not be worked out; the change stands', { err: error });
      return null;
    }
  };
  /** What the change came to, once it has only to be committed. */
  let made: { result: T } | null = null;
  let givenUp = false;
  const saving = changeThatWaits(sender, async (tx, waitForTheRest) => {
    if (first !== undefined) {
      await first(tx);
      // It may have set a wait of its own.
      await askBriefly(tx);
    }
    for (const mapId of ids) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}))`;
    }
    // In the order the deletion of a campaign and the update of a game system take them.
    await tx.$queryRaw`SELECT id FROM "Map" WHERE id = ANY(${ids}) ORDER BY id FOR NO KEY UPDATE`;
    await waitForTheRest(timeout);
    await mayStill?.(tx);
    const result = await fn(tx);
    await mayStill?.(tx);
    made = { result };
    return result;
  }, { maxWait: MAP_TURN_LIMITS.connectMs, timeout: MAP_TURN_LIMITS.waitMs, workMs: timeout, until: Math.max(until, Date.now() + 1) });
  // The pages are told later of one saved after all, once its turn was given
  // back, and of one whose commit failed: only the answer to it may be lost.
  saving.then(
    (result) => { if (givenUp) howTold(result)?.missed(); },
    () => { if (made !== null) howTold(made.result)?.missed(); },
  ).catch((error: unknown) => { logger.error('The news of a change of a map could not be kept', { err: error }); });
  let result: T;
  try {
    const waiting = Math.max(0, until - Date.now()) + MAP_TURN_LIMITS.connectMs;
    result = await within(waiting + timeout + MAP_TURN_LIMITS.saveMs, 'Saving a change of a map', saving);
  } catch (error) {
    givenUp = true;
    release();
    throw error;
  }
  try {
    saved?.(result);
  } catch (error) {
    logger.error('The sender of a change of a map could not be told that it is saved', { err: error });
  }
  const how = howTold(result);
  if (how === null) release();
  else await tellThenRelease(ids, how, release);
  return result;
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
 * Whole squares are asked for only on a map of squares, which is what a type
 * this version does not list is read as (gridTypeOf). Every other keeps a
 * fraction.
 */
export function positionOnMap(
  map: PositionedMap,
  sent: StoredPosition,
  size: StoredSize,
): { position: Point; problem: PositionProblem | null } {
  const square = gridTypeOf(map.gridType) === 'square';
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
