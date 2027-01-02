/**
 * Work that waits holds nothing as large as a map: not while it waits for a
 * place or for room, nor for a map's turn, nor for the thread. Many tables of
 * one person's ask for the same thing at once, and what the server has in
 * memory of their maps is looked at while they wait.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { heldNow, noteAfresh, type Held } from '../../__tests__/helpers/heldInMemory';
import { manyTables, MINE, RAT, type ManyTables, type OneTable } from '../../__tests__/helpers/manyTables';
import { soon } from '../../__tests__/helpers/foggedTable';
import { prisma } from '../../__tests__/helpers/db';
import { TOO_MANY } from '../../middleware/oneAfterAnother';
import { backgroundWork } from '../../utils/backgroundWork';
import { THREAD_HELD } from '../../utils/inSteps';
import { inRoom, LONG_WORK_LIMITS, piecesWaiting, READING, ROOMS } from '../../utils/longWork';
import { inMapTurn, MAP_TURN_LIMITS, writersWaitingFor } from '../../utils/mapTokens';
import { readWalls } from '../../utils/prisma-json';
import { bytesOfBody, bytesUnderWay, UNDER_WAY } from '../../utils/underWay';
import { DRAG_SIGHTS_KEPT, dragSightsKept } from '../handlers/tokens';
import { clearState, setState } from '../initiativeState';
import { mapsWithUntoldNews } from '../shared';
import { applyRoleToLiveSockets } from '../utils';

jest.mock('../../config/prismaClient', () => jest.requireActual('../../__tests__/helpers/heldInMemory').watchedClients());
jest.mock('../../utils/raycasting', () => jest.requireActual('../../__tests__/helpers/heldInMemory').watchedCasts());

const TEST_MS = 60_000;
jest.setTimeout(TEST_MS);

const TABLES = 10;
const NOTHING: Pick<Held, 'columns' | 'casts'> = { columns: {}, casts: 0 };
let many: ManyTables;
beforeAll(async () => { many = await manyTables('held-while-waiting', TABLES); });
afterAll(async () => { await many?.close(); });
beforeEach(() => {
  // Each test holds things up until it has looked at what waits, which on a slow machine takes longer than the seven
  // seconds a change of a map waits. What becomes of one given up on is asked in dropsNotMade.integration.test.ts.
  for (const limit of ['waitMs', 'connectMs', 'tellMs'] as const) jest.replaceProperty(MAP_TURN_LIMITS, limit, TEST_MS);
  jest.replaceProperty(LONG_WORK_LIMITS, 'waitMs', TEST_MS);
});
afterEach(async () => {
  jest.restoreAllMocks();
  for (const { campaignId } of many.tables) clearState(campaignId);
  // What the pages are told of one test's changes is not to be waited for by the next.
  await backgroundWork.finished();
});

const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
const maps = ({ campaignId, mapId }: OneTable, rest = '') => `/api/campaigns/${campaignId}/maps/${mapId}${rest}`;

/** Work that has begun and goes on until it is let go. */
function going() {
  let letGo = () => { /* set below */ };
  const held = new Promise<void>((resolve) => { letGo = resolve; });
  return { held, letGo: () => { letGo(); } };
}

/** All the room the GM's tables have, taken until it is let go, with every piece of work a long one. */
async function noRoomLeft(): Promise<() => Promise<void>> {
  jest.replaceProperty(THREAD_HELD, 'atMostMs', 0);
  const { held, letGo } = going();
  let taken = 0;
  const pieces = Array.from({ length: ROOMS.ofOwner }, () => inRoom(many.tables[0].campaignId, async (workOut) => {
    await workOut((function* () { yield; })());
    taken += 1;
    await held;
  }));
  await soon(() => taken === ROOMS.ofOwner);
  return async () => {
    letGo();
    await Promise.all(pieces);
  };
}

/** All the places they have to read in, taken so. */
async function noPlaceLeft(): Promise<() => Promise<void>> {
  const { held, letGo } = going();
  let taken = 0;
  const pieces = Array.from({ length: READING.ofOwner }, () => inRoom(many.tables[0].campaignId, async () => {
    taken += 1;
    await held;
  }));
  await soon(() => taken === READING.ofOwner);
  return async () => {
    letGo();
    await Promise.all(pieces);
  };
}

