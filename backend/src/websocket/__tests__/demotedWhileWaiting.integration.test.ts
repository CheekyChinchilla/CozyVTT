/**
 * A change is judged by the role its sender has when it is made.
 *
 * An event waits for the other changes of its map before it writes. The role
 * was asked as it arrived and never again, so a GM who handed the seat over
 * while their edit stood in the line still made it, as the GM. Each such event
 * now ends as the same one from the member they have become. One whose sender
 * signed out while it stood there is not made at all.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import { MemoryStore } from 'express-session';
import type { Socket } from 'socket.io-client';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { askedWhileHeld } from '../../__tests__/helpers/lockWaits';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { ON_ITS_WAY_MS } from '../../__tests__/helpers/soon';
import { backgroundWork } from '../../utils/backgroundWork';
import { LIVE_CHANGE } from '../../services/changeThatWaits';
import { NOT_MADE } from '../../utils/refused';
import { MAP_TURN_LIMITS, tellInMapTurn, writersWaitingFor } from '../../utils/mapTokens';
import { toJson } from '../../utils/prisma-json';
import { SIGN_IN_ASKED } from '../../services/signedIn';
import { prisma as appPrisma } from '../../config/database';
import { WHISPER_RECIPIENT_REFUSAL } from '../../validators/chat';
import { NOT_IN_CAMPAIGN } from '../mapAccess';
import { getState, clearState, markPlayerRolled, playerHasRolled, setState } from '../initiativeState';
import { applyRoleToLiveSockets, clearCampaignFromLiveSockets, endLiveSockets } from '../utils';

jest.setTimeout(20000);

afterAll(() => { jest.restoreAllMocks(); });

let server: WsTestServer;
let gmId: string;
let playerId: string;
let campaignId: string;
let mapId: string;
let sender: Socket;
let senderCookie: string;
let player: Socket;

const WALL = { id: randomUUID(), x1: 100, y1: 100, x2: 200, y2: 100, type: 'wall' };
const DOOR = { id: randomUUID(), x1: 200, y1: 100, x2: 250, y2: 100, type: 'door-closed' };
const LOCKED = { id: randomUUID(), x1: 300, y1: 100, x2: 350, y2: 100, type: 'door-locked' };
const LIGHT = { id: randomUUID(), x: 100, y: 100, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true };
const TOKEN = { id: randomUUID(), name: 'Rook', position: { x: 2, y: 2 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: null };
const DRAWING = { kind: 'line', color: '#3d8bd9', width: 4, points: [[100, 100], [200, 200]] };
const DRAWING_ID = randomUUID();

beforeAll(async () => {
  const stamp = Date.now();
  gmId = (await createTestUser({ email: `demoted-gm-${stamp}@test.cozyvtt.local`, displayName: 'GM' })).id;
  playerId = (await createTestUser({ email: `demoted-player-${stamp}@test.cozyvtt.local`, displayName: 'Player' })).id;
  campaignId = (await createTestCampaign(gmId, { name: `Demoted ${stamp}` })).id;
  await prisma.campaignMembership.createMany({
    data: [{ userId: gmId, campaignId, role: 'GM', characterIds: [] }, { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] }],
  });
  server = await createWsTestServer();
  await signIn();
  player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
});

beforeEach(async () => {
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Demoted', imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: toJson([TOKEN]), annotations: [],
      fogEnabled: false, wallSegments: toJson([WALL, DOOR, LOCKED]), lights: toJson([LIGHT]),
      drawings: { create: { id: DRAWING_ID, authorId: gmId, ...DRAWING, kind: 'line', layer: 'MARKUP', audience: 'GM', sortKey: 1 } },
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId, status: 'ACTIVE', playersMayDraw: false } });
});

afterEach(async () => {
  for (const socket of [sender, player]) socket.offAny();
  await backgroundWork.finished();
  await become('GM');
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.delete({ where: { id: mapId } });
});

afterAll(async () => {
  for (const socket of [sender, player]) socket?.disconnect();
  await server?.close();
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

/** The sender's role, as the routes that change one, or take a member out, leave it. */
async function become(role: 'GM' | 'PLAYER' | 'SPECTATOR' | null): Promise<void> {
  const seat = { userId_campaignId: { userId: gmId, campaignId } };
  if (role === null) {
    await prisma.campaignMembership.delete({ where: seat });
    await clearCampaignFromLiveSockets(gmId, campaignId);
    hasLeft = true;
    return;
  }
  await prisma.campaignMembership.upsert({ where: seat, update: { role }, create: { userId: gmId, campaignId, role, characterIds: [] } });
  if (hasLeft) {
    sender.disconnect();
    await signIn();
    hasLeft = false;
  }
  await applyRoleToLiveSockets(gmId, campaignId, role);
}
/** Whether the sender has been taken out, or has signed out, and joins on a new connection next. */
let hasLeft = false;

async function signIn(): Promise<void> {
  senderCookie = await server.loginAs(gmId);
  sender = await server.connectAndAuth(senderCookie, campaignId);
}

