/**
 * What a player sees of a lit map is worked out a step at a time wherever one
 * event or request asks for it: others are seen to in between, one member's
 * wait for each other, and none is worked out while the map is locked.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { setFlagsFromString } from 'v8';
import { runInNewContext } from 'vm';
import type { Prisma } from '@prisma/client';
import { foggedTable, soon, square, token, type FoggedTable } from '../../__tests__/helpers/foggedTable';
import { prisma } from '../../__tests__/helpers/db';
import { whenPagesAreRead } from '../../__tests__/helpers/tellingReads';
import { prisma as appPrisma } from '../../config/database';
import { canReadAssetById } from '../../services/permissions';
import type { LightSource, WallSegment } from '../../types/walls';
import { THREAD_HELD } from '../../utils/inSteps';
import * as mapTokens from '../../utils/mapTokens';
import { toJson } from '../../utils/prisma-json';
import * as raycasting from '../../utils/raycasting';
import { TURN_KEPT, WAITING_AT_MOST } from '../../utils/turnQueue';
import * as spiritLayer from '../../utils/spirit-layer';
import { DRAG_DECISION_MS, DRAG_LIMITS } from '../handlers/tokens';
import { clearState, type CombatState } from '../initiativeState';
import { TOO_MANY_WAITING } from '../mapAccess';
import { playersToldOfRoll } from '../tokenRolls';

jest.setTimeout(30000);

let table: FoggedTable;
beforeAll(async () => { table = await foggedTable('sight-gives-way'); });
afterAll(async () => { await table?.close(); });
/** Whether the watch of a test's casts goes on. */
let going = false;
afterEach(() => { going = false; jest.restoreAllMocks(); clearState(table.campaignId); });

const [SCOUT, RAT, BAT] = ['scout', 'rat', 'bat'];
const DOOR: WallSegment = { id: randomUUID(), x1: 500, y1: 200, x2: 500, y2: 300, type: 'door-closed' };
const wall = (x: number, y1: number, y2: number): WallSegment => ({ id: randomUUID(), x1: x, y1, x2: x, y2, type: 'wall' });
const lamp = (x: number): LightSource => ({ id: randomUUID(), x, y: 250, brightRadius: 1, dimRadius: 3, color: '#ffcc66', enabled: true });

/** Two rooms with a door between them, and a wall in a corner where none was before, so no sight of the map is known already. */
let corners = 0;
function walls() {
  corners += 1;
  return toJson([wall(500, 0, 200), DOOR, wall(500, 300, 500), wall(990 - corners, 0, 10)]);
}
const otherWalls = () => prisma.map.update({ where: { id: table.mapId }, data: { wallSegments: walls() } });

/** The two rooms with a light in each: the player's token and the rat in one, the bat in the other. */
async function open(over: Record<string, unknown> = {}): Promise<void> {
  await table.set({
    fogEnabled: false, lightingEnabled: true, lights: toJson([lamp(250), lamp(750)]),
    wallSegments: walls(),
    tokens: [token(SCOUT, 6, 4, { controlledBy: table.ids.player }), token(RAT, 5, 5), token(BAT, 14, 4)],
    ...over,
  });
}
const say = (who: 'gm' | 'player', event: string, data: Record<string, unknown> = {}) => { table[who].client.emit(event, { mapId: table.mapId, ...data }); };

interface Casts {
  /** How many were made, how many at most at once, and how many while a map was locked. */
  made: number;
  most: number;
  locked: number;
  /** How often others had the thread while one was made. */
  others: number;
}