/** Until all that was asked has come to wait: some piece has, and no more has for a second. */
async function allWaiting(): Promise<void> {
  await soon(() => piecesWaiting() > 0);
  let waited = -1;
  for (let tries = 0; tries < 20 && waited !== piecesWaiting(); tries += 1) {
    waited = piecesWaiting();
    await pause(1000);
  }
}

const what = ({ columns, casts }: Held) => ({ columns, casts });
/** A fight of the player's token and the GM's rat, which each change of either is told of. */
const fight = ({ campaignId, mapId }: OneTable) => setState(campaignId, {
  active: true, round: 1, currentTokenId: MINE,
  combatants: [MINE, RAT].map((tokenId, i) => ({
    tokenId, mapId, name: tokenId, imageUrl: '', initiative: 20 - i, hp: null, type: 'npc', disposition: null, characterId: null,
  })),
});

/** What is asked at each table, and whether it has come to its end there. */
interface Asked { ask: (at: OneTable) => unknown; isDone: (at: OneTable) => boolean; over?: Record<string, unknown> }
const heardOf = (tokenId: string) => ({ player }: OneTable) => player.storyOf(tokenId).length > 0;
const heard = (event: string) => ({ player }: OneTable) => player.events(event).length > 0;

const WHAT_WAITS: Array<[string, Asked]> = [
  ['whom a token’s drop is told to', {
    ask: ({ gm, mapId }) => gm.client.emit('token.move.end', { mapId, tokenId: RAT, x: 13, y: 11 }), isDone: heardOf(RAT),
  }],
  ['whom a change of the fog is told to', {
    ask: ({ gm, mapId }) => gm.client.emit('fog:operation', { mapId, operation: { op: 'reveal_all' } }), isDone: heardOf(RAT), over: { fogEnabled: true },
  }],
  ['the map sent again to a table whose light changed', {
    ask: ({ gm, mapId }) => gm.client.emit('light:add', { mapId, light: { id: randomUUID(), x: 600, y: 2475, brightRadius: 4, dimRadius: 8, color: '#ffcc66', enabled: true } }),
    isDone: heard('light:added'),
  }],
  ['the order of a fight, sent to the table', {
    ask: ({ gm, mapId }) => gm.client.emit('initiative.set', { mapId, tokenId: RAT, value: 3 }), isDone: heard('initiative.state'),
  }],
];

describe.each<[string, () => Promise<() => Promise<void>>]>([['room to go on in', noRoomLeft], ['place to read a map in', noPlaceLeft]])('nothing of a map is held while there is no %s, by', (_which, noneLeft) => {
  it.each(WHAT_WAITS)('%s', async (_what, { ask, isDone, over }) => {
    await many.set(over);
    many.tables.forEach(fight);
    const letGo = await noneLeft();
    noteAfresh();
    const before = await heldNow();
    for (const table of many.tables) ask(table);
    await allWaiting();
    const [waitingNow, waiting, done] = [piecesWaiting(), await heldNow(), many.tables.filter(isDone)];
    await letGo();
    expect(done).toEqual([]);
    // One person's drops are looked up one after another, and the rest have the order of the fight sent besides.
    expect(waitingNow).toBeGreaterThan(0);
    await soon(() => many.tables.every(isDone));
    expect(many.tables.filter(isDone)).toHaveLength(TABLES);
    expect(what(waiting)).toEqual(NOTHING);
    expect(waiting.heapMb - before.heapMb).toBeLessThan(4);
  });
});

/** Requests of the GM's that change something at a table, and are answered whatever the pages of it wait for. */
const GM_CHANGES: Array<[string, (at: OneTable) => PromiseLike<{ status: number }>]> = [
  ['a token added', (at) => many.rest.gm.post(maps(at, '/tokens')).send({ name: 'Crate', imageUrl: '', position: { x: 11, y: 11 }, size: { width: 1, height: 1 }, layer: 'token' })],
  ['a token taken away', (at) => many.rest.gm.delete(maps(at, `/tokens/${RAT}`))],
  ['the map’s settings', (at) => many.rest.gm.put(maps(at)).send({ globalIllumination: false })],
  ['its walls', (at) => many.rest.gm.put(maps(at, '/walls')).send({ segments: [{ id: randomUUID(), x1: 10, y1: 10, x2: 200, y2: 10, type: 'wall' }] })],
  ['a member’s role', (at) => many.rest.gm.put(`/api/campaigns/${at.campaignId}/members/${many.playerId}/role`).send({ role: 'SPECTATOR' })],
];