/** End the sender's sign-in, and leave their connection open, as where the server has not come to it yet. */
async function signOut(): Promise<void> {
  await server.logout(senderCookie);
  hasLeft = true;
}

type Event = [event: string, data: object, acknowledged: boolean];

/** What an event is answered: through its acknowledgement, or as `error` where it takes none. */
async function answerOf(socket: Socket, [event, data, acknowledged]: Event): Promise<unknown> {
  if (acknowledged) return socket.timeout(ON_ITS_WAY_MS).emitWithAck(event, { mapId, ...data });
  const refused = waitForEvent<{ message: string }>(socket, 'error');
  socket.emit(event, { mapId, ...data });
  return refused;
}

/** Send `event` as the GM, and take the seat away while it waits for the map. */
const answerWhenDemoted = (event: Event, role: 'PLAYER' | 'SPECTATOR' | null = 'PLAYER'): Promise<unknown> => answerWhile(sender, event, () => become(role));

/** Send something, and make a change once it waits for the map. */
async function whileItWaits<T>(send: () => Promise<T>, meanwhile: () => Promise<unknown>): Promise<T> {
  let letGo!: () => void;
  const free = new Promise<void>((resolve) => { letGo = resolve; });
  let holding!: Promise<void>;
  await new Promise<void>((resolve) => { holding = tellInMapTurn(mapId, { campaignId, tell: () => { resolve(); return free; }, missed: () => undefined }); });
  try {
    const answer = send();
    for (let tries = 0; writersWaitingFor(mapId) === 0; tries += 1) {
      if (tries > 300) throw new Error('the event never reached the line of its map');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await meanwhile();
    letGo();
    return await answer;
  } finally {
    letGo();
    await holding;
  }
}

/** Send `event`, and make a change once it waits for the map: what it is answered. */
const answerWhile = (socket: Socket, event: Event, meanwhile: () => Promise<unknown>): Promise<unknown> => whileItWaits(() => answerOf(socket, event), meanwhile);

/** The same for an event that is answered with nothing: once the server has done with it. */
async function doneWhile(socket: Socket, [event, data]: Event, meanwhile: () => Promise<unknown>): Promise<void> {
  await whileItWaits(async () => { socket.emit(event, { mapId, ...data }); }, meanwhile);
  await server.quiet();
}

const everything = async () => {
  const { updatedAt: _updatedAt, ...map } = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, include: { drawings: { orderBy: { id: 'asc' } } } });
  return map;
};

const GM_EVENTS: Event[] = [
  ['wall:add', { segment: { ...WALL, id: randomUUID() } }, true],
  ['wall:remove', { segmentId: WALL.id }, false],
  ['wall:split', { segmentId: WALL.id, segments: [{ ...WALL, id: randomUUID() }] }, true],
  ['wall:update', { segment: { ...WALL, x2: 400 } }, false],
  ['wall:update', { segment: { ...LOCKED, type: 'door-open' } }, false],
  ['walls:replace', { segments: [WALL] }, true],
  ['light:add', { light: { ...LIGHT, id: randomUUID() } }, true],
  ['light:remove', { lightId: LIGHT.id }, false],
  ['light:update', { light: { ...LIGHT, dimRadius: 6 } }, false],
  ['lights:replace', { lights: [] }, false],
  ['fog:operation', { operation: { op: 'reveal_all' } }, false],
  ['drawing:add', { drawing: DRAWING }, true],
  ['drawing:remove', { drawingId: DRAWING_ID }, true],
  ['drawing:clear', { layer: 'MARKUP' }, true],
  ['spirit_layer.token.toggle', { tokenId: TOKEN.id, visible: false }, false],
  ['token.move.end', { tokenId: TOKEN.id, x: 5, y: 5 }, false],
  ['initiative.set', { tokenId: TOKEN.id, value: 12 }, false],
  ['initiative.roll', { tokenId: TOKEN.id }, false],
];

it.each(GM_EVENTS)('%s %j ends as a player’s once its sender is no longer the GM', async (...event) => {
  const before = await everything();
  const answer = await answerWhenDemoted(event);
  expect(answer).toEqual(await answerOf(player, event));
  await backgroundWork.finished();
  expect(await everything()).toEqual(before);
});

it.each<Event>([
  ...GM_EVENTS,
  ['drawing:clear_mine', {}, true],
])('%s %j says so, and changes nothing, where somebody has the map for as long as it may wait', async (...event) => {
  const before = await everything();
  const [name, , acknowledged] = event;
  const standing: unknown[] = [];
  sender.on('token.moved', (moved: { x: number; y: number }) => { standing.push({ x: moved.x, y: moved.y }); });
  const limit = jest.replaceProperty(MAP_TURN_LIMITS, 'waitMs', 60);
  try {
    const answer = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Map" WHERE id = ${mapId} FOR UPDATE`;
      return answerOf(sender, event);
    }, { timeout: 10_000 });
    expect(answer).toEqual(acknowledged ? { ok: false, error: NOT_MADE.tooLong } : { message: NOT_MADE.tooLong });
  } finally {
    limit.restore();
  }
  await backgroundWork.finished();
  await tellInMapTurn(mapId, { campaignId, tell: async () => undefined, missed: () => undefined });
  expect(await everything()).toEqual(before);
  // A token that was carried is put back.
  expect(standing).toEqual(name === 'token.move.end' ? [TOKEN.position] : []);
});

