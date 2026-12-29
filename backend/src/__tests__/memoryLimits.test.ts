/**
 * Every limit on what the server holds, added up.
 *
 * Each is set for its own reason, in its own file, and each alone is well
 * within what the server has. But whoever fills one can fill the next beside
 * it, and a server out of memory ends every table on it. So the sum is held
 * here: one that is raised past it has to take the room from another.
 *
 * What a change keeps while it waits for a row or a map (KEPT_AT_ONCE in
 * services/changeThatWaits.ts) is in the sum already: a request is under way
 * until it is answered, and a message until its handler is done
 * (whatAWaiterKeeps.e2e.test.ts), and an archive is read in its own place.
 *
 * Not in either sum: what the process takes besides, near 100 MB with the
 * space the heap has and does not use, what the system keeps of connections
 * nobody reads, and the 64 MB of each password being checked (HASH_SLOTS in
 * services/auth.ts).
 */

import { EXPORTS } from '../services/exportsAtOnce';
import { IMPORTS } from '../services/importsAtOnce';
import { ARRIVING } from '../middleware/bodiesArriving';
import { READING, ROOMS } from '../utils/longWork';
import { GROUNDS_MET_KEPT } from '../utils/groundsMet';
import { CORNER_BYTES } from '../utils/outline';
import { GROUNDS_KEPT, LEFT_OUT_KEPT, REACH_CORNERS_KEPT } from '../utils/spirit-layer';
import { UNDER_WAY, UNKNOWN_UNDER_WAY } from '../utils/underWay';
import { IMPORT_LIMITS } from '../validators/campaignImport';
import { DRAG_SIGHTS_KEPT } from '../websocket/handlers/tokens';
import { MESSAGES_ARRIVING } from '../websocket/messagesArriving';
import { QUEUED_IN_ALL } from '../websocket/outgoingQueue';
import { UNTOLD_KEPT } from '../websocket/shared';

const MB = 1_000_000;
/** What Node gives the heap in the 512 MB the backend's container has. */
const HEAP = 268 * MB;

/** Measured: the server started, with nobody on it. */
const SERVER = 55 * MB;
/**
 * Measured: the largest ordinary map, of 5,000 walls, 1,000 tokens and all the
 * fog of 500 squares by 500, as it is read, with the text it is read from.
 */
const MAP = 7 * MB;
/** The connections to the database (pg's own default), and what one that reads for a change has of a map's tokens. */
const CONNECTIONS = 10;
const READ_FOR_A_CHANGE = 2 * MB;
/** The names and places of the 1,000 files an archive may hold. */
const FILES_OF_AN_EXPORT = 0.5 * MB;

const heap: Record<string, number> = {
  'the server itself': SERVER,
  'maps whose sight is worked out': (READING.inAll + ROOMS.inAll) * MAP,
  'reads for changes': CONNECTIONS * READ_FOR_A_CHANGE,
  'changes under way': UNDER_WAY.inAll + UNDER_WAY.forLittle,
  'the same, of those not signed in': UNKNOWN_UNDER_WAY.inAll + UNKNOWN_UNDER_WAY.forLittle,
  'bodies arriving': ARRIVING.atMostBytes,
  'messages arriving': MESSAGES_ARRIVING.atMostBytes,
  'what nobody has read yet': QUEUED_IN_ALL.atMostBytes,
  'what pages of maps have missed': UNTOLD_KEPT.inAll,
  'tokens no more was looked through for': LEFT_OUT_KEPT.atMostBytes,
  'which lights each sight looks out on': GROUNDS_MET_KEPT.atMostBytes,
  'exports under way': EXPORTS.inAll.inAll * FILES_OF_AN_EXPORT,
  // Its text beside it.
  'an archive being read': IMPORTS.inAll * (IMPORT_LIMITS.MAX_JSON_BYTES_ONCE_READ + IMPORT_LIMITS.MAX_JSON_SIZE_BYTES),
};

/** In buffers and typed arrays, which are not in the heap and are in the container all the same. */
const outside: Record<string, number> = {
  'what lights reach and tokens look out on': REACH_CORNERS_KEPT * CORNER_BYTES,
  'the ground of each': GROUNDS_KEPT.atMostBytes,
  'who sees the tokens being dragged': DRAG_SIGHTS_KEPT.atMostBytes,
  'data files being exported': EXPORTS.data.inAll * IMPORT_LIMITS.MAX_JSON_SIZE_BYTES,
  'a data file being imported': IMPORTS.inAll * IMPORT_LIMITS.MAX_JSON_SIZE_BYTES,
};
const sumOf = (parts: Record<string, number>): number => Object.values(parts).reduce((sum, bytes) => sum + bytes, 0);

it('comes to no more than nine tenths of the heap with every limit reached at once', () => {
  expect({ heap, isWithin: sumOf(heap) <= 0.9 * HEAP }).toEqual({ heap, isWithin: true });
});

it('comes to no more than half of it besides, outside the heap', () => {
  expect({ outside, isWithin: sumOf(outside) <= 0.5 * HEAP }).toEqual({ outside, isWithin: true });
});