it.each(GM_CHANGES)('%s is answered while there is no room for the order of the fight to be sent in, with nothing held', async (_what, change) => {
  await many.set();
  many.tables.forEach(fight);
  const letGo = await noRoomLeft();
  noteAfresh();
  const answers: number[] = [];
  const asked = many.tables.map((table) => change(table).then(({ status }) => { answers.push(status); }));
  try {
    await soon(() => answers.length === TABLES);
    // The pages are told a moment later, and then what they are told of waits too.
    await allWaiting();
    const waiting = await heldNow();
    expect(answers.map((status) => status < 300)).toEqual(many.tables.map(() => true));
    expect(what(waiting)).toEqual(NOTHING);
  } finally {
    await letGo();
    await Promise.all(asked);
    await prisma.campaignMembership.updateMany({ where: { userId: many.playerId }, data: { role: 'PLAYER' } });
    for (const { campaignId } of many.tables) await applyRoleToLiveSockets(many.playerId, campaignId, 'PLAYER');
  }
});

it('nothing of a map is held by what waits for its turn', async () => {
  await many.set();
  const [table] = many.tables;
  const { held, letGo } = going();
  const turn = inMapTurn(table.campaignId, table.mapId, () => held);
  noteAfresh();
  const answers = [
    ...Array.from({ length: 10 }, (_, i) => many.rest.gm.post(maps(table, '/tokens')).send({ name: `Crate ${i}`, imageUrl: '', position: { x: 11, y: 11 }, size: { width: 1, height: 1 }, layer: 'token' })),
    ...Array.from({ length: 10 }, (_, i) => many.rest.gm.put(maps(table)).send({ name: `Cellar ${i}` })),
    many.rest.player.put(maps(table, `/tokens/${MINE}`)).send({ position: { x: 9, y: 9 } }),
  ].map((asked) => asked.then(({ status }) => status));
  for (let i = 0; i < 10; i += 1) table.gm.client.emit('token.move.end', { mapId: table.mapId, tokenId: RAT, x: 13, y: 11 });
  // The drops of one token are judged one after another, so one of them waits here.
  await soon(() => writersWaitingFor(table.mapId) === 22);
  const [writers, waiting] = [writersWaitingFor(table.mapId), await heldNow()];
  letGo();
  expect(writers).toBe(22);
  await turn;
  expect((await Promise.all(answers)).filter((status) => status >= 300)).toEqual([]);
  expect(what(waiting)).toEqual(NOTHING);
});

it('a player’s drags, doors and maps asked for hold nothing of a map while there is no room', async () => {
  await many.set();
  const doors = await Promise.all(many.tables.map(async ({ mapId }) => {
    const [door] = readWalls((await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { wallSegments: true } })).wallSegments);
    return { ...door, type: 'door-open' };
  }));
  const letGo = await noRoomLeft();
  noteAfresh();
  const answers: Array<Promise<number>> = [];
  for (const [i, table] of many.tables.entries()) {
    const { player, mapId } = table;
    player.client.emit('token.move.start', { mapId, tokenId: MINE });
    for (let frame = 0; frame < 5; frame += 1) player.client.emit('token.move', { mapId, tokenId: MINE, x: 10 + frame / 10, y: 10 });
    player.client.emit('wall:update', { mapId, segment: doors[i] });
    player.client.emit('lights:request', { mapId });
    answers.push(many.rest.player.get(maps(table)).then(({ status }) => status));
  }
  await pause(1500);
  const opened = heard('wall:updated');
  const [waiting, open] = [await heldNow(), many.tables.filter(opened)];
  await letGo();
  expect(await Promise.all(answers)).toEqual(many.tables.map(() => 200));
  expect(open).toEqual([]);
  await soon(() => many.tables.every(opened));
  expect(many.tables.filter(opened)).toHaveLength(TABLES);
  expect(what(waiting)).toEqual(NOTHING);
});

it('a map asked for is not waited for longer than a while, and its asker is told to ask again', async () => {
  await many.set();
  const letGo = await noPlaceLeft();
  jest.replaceProperty(LONG_WORK_LIMITS, 'waitMs', 200);
  const [table] = many.tables;
  const answers = await Promise.all(['', '/lights'].map((rest) => many.rest.player.get(maps(table, rest))));
  await letGo();
  const said = [503, 'The map could not be read just then. Try again in a moment.'];
  expect(answers.map(({ status, body }) => [status, body.message])).toEqual([said, said]);
  expect((await many.rest.player.get(maps(table))).status).toBe(200);
});

