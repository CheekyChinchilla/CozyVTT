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
 * What large work has in hand is counted as the places it is done in
 * (utils/longWork.ts), whatever it is: a map, one of a campaign's as an export
 * writes it, a whole sheet or a campaign's sheets a few at a time, a few entries
 * of a library or of a list of campaigns, and the map a Universal VTT file is made
 * of. What an imported one of those comes to takes all the places a map is read in.
 *
 * In no sum, and so beside all of it when it happens:
 * - what the database client keeps of its last 25 statements or so: how one that
 *   writes many rows was put together, the values of one written as SQL and what
 *   one that failed was sent (an import's are counted);
 * - the map made of a Universal VTT file, a few megabytes, one at a time;
 * - the text of an answer its reader has not taken yet, once its place is given
 *   back: a map, a sheet or a few entries of a library or of a list of campaigns,
 *   one of each a person;
 * - the pieces a file is read or written in, 256 KB at most each: an upload, a
 *   picture sent, an export;
 * - what only an administrator can start: a package read or taken off the server,
 *   whose sheets, maps and creatures are gone through a few at a time;
 * - what the tokens of a map hold past their limit (MAX_TOKENS_BYTES in
 *   utils/tokensHeld.ts): one stored before there was one, or one whose
 *   creatures' values a change of their package wrote into their notes, a
 *   megabyte at most each time (WRITTEN_PAST_TOKENS_LIMIT);
 * - what the system keeps of connections nobody reads.
 */

import fs from 'fs';
import path from 'path';

import { HASH_SLOTS } from '../services/auth';
import { EXPORTS } from '../services/exportsAtOnce';
import { IMPORTS } from '../services/importsAtOnce';
import { MAX_UVTT_BYTES_ONCE_READ } from '../services/uvttParser';
import { MAX_UVTT_TEXT_BYTES } from '../services/uvttScan';
import { ARRIVING } from '../middleware/bodiesArriving';
import { READING, ROOMS } from '../utils/longWork';
import { GROUNDS_MET_KEPT } from '../utils/groundsMet';
import { CORNER_BYTES } from '../utils/outline';
import { GROUNDS_KEPT, LEFT_OUT_KEPT, REACH_CORNERS_KEPT } from '../utils/spirit-layer';
import { THUMBNAILS } from '../utils/thumbnails';
import { MAX_TOKENS_BYTES } from '../utils/tokensHeld';
import { UNDER_WAY, UNKNOWN_UNDER_WAY } from '../utils/underWay';
import { IMPORT_LIMITS } from '../validators/campaignImport';
import { HELD_BY_AN_IMPORT } from './helpers/importHeld';
import { DRAG_SIGHTS_KEPT } from '../websocket/handlers/tokens';
import { MESSAGES_ARRIVING } from '../websocket/messagesArriving';
import { QUEUED_IN_ALL } from '../websocket/outgoingQueue';
import { UNTOLD_KEPT } from '../websocket/shared';

const MB = 1_000_000;
const MIB = 1024 * 1024;
/** What the backend's container has, unless BACKEND_MEMORY_LIMIT says otherwise: as docker-compose.yml has it. */
const [, unset] = /\$\{BACKEND_MEMORY_LIMIT:-(\d+)M\}/.exec(fs.readFileSync(path.resolve(__dirname, '../../../docker-compose.yml'), 'utf8')) ?? [];
const CONTAINER = Number(unset) * MIB;
/** What docs/DEPLOYMENT.md has the owner of a server with 1 GB of memory set. */
const SMALL_CONTAINER = 512 * MIB;
/** What Node gives the heap of a container: half of it. */
const heapOf = (container: number): number => container / 2;
/** What the process takes besides what is added up here, with the space the heap has and does not use. */
const PROCESS = 100 * MB;

/** Measured: the server started, with nobody on it. */
const SERVER = 55 * MB;
/**
 * Measured: the largest ordinary map, of 5,000 walls, 1,000 tokens and all the
 * fog of 500 squares by 500, as it is read, with the text it is read from.
 */
const MAP = 7 * MB;
/** The connections to the database (pg's own default), and what one that reads for a change has of that map's tokens. */
const CONNECTIONS = 10;
const READ_FOR_A_CHANGE = 2 * MB;
/** The tokens of a map that hold all they may, as they are read, and the text they are read from. */
const FULL_TOKENS = 2 * MAX_TOKENS_BYTES;
/** What a password takes while it is checked (memoryCost in services/auth.ts). */
const PASSWORD = 64 * MIB;
/** The names and places of the 1,000 files an archive may hold. */
const FILES_OF_AN_EXPORT = 0.5 * MB;
/** What it needs past what a container of 512M has, with ordinary maps and no password being checked. */
const PAST_THE_SMALL_CONTAINER = 10 * MB;

const heap: Record<string, number> = {
  'the server itself': SERVER,
  'maps, and the other large work done in their places': (READING.inAll + ROOMS.inAll) * MAP,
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
  // Its file has been let go of by the time a map is written, which takes less (campaignImportWritten.test.ts).
  'an archive being read': IMPORTS.inAll * IMPORT_LIMITS.MAX_JSON_BYTES_ONCE_READ,
  'the checked copy of that': IMPORTS.inAll * HELD_BY_AN_IMPORT.checkedCopy,
  'how the last of it was written': IMPORTS.inAll * HELD_BY_AN_IMPORT.lastRowsWritten,
};

/** In buffers, typed arrays, texts of more than a megabyte and the image library, which are not in the heap and are in the container all the same. */
const outside: Record<string, number> = {
  'what lights reach and tokens look out on': REACH_CORNERS_KEPT * CORNER_BYTES,
  'the ground of each': GROUNDS_KEPT.atMostBytes,
  'who sees the tokens being dragged': DRAG_SIGHTS_KEPT.atMostBytes,
  'data files being exported': EXPORTS.data.inAll * IMPORT_LIMITS.MAX_JSON_SIZE_BYTES,
  'a data file being imported': IMPORTS.inAll * IMPORT_LIMITS.MAX_JSON_SIZE_BYTES,
  // Two bytes a character where one of them is not ASCII.
  'the text of that file': IMPORTS.inAll * 2 * IMPORT_LIMITS.MAX_JSON_SIZE_BYTES,
  // One at a time (services/uvttImportQueue.ts).
  'the text of a Universal VTT file being imported': MAX_UVTT_TEXT_BYTES,
  'a picture whose thumbnail is made': THUMBNAILS.inAll * THUMBNAILS.unpackedAtMost,
};
const sumOf = (parts: Record<string, number>): number => Object.values(parts).reduce((sum, bytes) => sum + bytes, 0);

/** What comes beside those where every map has as many long stat blocks as it may, and passwords are being checked. */
const fullMaps = (READING.inAll + ROOMS.inAll + CONNECTIONS) * (FULL_TOKENS - READ_FOR_A_CHANGE);
const passwords = HASH_SLOTS * PASSWORD;

it('comes to no more than nine tenths of the heap, and than the container has, with every limit reached at once', () => {
  const inHeap = sumOf(heap) + fullMaps;
  const isWithin = { heap: inHeap <= 0.9 * heapOf(CONTAINER), container: PROCESS + inHeap + sumOf(outside) + passwords <= CONTAINER };
  expect({ heap, outside, isWithin }).toEqual({ heap, outside, isWithin: { heap: true, container: true } });
});

// A server set to 512M with every limit reached in one moment runs out of
// memory, by what an import holds beside the file it reads. An ordinary table
// comes to a small part of all this.
it('comes to 10 MB more than a server set to 512M has, with ordinary maps and no password being checked', () => {
  const past = PROCESS + sumOf(heap) + sumOf(outside) - SMALL_CONTAINER;
  const isHeapWithin = sumOf(heap) <= 0.9 * heapOf(SMALL_CONTAINER);
  expect({ heap, outside, isHeapWithin, isPastBy: Math.ceil(past / MB) * MB }).toEqual({ heap, outside, isHeapWithin: true, isPastBy: PAST_THE_SMALL_CONTAINER });
});

it('counts a Universal VTT file that is read as what the places it takes have', () => {
  expect(MAX_UVTT_BYTES_ONCE_READ).toBeLessThanOrEqual(READING.inAll * MAP);
});