it('a second drop of a token counts its wait for the first in its own', async () => {
  const answers: Array<{ message: string }> = [];
  const both = new Promise<void>((resolve) => { sender.on('error', (refused: { message: string }) => { answers.push(refused); if (answers.length === 2) resolve(); }); });
  const limit = jest.replaceProperty(MAP_TURN_LIMITS, 'waitMs', 500);
  const started = Date.now();
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Map" WHERE id = ${mapId} FOR UPDATE`;
      for (const x of [5, 6]) sender.emit('token.move.end', { mapId, tokenId: TOKEN.id, x, y: 5 });
      await both;
    }, { timeout: 10_000 });
  } finally {
    limit.restore();
    sender.off('error');
  }
  expect(answers).toEqual([{ message: NOT_MADE.tooLong }, { message: NOT_MADE.tooLong }]);
  expect(Date.now() - started).toBeLessThan(950);
});

/** `send` an event as the GM, and take the seat away while it waits for what `lock` holds. */
async function answerWhenDemotedAtLock(send: () => Promise<unknown>, lock: (tx: Prisma.TransactionClient) => Promise<unknown>): Promise<unknown> {
  return askedWhileHeld(prisma, { lock, ask: send, meanwhile: () => become('PLAYER') });
}

const VIBES = { enabled: true, periods: [{ name: 'dawn', hue: 30, filter: '' }] };
const theCampaign = (tx: Prisma.TransactionClient) => tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${campaignId} FOR UPDATE`;
const aReportBeingWritten = (tx: Prisma.TransactionClient) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}), hashtext(${playerId}))`;

const CAMPAIGN_EVENTS: Event[] = [
  ['spirit_layer.toggle', { visible: true }, false],
  ['vibe.update', { period: 'dawn' }, false],
  ['atmosphere.effect.set', { effect: 'rain' }, false],
  ['atmosphere.audio.set', { assetId: null }, false],
];

it.each(CAMPAIGN_EVENTS)('%s %j says so, and changes nothing, where somebody has the campaign for as long as it may wait', async (...event) => {
  await prisma.campaign.update({ where: { id: campaignId }, data: { vibeSettings: toJson(VIBES), currentVibe: null, spiritLayerEnabled: false } });
  const stored = async () => { const { updatedAt: _updatedAt, ...campaign } = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } }); return campaign; };
  const before = await stored();
  const limit = jest.replaceProperty(LIVE_CHANGE, 'timeout', 60);
  try {
    const answer = await prisma.$transaction(async (tx) => { await theCampaign(tx); return answerOf(sender, event); }, { timeout: 10_000 });
    expect(answer).toEqual({ message: NOT_MADE.tooLong });
  } finally {
    limit.restore();
  }
  await backgroundWork.finished();
  expect(await stored()).toEqual(before);
});

it.each<[...Event, (tx: Prisma.TransactionClient) => Promise<unknown>]>([
  ...CAMPAIGN_EVENTS.map((event): [...Event, (tx: Prisma.TransactionClient) => Promise<unknown>] => [...event, theCampaign]),
  ['exploration:reset', {}, false, aReportBeingWritten],
])('%s %j, which waits elsewhere, ends as a player’s once its sender is no longer the GM', async (...[event, data, acknowledged, lock]) => {
  await prisma.campaign.update({ where: { id: campaignId }, data: { vibeSettings: toJson(VIBES), currentVibe: null, spiritLayerEnabled: false } });
  await prisma.mapExploration.create({ data: { mapId, userId: playerId, explored: toJson({ fogCols: 10, fogRows: 10, cellPx: 50, revealed: Array.from({ length: 100 }, () => true) }) } });
  const stored = async () => {
    const { updatedAt: _updatedAt, ...campaign } = await prisma.campaign.findUniqueOrThrow({
      where: { id: campaignId },
      include: { messages: { orderBy: { id: 'asc' } }, maps: { include: { explorations: { orderBy: { id: 'asc' } } }, orderBy: { id: 'asc' } } },
    });
    return campaign;
  };
  const before = await stored();
  const answer = await answerWhenDemotedAtLock(() => answerOf(sender, [event, data, acknowledged]), lock);
  expect(answer).toEqual(await answerOf(player, [event, data, acknowledged]));
  await backgroundWork.finished();
  expect(await stored()).toEqual(before);
});

it('dice.clearHistory, which waits for the campaign, ends the same ways', async () => {
  const clear = (socket: Socket): Promise<unknown> => socket.timeout(ON_ITS_WAY_MS).emitWithAck('dice.clearHistory');
  const cleared = () => prisma.campaign.findUniqueOrThrow({ where: { id: campaignId }, select: { rollHistoryClearedAt: true } });
  const before = await cleared();
  expect(await answerWhenDemotedAtLock(() => clear(sender), theCampaign)).toEqual(await clear(player));
  expect(await cleared()).toEqual(before);
  await become('GM');
  const limit = jest.replaceProperty(LIVE_CHANGE, 'timeout', 60);
  try {
    expect(await prisma.$transaction(async (tx) => { await theCampaign(tx); return clear(sender); }, { timeout: 10_000 })).toEqual({ ok: false, error: NOT_MADE.tooLong });
  } finally {
    limit.restore();
  }
  expect(await cleared()).toEqual(before);
});