it('a map’s turn is given back where its pages could not be told in time for want of a place, and they are told later', async () => {
  await many.set();
  const letGo = await noPlaceLeft();
  jest.replaceProperty(LONG_WORK_LIMITS, 'waitMs', 200);
  const [table] = many.tables;
  table.gm.client.emit('light:add', { mapId: table.mapId, light: { id: randomUUID(), x: 600, y: 2475, brightRadius: 4, dimRadius: 8, color: '#ffcc66', enabled: true } });
  await soon(() => mapsWithUntoldNews().includes(table.mapId));
  // Another change of the map is made meanwhile.
  const { status } = await many.rest.gm.put(maps(table, '/walls')).send({ segments: [] });
  const told = () => table.player.events('light:added', 'lights:replaced').length;
  const before = told();
  await letGo();
  expect([status, before]).toEqual([200, 0]);
  await soon(() => told() > 0 && mapsWithUntoldNews().length === 0);
  expect([told(), mapsWithUntoldNews()]).toEqual([1, []]);
});

it('what one person has sent and is not answered yet is limited, and one more is refused with nothing changed', async () => {
  await many.set();
  const [table] = many.tables;
  const { held, letGo } = going();
  const turn = inMapTurn(table.campaignId, table.mapId, () => held);
  const before = bytesUnderWay();
  const walls = (y: number) => ({ segments: Array.from({ length: 1000 }, () => ({ id: randomUUID(), x1: 10, y1: y, x2: 200, y2: y, type: 'wall' })) });
  const one = bytesOfBody(walls(10), JSON.stringify(walls(10)).length);
  jest.replaceProperty(UNDER_WAY, 'ofOne', 2.5 * one);
  const send = (y: number) => many.rest.gm.put(maps(table, '/walls')).send(walls(y));
  const waiting = [10, 20].map((y) => send(y).then(({ status }) => status));
  await soon(() => writersWaitingFor(table.mapId) === 2);
  const taken = bytesUnderWay() - before;
  const refused = await send(30);
  // Somebody else's are counted by themselves, and what is only read is not.
  const another = many.rest.player.put(maps(table, `/tokens/${MINE}`)).send({ position: { x: 9, y: 9 } }).then(({ status }) => status);
  const read = await many.rest.gm.get(maps(table, '/walls'));
  letGo();
  await turn;
  expect(taken).toBeGreaterThan(1.9 * one);
  expect([refused.status, refused.body, refused.headers['retry-after']]).toEqual([429, { error: 'Too Many Requests', message: TOO_MANY.change }, undefined]);
  expect([...await Promise.all(waiting), await another, read.status]).toEqual([200, 200, 200, 200]);
  const { wallSegments } = await prisma.map.findUniqueOrThrow({ where: { id: table.mapId }, select: { wallSegments: true } });
  expect(readWalls(wallSegments).map(({ y1 }) => y1)).not.toContain(30);
  await soon(() => bytesUnderWay() === before);
  expect(bytesUnderWay()).toBe(before);
});

it('what is kept of drags takes so much and no more, and one that was let go is decided again', async () => {
  await many.set();
  jest.replaceProperty(DRAG_SIGHTS_KEPT, 'atMostBytes', 70_000);
  const told = (what: string) => many.tables.filter(({ player }) => player.storyOf(RAT).includes(what));
  const all = (event: string, to: Record<string, unknown> = {}) => { for (const { gm, mapId } of many.tables) gm.client.emit(event, { mapId, tokenId: RAT, ...to }); };
  all('token.move.start');
  await soon(() => told('start').length === TABLES);
  const kept = dragSightsKept();
  expect(told('start')).toHaveLength(TABLES);
  expect(kept).toBeGreaterThan(20_000);
  expect(kept).toBeLessThanOrEqual(70_000);
  all('token.move', { x: 14, y: 10 });
  await soon(() => told('moved 14,10').length === TABLES);
  expect(told('moved 14,10')).toHaveLength(TABLES);
  all('token.move.end', { x: 14, y: 10 });
  await soon(() => dragSightsKept() === 0);
  expect(dragSightsKept()).toBe(0);
});