/** Has each cast of sight go on for twenty steps more, or as long as `forMs`, and counts who has the thread meanwhile. */
function castsWatched(forMs = 0): Casts {
  jest.replaceProperty(THREAD_HELD, 'atMostMs', 0);
  const seen: Casts = { made: 0, most: 0, locked: 0, others: 0 };
  going = true;
  let [casting, locks] = [0, 0];
  const cast = raycasting.visibilityInSteps;
  jest.spyOn(raycasting, 'visibilityInSteps').mockImplementation(function* (...of) {
    seen.made += 1;
    if (locks > 0) seen.locked += 1;
    casting += 1;
    seen.most = Math.max(seen.most, casting);
    const until = performance.now() + forMs;
    try {
      for (let step = 0; step < 20 || performance.now() < until; step += 1) yield;
      return yield* cast(...of);
    } finally {
      casting -= 1;
    }
  });
  const other = () => { if (casting > 0) seen.others += 1; if (going) setImmediate(other); };
  setImmediate(other);
  const lock = mapTokens.withMapsLocked;
  jest.spyOn(mapTokens, 'withMapsLocked').mockImplementation(<T>(ids: string[], fn: (tx: Prisma.TransactionClient) => Promise<T>, change?: mapTokens.MapChange<T>) => (
    lock(ids, async (tx) => {
      locks += 1;
      try {
        return await fn(tx);
      } finally {
        locks -= 1;
      }
    }, change)
  ));
  return seen;
}
/** Sight was worked out, with others seen to at each of the twenty steps of every cast, and never in a map's lock. */
function expectGaveWay(seen: Casts): void {
  expect(seen.made).toBeGreaterThan(0);
  expect(seen.others).toBeGreaterThanOrEqual(seen.made * 20);
  expect(seen.locked).toBe(0);
}
const add = (tokenId: string) => table.told(() => say('gm', 'initiative.add', { tokenId }));

describe('others are seen to while sight is worked out for', () => {
  it.each<[string, () => Promise<() => Promise<unknown>>, Record<string, unknown>?]>([
    ['the initiative order a page asks for', async () => {
      await add(BAT);
      await otherWalls();
      return () => table.told(() => say('player', 'initiative.request_state'), { gm: 0, player: 1 });
    }],
    ['the order sent to everyone', async () => () => add(BAT)],
    ['a roll of a creature’s', async () => () => playersToldOfRoll(table.campaignId, table.mapId, RAT)],
    ['the picture of a token', async () => {
      const picture = await prisma.asset.create({
        data: { type: 'TOKEN', scope: 'USER', uploadedById: table.ids.gm, filename: 'p.png', originalName: 'p.png', mimeType: 'image/png', fileSize: 1, filePath: '/nowhere/p.png', name: 'p' },
      });
      await prisma.map.update({ where: { id: table.mapId }, data: { tokens: toJson([
        token(SCOUT, 6, 4, { controlledBy: table.ids.player }), token(RAT, 5, 5, { imageUrl: `/api/assets/tokens/${picture.id}` }),
      ]) } });
      return async () => {
        const isTheirs = await Promise.all([table.ids.player, table.ids.other].map((userId) => canReadAssetById(picture.id, userId, false)));
        await prisma.asset.delete({ where: { id: picture.id } });
        expect(isTheirs).toEqual([true, false]);
      };
    }],
    ['a door a player tries', async () => () => table.told(() => say('player', 'wall:update', { segment: { ...DOOR, type: 'door-open' } }), { gm: 0, player: 2 })],
    ['a token a player who may not move it picks up', async () => () => table.told(() => say('player', 'token.move.start', { tokenId: RAT }), { gm: 0, player: 1 })],
    ['who sees a token being dragged', async () => async () => {
      say('gm', 'token.move.start', { tokenId: RAT });
      await table.player.came(1, 'token.move.start');
      expect(table.player.storyOf(RAT)).toContain('start');
    }],
    ['the fog a page asks for', async () => () => table.told(() => say('player', 'fog:request_state'), { gm: 0, player: 1 }), { fogEnabled: true, revealed: [square(5, 5)] }],
  ])('%s', async (_what, prepare, over = {}) => {
    await open(over);
    const ask = await prepare();
    const seen = castsWatched();
    await ask();
    expectGaveWay(seen);
  });
});

it('one member’s events that ask for it wait for each other', async () => {
  await open();
  const seen = castsWatched();
  await table.told(() => {
    for (const tokenId of [RAT, BAT, RAT]) say('player', 'token.move.start', { tokenId });
    say('player', 'token.move.end', { tokenId: RAT, x: 4, y: 4 });
    say('player', 'initiative.request_state');
  }, { gm: 0, player: 4 });
  expectGaveWay(seen);
  expect(seen.most).toBe(1);
});

it('one member’s event that hangs keeps their others waiting for so long and no longer', async () => {
  await open();
  jest.replaceProperty(TURN_KEPT, 'atMostMs', 200);
  const asked = jest.spyOn(spiritLayer, 'tokenNamed').mockReturnValueOnce(new Promise<undefined>(() => { /* a read that hangs */ }));
  say('player', 'token.move.start', { tokenId: RAT });
  await soon(() => asked.mock.calls.length > 0);
  say('player', 'token.move.start', { tokenId: BAT });
  await table.player.came(2, 'error');
  expect(table.player.events('error').map(({ data }) => data)).toEqual([{ message: 'Failed to start token movement. Try again in a moment.' }, { message: 'Token not found' }]);
});