describe('what is said and rolled while the campaign is held', () => {
  const said = () => prisma.message.findMany({ where: { campaignId }, select: { type: true, content: true } });
  const rolled = () => prisma.diceRoll.findMany({ where: { campaignId }, select: { expression: true } });
  const say: Event = ['chat.message', { content: 'The mill is empty.' }, true];
  const roll: Event = ['dice.roll', { expression: '1d20', tokenId: TOKEN.id }, true];
  /** What `socket` is answered, where `meanwhile` happens while its event waits for the campaign. */
  const once = (socket: Socket, event: Event, meanwhile: () => Promise<unknown>) => askedWhileHeld(prisma, { lock: theCampaign, ask: () => answerOf(socket, event), meanwhile });

  afterEach(async () => {
    clearState(campaignId);
    await prisma.message.deleteMany({ where: { campaignId } });
    await prisma.diceRoll.deleteMany({ where: { campaignId } });
  });

  it('a GM’s message is a player’s once they are one', async () => {
    const heard = waitForEvent<{ type: string }>(player, 'chat.message');
    expect(await once(sender, say, () => become('PLAYER'))).toMatchObject({ ok: true });
    expect((await heard).type).toBe('PLAYER');
    expect(await said()).toEqual([{ type: 'PLAYER', content: 'The mill is empty.' }]);
  });

  it.each<[string, Event, 'SPECTATOR' | null, string]>([
    ['a message of one who has been taken out', say, null, NOT_IN_CAMPAIGN],
    ['a roll of one who has been taken out', roll, null, NOT_IN_CAMPAIGN],
    ['a roll of one who only watches by now', roll, 'SPECTATOR', 'Spectators cannot roll dice'],
  ])('%s is refused, and nobody hears of it', async (_what, event, role, error) => {
    const heard: string[] = [];
    player.onAny((name: string) => { heard.push(name); });
    expect(await once(sender, event, () => become(role))).toEqual({ ok: false, error });
    expect([...await said(), ...await rolled()]).toEqual([]);
    expect(heard.filter((name) => name === 'chat.message' || name.startsWith('dice.'))).toEqual([]);
  });

  it('a whisper is refused once the one it is for has been taken out', async () => {
    const whisper: Event = ['chat.message', { content: 'Follow the reeve.', recipientId: gmId }, true];
    expect(await once(player, whisper, () => become(null))).toEqual({ ok: false, error: WHISPER_RECIPIENT_REFUSAL });
    expect(await said()).toEqual([]);
  });

  it.each(['SPECTATOR', null] as const)('an initiative roll is not put in the dice log of a table its roller is %s at by then', async (role) => {
    const heard: string[] = [];
    player.onAny((name: string) => { heard.push(name); });
    const order = waitForEvent(player, 'initiative.state');
    await askedWhileHeld(prisma, {
      lock: theCampaign,
      ask: async () => { sender.emit('initiative.roll', { mapId, tokenId: TOKEN.id }); await order; },
      meanwhile: () => become(role),
    });
    expect(await rolled()).toEqual([]);
    expect(heard.filter((name) => name.startsWith('dice.'))).toEqual([]);
  });
});

it('leaves a door its sender may open as a player to them, and shows them a locked one as a player is', async () => {
  const [opened, shown]: [unknown[], unknown[]] = [[], []];
  player.on('wall:updated', ({ segment }: { segment: { type: string } }) => { opened.push(segment.type); });
  sender.on('wall:updated', ({ segment }: { segment: { id: string; type: string } }) => { if (segment.id === LOCKED.id) shown.push(segment.type); });
  await answerWhenDemoted(['wall:update', { segment: { ...LOCKED, type: 'door-open' } }, false]);
  await become('GM');
  const told = waitForEvent(player, 'wall:updated');
  await Promise.race([told, answerWhenDemoted(['wall:update', { segment: { ...DOOR, x1: 0, type: 'door-open' } }, false]).catch(() => undefined)]);
  await told;
  expect(opened).toEqual(['door-open']);
  expect(shown).toEqual(['door-closed']);
  const { wallSegments } = await prisma.map.findUniqueOrThrow({ where: { id: mapId } });
  expect((wallSegments as Array<{ id: string }>).find(({ id }) => id === DOOR.id)).toEqual({ ...DOOR, type: 'door-open' });
});

it.each<Event>([
  ['wall:update', { segment: { ...DOOR, type: 'door-open' } }, false],
  ['drawing:remove', { drawingId: DRAWING_ID }, true],
  ['drawing:clear_mine', {}, true],
  ['token.move.end', { tokenId: TOKEN.id, x: 5, y: 5 }, false],
])('%s %j ends as a spectator’s once its sender is one', async (...event) => {
  const before = await everything();
  const answer = await answerWhenDemoted(event, 'SPECTATOR');
  expect(answer).toEqual(await answerOf(sender, event));
  await backgroundWork.finished();
  expect(await everything()).toEqual(before);
});

