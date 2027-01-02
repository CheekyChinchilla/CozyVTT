/**
 * What the live table stores while something else has the campaign, or the
 * character, for long.
 *
 * A message, a roll and a change of hit points waited in the database with no
 * limit, each on a connection of its own, and a member may send fifty a
 * second: in a campaign that was being deleted they left the server with
 * none, and nobody was answered.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import type { Socket } from 'socket.io-client';
import { prisma } from '../../config/database';
import { changesWaiting, LIVE_CHANGE, WAITING_AT_ONCE } from '../../services/changeThatWaits';
import { NOT_MADE } from '../../utils/refused';
import { sendSystemMessage } from '../utils';
import { takeRows, waitingFor } from '../../__tests__/helpers/lockWaits';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { soon } from '../../__tests__/helpers/soon';

jest.setTimeout(20_000);

const runId = randomUUID().slice(0, 8);
const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

let server: WsTestServer;
let gmId = '';
let playerId = '';
let campaignId = '';
let characterId = '';
let player: Socket;

beforeAll(async () => {
  const [gm, member] = await Promise.all(['gm', 'player'].map((name) =>
    prisma.user.create({ data: { email: `tablewaits-${name}-${runId}@test.cozyvtt.local`, passwordHash: 'not-used-by-socket-auth', displayName: `Waits ${name}` } })));
  [gmId, playerId] = [gm.id, member.id];
  campaignId = (await prisma.campaign.create({ data: { name: `Table waits ${runId}`, ownerId: gmId, vibeSettings: {}, gameSystem: 'FIFTH_EDITION' } })).id;
  characterId = (await prisma.character.create({
    data: { userId: playerId, campaignId, name: 'Smith', gameSystem: 'FIFTH_EDITION', data: { hp: { current: 40, maximum: 40, temporary: 0 }, hitDice: [{ dieType: 'd10', total: 1, remaining: 1 }] } },
  })).id;
  await prisma.campaignMembership.createMany({
    data: [{ userId: gmId, campaignId, role: 'GM', characterIds: [] }, { userId: playerId, campaignId, role: 'PLAYER', characterIds: [characterId] }],
  });
  server = await createWsTestServer();
  player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
});

afterEach(async () => {
  jest.restoreAllMocks();
  await prisma.message.deleteMany({ where: { campaignId } });
  await prisma.diceRoll.deleteMany({ where: { campaignId } });
});

afterAll(async () => {
  await server?.close();
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.character.deleteMany({ where: { id: characterId } });
  await prisma.user.deleteMany({ where: { id: { in: [gmId, playerId] } } });
  await prisma.$disconnect();
});

type Lock = (tx: Prisma.TransactionClient) => Promise<unknown>;
const campaign: Lock = (tx) => tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${campaignId} FOR UPDATE`;
const character: Lock = (tx) => tx.$queryRaw`SELECT id FROM "Character" WHERE id = ${characterId} FOR UPDATE`;

const acknowledged = async (event: string, payload: object): Promise<unknown> => player.timeout(3_000).emitWithAck(event, payload);
const refused = async (event: string, payload: object): Promise<unknown> => {
  const error = waitForEvent(player, 'error', 3_000);
  player.emit(event, payload);
  return error;
};

const WRITES: [what: string, lock: Lock, asked: () => Promise<unknown>, failure: unknown][] = [
  ['a message', campaign, () => acknowledged('chat.message', { content: 'Who goes there?' }), { ok: false, error: NOT_MADE.tooLong }],
  ['a roll', campaign, () => acknowledged('dice.roll', { expression: '1d20' }), { ok: false, error: NOT_MADE.tooLong }],
  ['a change of hit points', character, () => refused('character.hp.update', { characterId, delta: -2 }), { message: NOT_MADE.tooLong }],
  ['temporary hit points', character, () => refused('character.hp.temporary', { characterId, temporary: 3 }), { message: NOT_MADE.tooLong }],
  ['a hit die spent', character, () => refused('character.hitdice.spend', { characterId, index: 0 }), { message: NOT_MADE.tooLong }],
  // It is sent by the server and answers nobody.
  ['a system message', campaign, () => sendSystemMessage(campaignId, 'The bridge is out.').then(() => 'done'), 'done'],
];

const stored = async () => ({
  messages: await prisma.message.findMany({ where: { campaignId }, orderBy: { id: 'asc' } }),
  rolls: await prisma.diceRoll.findMany({ where: { campaignId }, orderBy: { id: 'asc' } }),
  character: await prisma.character.findUnique({ where: { id: characterId } }),
});

it.each(WRITES)('%s is not made after its time, says so, stores nothing, and gives its connection back', async (_what, lock, asked, failure) => {
  jest.replaceProperty(LIVE_CHANGE, 'timeout', 400);
  const before = await stored();
  const hold = takeRows(prisma, lock);
  const pid = await hold.taken();
  try {
    expect(await Promise.race([asked(), pause(4_000).then(() => 'never answered')])).toEqual(failure);
    expect(await waitingFor(prisma, pid)).toEqual([]);
  } finally {
    await hold.letGo();
  }
  expect(await stored()).toEqual(before);
});

it('leaves the database to everyone else while many wait, and stores them all once it is free', async () => {
  const hold = takeRows(prisma, campaign);
  await hold.taken();
  const sent = Array.from({ length: 10 }, (_, n) => player.timeout(15_000).emitWithAck('dice.roll', { expression: `1d20+${n}` }) as Promise<{ ok: boolean }>);
  try {
    await pause(500);
    expect(await Promise.race([prisma.campaign.count({ where: { id: campaignId } }), pause(3_000).then(() => 'never answered')])).toBe(1);
  } finally {
    await hold.letGo();
  }
  expect((await Promise.all(sent)).map(({ ok }) => ok)).toEqual(Array.from({ length: 10 }, () => true));
  expect(await prisma.diceRoll.count({ where: { campaignId } })).toBe(10);
});

const hitPoints = async (): Promise<number> => {
  const { data } = await prisma.character.findUniqueOrThrow({ where: { id: characterId }, select: { data: true } });
  return (data as { hp: { current: number } }).hp.current;
};

describe('a member who sends more changes than may wait', () => {
  it('has so many waiting and no more, is told once that the rest were not made, and has those made', async () => {
    const told: { message: string }[] = [];
    player.on('error', (error: { message: string }) => told.push(error));
    const before = await hitPoints();
    const hold = takeRows(prisma, character);
    await hold.taken();
    try {
      for (let n = 0; n < 30; n += 1) player.emit('character.hp.update', { characterId, delta: -1 });
      // Answered in the order they came in, so every change before it is waiting or refused.
      await pause(1_000);
      expect(changesWaiting()).toBe(WAITING_AT_ONCE.each);
      expect(told).toEqual([{ message: NOT_MADE.yours }]);
    } finally {
      await hold.letGo();
      player.off('error');
    }
    await soon(() => changesWaiting() === 0);
    expect(await hitPoints()).toBe(before - WAITING_AT_ONCE.each);
  });

  it('has them made in the order they were sent', async () => {
    const hold = takeRows(prisma, campaign);
    await hold.taken();
    const sent = Array.from({ length: 8 }, (_, n) => player.timeout(15_000).emitWithAck('chat.message', { content: `Line ${n}` }) as Promise<{ ok: boolean }>);
    await pause(700);
    await hold.letGo();
    expect((await Promise.all(sent)).every(({ ok }) => ok)).toBe(true);
    const lines = await prisma.message.findMany({ where: { campaignId }, orderBy: { createdAt: 'asc' }, select: { content: true } });
    expect(lines.map(({ content }) => content)).toEqual(Array.from({ length: 8 }, (_, n) => `Line ${n}`));
  });
});

it('gives an event of the live table seconds, which are over before its page stops waiting for an answer', () => {
  const { maxWait, timeout, workMs } = LIVE_CHANGE;
  expect(timeout).toBeLessThanOrEqual(5_000);
  // CHAT_ANSWER_TIMEOUT_MS and its kin (frontend/src/services/socket.ts).
  expect(timeout + maxWait + workMs).toBeLessThan(10_000);
});