it('past so many that wait, a member’s event is refused, and a door is put back on their page', async () => {
  await open();
  let answer = () => { /* set below */ };
  const long = new Promise<undefined>((resolve) => { answer = () => { resolve(undefined); }; });
  const asked = jest.spyOn(spiritLayer, 'tokenNamed').mockReturnValueOnce(long);
  say('player', 'token.move.start', { tokenId: SCOUT });
  await soon(() => asked.mock.calls.length > 0);
  // They wait for the one that takes long, each of another token, as one token's take turns before this. The door is tried after them.
  for (let i = 0; i < WAITING_AT_MOST; i += 1) say('player', 'token.move.start', { tokenId: `none-${i}` });
  say('player', 'ping');
  await table.player.came(1, 'pong');
  say('player', 'wall:update', { segment: { ...DOOR, type: 'door-open' } });
  await table.player.came(1, 'wall:updated');
  expect(table.player.events('error').map(({ data }) => data)).toEqual([{ message: TOO_MANY_WAITING.refused }]);
  expect(table.player.events('wall:updated').map(({ data }) => (data as { segment: WallSegment }).segment.type)).toEqual(['door-closed']);
  expect(table.other.events('wall:updated')).toEqual([]);
  answer();
  await table.player.came(WAITING_AT_MOST + 2, 'error');
});

describe('a token that is another’s by the time the map is locked for its player', () => {
  const GUIDE = token('guide', 3, 5);
  const TAKEN = token(SCOUT, 6, 4);
  /** Has the scout taken from its player right before the map is locked, with only these left to them. */
  function takenFirst(left: ReturnType<typeof token>[]): void {
    const lock = mapTokens.withMapsLocked;
    jest.spyOn(mapTokens, 'withMapsLocked').mockImplementationOnce(async <T>(ids: string[], fn: (tx: Prisma.TransactionClient) => Promise<T>, change?: mapTokens.MapChange<T>) => {
      await prisma.map.update({ where: { id: table.mapId }, data: { tokens: toJson([TAKEN, ...left.map((t) => ({ ...t, controlledBy: table.ids.player }))]) } });
      return lock(ids, fn, change);
    });
  }
  const refusals = () => table.player.events('error').map(({ data }) => (data as { message: string }).message);

  it.each<[string, ReturnType<typeof token>[], string, number, number]>([
    // Put back on their page too, where they are sent it.
    ['is not theirs to move, where they see it', [GUIDE], 'You do not have permission to move this token', 403, 2],
    ['is no token to them, where they do not', [token('guide', 14, 5)], 'Token not found', 404, 1],
  ])('%s, and what they see is worked out with the lock given back', async (_what, left, refusal, status, sent) => {
    await open();
    let seen = castsWatched();
    takenFirst(left);
    await table.told(() => {
      say('player', 'token.move.start', { tokenId: SCOUT });
      say('player', 'token.move.end', { tokenId: SCOUT, x: 7, y: 4 });
    }, { gm: 0, player: sent });
    expect(refusals()).toEqual([refusal]);
    expectGaveWay(seen);
    expect((await table.stored(SCOUT))?.position).toEqual({ x: 6, y: 4 });

    jest.restoreAllMocks();
    await open();
    seen = castsWatched();
    takenFirst(left);
    const res = await table.rest.player.put(`/api/campaigns/${table.campaignId}/maps/${table.mapId}/tokens/${SCOUT}`).send({ position: { x: 7, y: 4 } });
    expect(res.status).toBe(status);
    expectGaveWay(seen);
    expect((await table.stored(SCOUT))?.position).toEqual({ x: 6, y: 4 });
  });
});