it.each<Event>([
  ...GM_EVENTS,
  ['drawing:clear_mine', {}, true],
])('%s %j is answered as one from a connection in no campaign once its sender has been taken out', async (...event) => {
  const before = await everything();
  const [, , acknowledged] = event;
  expect(await answerWhenDemoted(event, null)).toEqual(acknowledged ? { ok: false, error: NOT_IN_CAMPAIGN } : { message: NOT_IN_CAMPAIGN });
  await backgroundWork.finished();
  expect(await everything()).toEqual(before);
});

describe('a drawing somebody has, which its removal waits for once it has the map', () => {
  const theDrawing = (tx: Prisma.TransactionClient) => tx.$queryRaw`SELECT id FROM "MapDrawing" WHERE id = ${DRAWING_ID} FOR UPDATE`;
  const removed = (meanwhile: () => Promise<unknown>) => askedWhileHeld(prisma, { lock: theDrawing, ask: () => answerOf(sender, ['drawing:remove', { drawingId: DRAWING_ID }, true]), meanwhile });
  beforeEach(() => { jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0); });
  afterEach(() => { jest.restoreAllMocks(); });

  it.each<[what: string, meanwhile: () => Promise<unknown>, answered: string]>([
    ['is a spectator', () => become('SPECTATOR'), NOT_MADE.tooLong],
    ['has been taken out', () => become(null), NOT_IN_CAMPAIGN],
    ['has signed out', () => signOut(), NOT_IN_CAMPAIGN],
  ])('stays where its GM %s by then', async (_what, meanwhile, error) => {
    const before = await everything();
    expect(await removed(meanwhile)).toEqual({ ok: false, error });
    await backgroundWork.finished();
    expect(await everything()).toEqual(before);
  });

  it('goes for a GM who is one still', async () => {
    expect(await removed(async () => undefined)).toMatchObject({ ok: true });
    expect((await everything()).drawings).toEqual([]);
  });
});

describe('one whose sender has signed out while it waited', () => {
  const refusal = (acknowledged: boolean) => (acknowledged ? { ok: false, error: NOT_IN_CAMPAIGN } : { message: NOT_IN_CAMPAIGN });
  const DROP: Event = ['token.move.end', { tokenId: TOKEN.id, x: 5, y: 5 }, false];
  const placeOfToken = async () => ((await everything()).tokens as Array<{ position: object }>)[0].position;
  beforeEach(() => { jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0); });
  afterEach(() => { jest.restoreAllMocks(); });

  it.each<Event>([...GM_EVENTS, ['drawing:clear_mine', {}, true]])('%s %j is not made', async (...event) => {
    const before = await everything();
    expect(await answerWhile(sender, event, signOut)).toEqual(refusal(event[2]));
    await backgroundWork.finished();
    expect(await everything()).toEqual(before);
  });

  it.each<[...Event, (tx: Prisma.TransactionClient) => Promise<unknown>]>([
    ['spirit_layer.toggle', { visible: true }, false, theCampaign],
    ['vibe.update', { period: 'dawn' }, false, theCampaign],
    ['atmosphere.effect.set', { effect: 'rain' }, false, theCampaign],
    ['atmosphere.audio.set', { assetId: null }, false, theCampaign],
    ['exploration:reset', {}, false, aReportBeingWritten],
  ])('%s %j, which waits elsewhere, is not made', async (...[event, data, acknowledged, lock]) => {
    await prisma.campaign.update({ where: { id: campaignId }, data: { vibeSettings: toJson(VIBES), currentVibe: null, spiritLayerEnabled: false } });
    await prisma.mapExploration.create({ data: { mapId, userId: playerId, explored: toJson({ fogCols: 10, fogRows: 10, cellPx: 50, revealed: Array.from({ length: 100 }, () => true) }) } });
    const stored = async () => {
      const { updatedAt: _updatedAt, ...campaign } = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId }, include: { messages: true, maps: { include: { explorations: true } } } });
      return campaign;
    };
    const before = await stored();
    expect(await askedWhileHeld(prisma, { lock, ask: () => answerOf(sender, [event, data, acknowledged]), meanwhile: signOut })).toEqual(refusal(acknowledged));
    await backgroundWork.finished();
    expect(await stored()).toEqual(before);
  });

  it.each<[event: string, data: object]>([
    ['chat.message', { content: 'The bridge is out.' }],
    ['dice.roll', { expression: '1d20' }],
  ])('%s, which waits for no line, is not stored', async (event, data) => {
    const ask = appPrisma.user.findUnique.bind(appPrisma.user) as (args: never) => Promise<unknown>;
    const spy = jest.spyOn(appPrisma.user, 'findUnique').mockImplementation((async (args: { where: { id: string } }) => {
      const row = await ask(args as never);
      spy.mockRestore();
      await signOut();
      return row;
    }) as never);
    expect(await sender.timeout(ON_ITS_WAY_MS).emitWithAck(event, data)).toEqual({ ok: false, error: NOT_IN_CAMPAIGN });
    expect(await prisma.message.count({ where: { campaignId, type: { not: 'SYSTEM' } } }) + await prisma.diceRoll.count({ where: { campaignId } })).toBe(0);
  });

  const theirAccount = (tx: Prisma.TransactionClient) => tx.$queryRaw`SELECT id FROM "User" WHERE id = ${gmId} FOR UPDATE`;

  it.each<[event: string, data: object]>([
    ['chat.message', { content: 'The bridge is out.' }],
    ['dice.roll', { expression: '1d20' }],
  ])('%s, which waits for its sender’s account, is not stored', async (event, data) => {
    const ask = () => sender.timeout(9000).emitWithAck(event, data) as Promise<unknown>;
    expect(await askedWhileHeld(prisma, { lock: theirAccount, ask, meanwhile: signOut })).toEqual({ ok: false, error: NOT_IN_CAMPAIGN });
    expect(await prisma.message.count({ where: { campaignId, type: { not: 'SYSTEM' } } }) + await prisma.diceRoll.count({ where: { campaignId } })).toBe(0);
  });

  it('has no roll in the dice history for the initiative it stored before that', async () => {
    const heard = jest.fn();
    for (const event of ['dice.rolled', 'dice.rolled.secret']) for (const socket of [sender, player]) socket.on(event, heard);
    const answer = await askedWhileHeld(prisma, {
      lock: theirAccount, ask: () => answerOf(sender, ['initiative.roll', { tokenId: TOKEN.id }, false]), meanwhile: signOut,
    });
    expect(answer).toEqual({ message: NOT_IN_CAMPAIGN });
    await backgroundWork.finished();
    expect(await prisma.diceRoll.count({ where: { campaignId } })).toBe(0);
    expect(heard).not.toHaveBeenCalled();
    expect(((await everything()).tokens as Array<{ initiative?: number }>)[0].initiative).toEqual(expect.any(Number));
    clearState(campaignId);
  });

  it.each<[string, () => void]>([
    ['cannot be read', () => { jest.spyOn(MemoryStore.prototype, 'get').mockImplementation((_id, done) => { done(new Error('the store went away')); }); }],
    ['does not answer', () => {
      jest.replaceProperty(SIGN_IN_ASKED, 'atMostMs', 50);
      jest.spyOn(MemoryStore.prototype, 'get').mockImplementation(() => undefined);
    }],
  ])('or may have, as their session %s, is not made', async (_what, lose) => {
    const before = await everything();
    const answer = await answerWhile(sender, ['wall:add', { segment: { ...WALL, id: randomUUID() } }, true], async () => { lose(); });
    expect(answer).toEqual({ ok: false, error: 'Failed to add wall segment. Try again in a moment.' });
    expect(await everything()).toEqual(before);
  });

  it('is not made either where signing out closed the connection', async () => {
    await doneWhile(sender, DROP, async () => {
      await signOut();
      await endLiveSockets(gmId, 'Signed out');
    });
    expect(await placeOfToken()).toEqual(TOKEN.position);
  });

  it('is made where its sender only closed the page', async () => {
    hasLeft = true;
    await doneWhile(sender, DROP, async () => { sender.disconnect(); });
    expect(await placeOfToken()).toEqual({ x: 5, y: 5 });
  });
});

it('asks no session for a change that did not wait, and asks one for a change that waited longer than a second', async () => {
  const read = jest.spyOn(MemoryStore.prototype, 'get');
  expect(await answerOf(sender, ['wall:add', { segment: { ...WALL, id: randomUUID() } }, true])).toEqual({ ok: true });
  expect(read).not.toHaveBeenCalled();
  read.mockRestore();
  expect(await answerWhile(sender, ['wall:add', { segment: { ...WALL, id: randomUUID() } }, true], async () => {
    await signOut();
    await new Promise((resolve) => setTimeout(resolve, SIGN_IN_ASKED.againAfterMs + 50));
  })).toEqual({ ok: false, error: NOT_IN_CAMPAIGN });
});

it('is held to the role it was sent with where its sender may do more by then', async () => {
  const promoted = async () => {
    await prisma.campaignMembership.update({ where: { userId_campaignId: { userId: playerId, campaignId } }, data: { role: 'GM' } });
    await applyRoleToLiveSockets(playerId, campaignId, 'GM');
  };
  try {
    const opened = waitForEvent(player, 'wall:updated');
    await doneWhile(player, ['wall:update', { segment: { ...DOOR, x1: 0, type: 'door-open' } }, false], promoted);
    await opened;
    expect(((await everything()).wallSegments as Array<{ id: string }>).find(({ id }) => id === DOOR.id)).toEqual({ ...DOOR, type: 'door-open' });
  } finally {
    await prisma.campaignMembership.update({ where: { userId_campaignId: { userId: playerId, campaignId } }, data: { role: 'PLAYER' } });
    await applyRoleToLiveSockets(playerId, campaignId, 'PLAYER');
  }
});