describe('who sees the tokens one carrier picks up', () => {
  const picked = (...ids: string[]) => { for (const tokenId of ids) say('gm', 'token.move.start', { tokenId }); };
  /** Has the first read of who sees a token held until it is let go. */
  function firstHeld() {
    let letGo = () => { /* set below */ };
    const held = new Promise<void>((resolve) => { letGo = resolve; });
    let isFirst = true;
    const reads = whenPagesAreRead(async (read) => {
      if (isFirst) {
        isFirst = false;
        await held;
      }
      return read();
    });
    return { reads, letGo };
  }

  it('is worked out for one of them at a time, with nothing read for the others', async () => {
    await open();
    const { reads, letGo } = firstHeld();
    picked(RAT, SCOUT, BAT);
    await soon(() => reads.calls > 0);
    // Long enough for the others to be read, were they to be.
    say('gm', 'ping');
    await table.gm.came(1, 'pong');
    await new Promise((resolve) => { setTimeout(resolve, 100); });
    expect(reads.calls).toBe(1);
    const seen = castsWatched();
    letGo();
    await table.player.came(2, 'token.move.start');
    await soon(() => reads.calls === 3);
    expect(seen.most).toBeLessThanOrEqual(1);
    // The bat is in the other room.
    expect([RAT, SCOUT, BAT].map((id) => table.player.storyOf(id))).toEqual([['start'], ['start'], []]);
  });

  it('is not worked out past so many that wait: they are told so, and nobody is sent the frames', async () => {
    await open();
    let [found, onPlane] = [() => { /* set below */ }, () => { /* set below */ }];
    const known = spiritLayer.tokenNamed;
    const named = jest.spyOn(spiritLayer, 'tokenNamed')
      .mockImplementationOnce(known)
      .mockReturnValueOnce(new Promise((resolve) => { found = () => { resolve(undefined); }; }));
    const plane = jest.spyOn(spiritLayer, 'canActOnTokenPlane').mockReturnValueOnce(new Promise((resolve) => { onPlane = () => { resolve(true); }; }));
    picked(RAT);
    await soon(() => plane.mock.calls.length > 0);
    // The first of these has the turn, and as many as may wait do.
    picked(...Array.from({ length: WAITING_AT_MOST + 1 }, (_, i) => `none-${i}`));
    await soon(() => named.mock.calls.length > 1);
    say('gm', 'ping');
    await table.gm.came(1, 'pong');
    onPlane();
    await table.gm.came(1, 'error');
    expect(table.gm.events('error').map(({ data }) => data)).toEqual([{ message: TOO_MANY_WAITING.refused }]);
    say('gm', 'token.move', { tokenId: RAT, x: 4, y: 5 });
    found();
    await table.gm.came(WAITING_AT_MOST + 2, 'error');
    expect(table.player.storyOf(RAT)).toEqual([]);
    // It is put down where they carried it all the same.
    await table.told(() => say('gm', 'token.move.end', { tokenId: RAT, x: 4, y: 5 }), { player: 2 });
    expect(table.player.storyOf(RAT)).toEqual(['moved 4,5', 'appeared 4,5']);
  });

  it('is not worked out for a carrier who has gone', async () => {
    await open();
    const { reads, letGo } = firstHeld();
    const carrier = await table.connect('gm');
    carrier.client.emit('token.move.start', { mapId: table.mapId, tokenId: RAT });
    carrier.client.emit('token.move.start', { mapId: table.mapId, tokenId: SCOUT });
    await soon(() => reads.calls > 0);
    carrier.client.emit('ping');
    await carrier.came(1, 'pong');
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    carrier.client.disconnect();
    const cast = castsWatched();
    letGo();
    await table.settled();
    expect(cast.made).toBe(0);
    expect(table.player.storyOf(RAT)).toEqual([]);
  });
});

it('a token put down past so many that wait goes back where it stands, on every page it was carried across', async () => {
  await open();
  say('gm', 'token.move.start', { tokenId: RAT });
  await table.player.toldOf(RAT, 1);
  say('gm', 'token.move', { tokenId: RAT, x: 4, y: 5 });
  expect(await table.player.toldOf(RAT, 2)).toEqual(['start', 'moved 4,5']);
  table.gm.clear();
  let found = () => { /* set below */ };
  const named = jest.spyOn(spiritLayer, 'tokenNamed').mockReturnValueOnce(new Promise((resolve) => { found = () => { resolve(undefined); }; }));
  // From another page of theirs: one that picks up so many tokens lets go of the first.
  const second = await table.connect('gm');
  for (let i = 0; i <= WAITING_AT_MOST; i += 1) second.client.emit('token.move.start', { mapId: table.mapId, tokenId: `none-${i}` });
  await soon(() => named.mock.calls.length > 0);
  second.client.emit('ping');
  await second.came(1, 'pong');
  await new Promise((resolve) => { setTimeout(resolve, 100); });
  say('gm', 'token.move.end', { tokenId: RAT, x: 4, y: 4 });
  expect(await table.player.toldOf(RAT, 3)).toEqual(['start', 'moved 4,5', 'moved 5,5']);
  expect(table.gm.events('error', 'token.moved').map(({ event, data }) => [event, data])).toEqual([
    ['error', { message: TOO_MANY_WAITING.refused }], ['token.moved', { tokenId: RAT, mapId: table.mapId, x: 5, y: 5, movedBy: null }],
  ]);
  found();
  await second.came(WAITING_AT_MOST + 1, 'error');
  second.client.disconnect();
  expect((await table.stored(RAT))?.position).toEqual({ x: 5, y: 5 });
});