it.each<[...Event, string]>([
  ['wall:add', { segment: { ...WALL, id: randomUUID() } }, true, 'Failed to add wall segment. Try again in a moment.'],
  ['token.move.end', { tokenId: TOKEN.id, x: 5, y: 5 }, false, 'Failed to finalize token movement. Try again in a moment.'],
  ['spirit_layer.toggle', { visible: true }, false, 'Failed to toggle spirit layer. Try again in a moment.'],
])('%s %j changes nothing where the role cannot be read again', async (...[event, data, acknowledged, message]) => {
  const before = await everything();
  const real = appPrisma.$transaction.bind(appPrisma) as (work: (tx: Prisma.TransactionClient) => Promise<unknown>, options?: object) => Promise<unknown>;
  const asked = jest.fn(() => Promise.reject(new Error('the database went away')));
  const spy = jest.spyOn(appPrisma, '$transaction').mockImplementation(((work: (tx: Prisma.TransactionClient) => Promise<unknown>, options?: object) => real((tx) => work(new Proxy(tx, {
    get: (target, key) => (key === 'campaignMembership' ? { findUnique: asked } : Reflect.get(target, key) as unknown),
  })), options)) as never);
  try {
    expect(JSON.stringify(await answerOf(sender, [event, data, acknowledged]))).toContain(message);
  } finally {
    spy.mockRestore();
  }
  expect(asked).toHaveBeenCalled();
  await backgroundWork.finished();
  expect(await everything()).toEqual(before);
  expect((await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } })).spiritLayerEnabled).toBe(false);
});

describe('a player’s drop of a token', () => {
  const drop: Event = ['token.move.end', { tokenId: TOKEN.id, x: 5, y: 5 }, false];
  const holds = (controlledBy: string | null, layer = 'token', over: Prisma.MapUpdateInput = {}) =>
    prisma.map.update({ where: { id: mapId }, data: { ...over, tokens: toJson([{ ...TOKEN, controlledBy, layer }]) } });

  it.each<[string, () => Promise<unknown>, string]>([
    ['given to someone else', () => holds(gmId), 'You do not have permission to move this token'],
    // Not theirs any more, it is one they are not sent, and is not said to be there.
    ['given to someone else under the fog', () => holds(gmId, 'token', { fogEnabled: true }), 'Token not found'],
    ['given to someone else and hidden', () => prisma.map.update({ where: { id: mapId }, data: { tokens: toJson([{ ...TOKEN, controlledBy: gmId, visible: false }]) } }), 'Token not found'],
    ['given to someone else on the spirit plane', () => holds(gmId, 'spirit'), 'Token not found'],
    ['taken off the map', () => prisma.map.update({ where: { id: mapId }, data: { tokens: [] } }), 'Token not found'],
    ['of a session paused', () => prisma.campaign.update({ where: { id: campaignId }, data: { status: 'PAUSED' } }), 'session is paused'],
    ['on a map the table has left', () => prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } }), 'Map not found'],
  ])('%s while it waited is refused, and stands where it was', async (_what, meanwhile, refused) => {
    await holds(playerId);
    const answer = await answerWhile(player, drop, meanwhile);
    expect((answer as { message: string }).message).toContain(refused);
    for (const { position } of (await everything()).tokens as Array<{ position: object }>) expect(position).toEqual(TOKEN.position);
  });

  it('is refused to one who becomes a spectator while their plane is read', async () => {
    await become('PLAYER');
    await holds(gmId, 'spirit');
    await prisma.campaign.update({ where: { id: campaignId }, data: { spiritLayerEnabled: true } });
    const ask = appPrisma.campaign.findUnique.bind(appPrisma.campaign) as (args: never) => unknown;
    let demoted = false;
    const spy = jest.spyOn(appPrisma.campaign, 'findUnique').mockImplementation((async (args: never) => {
      const row = await ask(args);
      if (!demoted && JSON.stringify(args).includes('"spiritLayerEnabled":true')) {
        demoted = true;
        await become('SPECTATOR');
      }
      return row;
    }) as never);
    try {
      expect(await answerOf(sender, drop)).toEqual({ message: 'Spectators cannot move tokens' });
    } finally {
      spy.mockRestore();
      await prisma.campaign.update({ where: { id: campaignId }, data: { spiritLayerEnabled: false } });
    }
    expect(demoted).toBe(true);
    expect(((await everything()).tokens as Array<{ position: object }>)[0].position).toEqual(TOKEN.position);
  });
});

describe('a player’s initiative roll', () => {
  const holds = (controlledBy: string, fogEnabled = false) => prisma.map.update({ where: { id: mapId }, data: { fogEnabled, tokens: toJson([{ ...TOKEN, controlledBy }]) } });
  beforeEach(async () => {
    await holds(playerId);
    const entry = { tokenId: TOKEN.id, mapId, name: 'Rook', imageUrl: '', initiative: null, hp: null, type: 'player' as const, disposition: null, characterId: null };
    setState(campaignId, { active: false, round: 0, currentTokenId: null, combatants: [entry] });
  });
  afterEach(() => clearState(campaignId));

  it.each<[string, () => Promise<unknown>, string]>([
    ['whose token was given to someone else', () => holds(gmId), 'You can only roll initiative for your own token'],
    ['whose token was given to someone else under the fog', () => holds(gmId, true), 'Token not found'],
    ['on a map the table has left', () => prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } }), 'Map not found'],
  ])('%s while it waited is refused', async (_what, meanwhile, message) => {
    expect(await answerWhile(player, ['initiative.roll', { tokenId: TOKEN.id }, false], meanwhile)).toEqual({ message });
    expect(getState(campaignId).combatants[0].initiative).toBeNull();
    expect(JSON.stringify((await everything()).tokens)).not.toContain('initiative');
  });

  it('that could not be stored may be made again', async () => {
    const spy = jest.spyOn(appPrisma, '$transaction').mockRejectedValueOnce(new Error('the database went away'));
    expect(await answerOf(player, ['initiative.roll', { tokenId: TOKEN.id }, false])).toEqual({ message: 'Failed to roll initiative. Try again in a moment.' });
    spy.mockRestore();
    const rolled = waitForEvent(player, 'dice.rolled');
    player.emit('initiative.roll', { mapId, tokenId: TOKEN.id });
    await rolled;
    expect(getState(campaignId).combatants[0].initiative).toEqual(expect.any(Number));
  });

  it('that is refused and then fails takes back its own mark alone', async () => {
    const ask = appPrisma.map.findUnique.bind(appPrisma.map) as (args: never) => unknown;
    let asked = 0;
    const spy = jest.spyOn(appPrisma.map, 'findUnique').mockImplementation(((args: { include?: object }) => {
      // The roll reads the map as it begins, and again once it is to be made as what its sender is by then.
      if (args.include) asked += 1;
      if (asked < 2) return ask(args as never);
      // The token's new player rolls meanwhile.
      markPlayerRolled(campaignId, TOKEN.id);
      return Promise.reject(new Error('the database went away'));
    }) as never);
    try {
      expect(await answerWhile(player, ['initiative.roll', { tokenId: TOKEN.id }, false], () => holds(gmId))).toEqual({ message: 'Failed to roll initiative. Try again in a moment.' });
    } finally {
      spy.mockRestore();
    }
    expect(playerHasRolled(campaignId, TOKEN.id)).toBe(true);
  });

  it('is asked again no more than five times', async () => {
    const real = appPrisma.$transaction.bind(appPrisma) as (...args: unknown[]) => Promise<unknown>;
    let tries = 0;
    const spy = jest.spyOn(appPrisma, '$transaction').mockImplementation((async (...args: unknown[]) => {
      tries += 1;
      // Theirs as the roll begins, someone else's as it is stored, every time.
      if (tries < 12) await holds(gmId);
      try {
        return await real(...args);
      } finally {
        await holds(playerId);
      }
    }) as never);
    try {
      expect(await answerOf(player, ['initiative.roll', { tokenId: TOKEN.id }, false])).toEqual({ message: 'Failed to roll initiative. Try again in a moment.' });
    } finally {
      spy.mockRestore();
    }
    expect(tries).toBe(5);
    expect(playerHasRolled(campaignId, TOKEN.id)).toBe(false);
  });
});

describe('a chat message', () => {
  /** Send one as the GM, and make a change once its sender's name has been read, the last thing it waits for. */
  async function answerOnceNamed(meanwhile: () => Promise<unknown>): Promise<unknown> {
    const ask = appPrisma.user.findUnique.bind(appPrisma.user) as (args: never) => Promise<unknown>;
    const spy = jest.spyOn(appPrisma.user, 'findUnique').mockImplementation((async (args: { where: { id: string } }) => {
      const row = await ask(args as never);
      if (args.where.id === gmId) {
        spy.mockRestore();
        await meanwhile();
      }
      return row;
    }) as never);
    try {
      return await sender.timeout(ON_ITS_WAY_MS).emitWithAck('chat.message', { content: 'The bridge is out.', type: 'GM' });
    } finally {
      spy.mockRestore();
    }
  }
  const sent = () => prisma.message.findMany({ where: { campaignId, type: { not: 'SYSTEM' } }, select: { type: true } });
  afterEach(() => prisma.message.deleteMany({ where: { campaignId } }));

  it('is a player’s where its sender is one by the time it is stored', async () => {
    expect(await answerOnceNamed(() => become('PLAYER'))).toMatchObject({ ok: true });
    expect(await sent()).toEqual([{ type: 'PLAYER' }]);
  });

  it('is not stored for one who has been taken out by then', async () => {
    expect(await answerOnceNamed(() => become(null))).toEqual({ ok: false, error: NOT_IN_CAMPAIGN });
    expect(await sent()).toEqual([]);
  });
});

it('changes nothing for a GM who stays one', async () => {
  const added = { ...WALL, id: randomUUID() };
  expect(await answerOf(sender, ['wall:add', { segment: added }, true])).toEqual({ ok: true });
  expect((await everything()).wallSegments).toContainEqual(added);
});