describe('the frames of a drag', () => {
  const carry = async (...xs: number[]) => {
    for (const x of xs) {
      say('gm', 'token.move', { tokenId: RAT, x, y: 5 });
      await new Promise((resolve) => { setTimeout(resolve, 40); });
    }
  };

  it('wait with nothing read while who sees the token is worked out, and the newest alone goes on', async () => {
    await open();
    let decide = () => { /* set below */ };
    const held = new Promise<void>((resolve) => { decide = resolve; });
    const deciding = whenPagesAreRead(async (read) => { await held; return read(); }, 1);
    say('gm', 'token.move.start', { tokenId: RAT });
    await soon(() => deciding.calls > 0);
    const reads = jest.spyOn(appPrisma.map, 'findUnique').mockClear();
    await carry(3, 4, 6, 7);
    expect(reads).not.toHaveBeenCalled();
    decide();
    expect(await table.player.toldOf(RAT, 2)).toEqual(['start', 'moved 7,5']);
  });

  it('are followed however long what the players see takes, which is not counted as a read that hangs', async () => {
    jest.replaceProperty(DRAG_LIMITS, 'decideMs', 200);
    await open();
    const seen = castsWatched(600);
    say('gm', 'token.move.start', { tokenId: RAT });
    await soon(() => seen.made > 0);
    await carry(4);
    expect(await table.player.toldOf(RAT, 2)).toEqual(['start', 'moved 4,5']);
    expectGaveWay(seen);
  });

  it('are kept from players there is no room left to keep the sight of, who are told where it is put down', async () => {
    jest.replaceProperty(DRAG_LIMITS, 'corners', 1);
    // Both players see the rat.
    await open({ tokens: [token(SCOUT, 6, 4, { controlledBy: table.ids.player }), token('guide', 3, 5, { controlledBy: table.ids.other }), token(RAT, 5, 5)] });
    const late = await table.connect('gm');
    late.clear();
    say('gm', 'token.move.start', { tokenId: RAT });
    await late.toldOf(RAT, 1);
    await carry(4);
    await late.toldOf(RAT, 2);
    const followed = [table.player, table.other].map((member) => member.storyOf(RAT));
    expect(followed).toContainEqual(['start', 'moved 4,5']);
    expect(followed).toContainEqual([]);
    expect(late.storyOf(RAT)).toEqual(['start', 'moved 4,5']);
    await table.told(() => say('gm', 'token.move.end', { tokenId: RAT, x: 7, y: 5 }), { player: 2, other: 2 });
    for (const member of [table.player, table.other, late]) expect(member.storyOf(RAT)).toContain('moved 7,5');
    late.client.disconnect();
  });

  it('are put back for a player who is followed no more, once another\'s sight has taken the room', async () => {
    jest.replaceProperty(DRAG_LIMITS, 'corners', 1);
    const GUIDE = token('guide', 3, 5, { controlledBy: table.ids.other });
    await open({ tokens: [token(SCOUT, 6, 4), GUIDE, token(RAT, 5, 5)] });
    const carrier = await table.connect('gm');
    const carried = (x: number) => { carrier.client.emit('token.move', { mapId: table.mapId, tokenId: RAT, x, y: 5 }); };
    carrier.client.emit('token.move.start', { mapId: table.mapId, tokenId: RAT });
    await table.other.toldOf(RAT, 1);
    carried(4);
    expect(await table.other.toldOf(RAT, 2)).toEqual(['start', 'moved 4,5']);
    // The player before them in the room is given a token of their own.
    await table.told(() => table.rest.gm.put(`/api/campaigns/${table.campaignId}/maps/${table.mapId}/tokens/${SCOUT}`).send({ controlledBy: table.ids.player }), { player: 1 });
    table.player.clear();
    table.other.clear();
    carried(7);
    expect(await table.player.toldOf(RAT, 2)).toEqual(['appeared 7,5', 'moved 7,5']);
    expect(table.other.storyOf(RAT)).toEqual([]);
    carrier.client.disconnect();
    expect(await table.other.toldOf(RAT, 1)).toContain('moved 5,5');
    expect((await table.player.toldOf(RAT, 3)).at(-1)).toBe('moved 5,5');
  });

  it.each([['its carrier left', false], ['it was put down off the map', true]])('are put back for a player a frame took it from, who was followed no more when %s', async (_how, isDropped) => {
    jest.replaceProperty(DRAG_LIMITS, 'corners', 1);
    const GUIDE = token('guide', 3, 5, { controlledBy: table.ids.other });
    await open({ tokens: [token(SCOUT, 6, 4), GUIDE, token(RAT, 5, 5)] });
    const carrier = await table.connect('gm');
    const carried = (x: number) => { carrier.client.emit('token.move', { mapId: table.mapId, tokenId: RAT, x, y: 5 }); };
    carrier.client.emit('token.move.start', { mapId: table.mapId, tokenId: RAT });
    await table.other.toldOf(RAT, 1);
    // Past the door, out of their sight.
    carried(14);
    expect(await table.other.toldOf(RAT, 2)).toEqual(['start', 'gone']);
    // The player before them in the room is given a token of their own.
    await table.told(() => table.rest.gm.put(`/api/campaigns/${table.campaignId}/maps/${table.mapId}/tokens/${SCOUT}`).send({ controlledBy: table.ids.player }), { player: 1 });
    table.player.clear();
    table.other.clear();
    carried(7);
    expect(await table.player.toldOf(RAT, 2)).toEqual(['appeared 7,5', 'moved 7,5']);
    expect(table.other.storyOf(RAT)).toEqual([]);
    if (isDropped) carrier.client.emit('token.move.end', { mapId: table.mapId, tokenId: RAT, x: 99, y: 5 });
    else carrier.client.disconnect();
    expect(await table.other.toldOf(RAT, 2)).toEqual(['appeared 5,5', 'moved 5,5']);
    carrier.client.disconnect();
  });

  it('are sent by what the players see for a second, and the token held for longer keeps none of it', async () => {
    const kept: Array<WeakRef<object>> = [];
    const sightOf = spiritLayer.tokenSight;
    jest.spyOn(spiritLayer, 'tokenSight').mockImplementation((...of) => {
      const sees = sightOf(...of);
      kept.push(new WeakRef(sees));
      return sees;
    });
    const keptNow = async () => {
      setFlagsFromString('--expose-gc');
      await new Promise((resolve) => { setImmediate(resolve); });
      runInNewContext('gc()');
      return kept.filter((sees) => sees.deref()).length;
    };
    await open();
    say('gm', 'token.move.start', { tokenId: RAT });
    await table.player.toldOf(RAT, 1);
    await carry(4);
    expect(await table.player.toldOf(RAT, 2)).toEqual(['start', 'moved 4,5']);
    expect(kept.length).toBeGreaterThan(0);
    await new Promise((resolve) => { setTimeout(resolve, DRAG_DECISION_MS + 100); });
    // The calls themselves are on record too.
    jest.restoreAllMocks();
    expect(await keptNow()).toBe(0);
    // It is followed all the same once it is carried on.
    await carry(6);
    expect((await table.player.toldOf(RAT, 3)).at(-1)).toBe('moved 6,5');
    say('gm', 'token.move.end', { tokenId: RAT, x: 6, y: 5 });
    await soon(() => table.player.storyOf(RAT).length >= 4);
  });
});

it('an order worked out while the fight goes on is not sent after the newer one', async () => {
  await open();
  await add(RAT);
  await otherWalls();
  const states = () => table.player.events('initiative.state').map(({ data }) => (data as CombatState).combatants.map((c) => c.tokenId));
  table.player.clear();
  const seen = castsWatched(150);
  await table.told(async () => {
    say('player', 'initiative.request_state');
    await soon(() => seen.made > 0);
    say('gm', 'initiative.add', { tokenId: BAT });
  }, { player: 1 });
  expect(states().at(-1)).toEqual(expect.arrayContaining([RAT, BAT]));
  expect(states().filter((order) => !order.includes(BAT))).toEqual([]);
});
