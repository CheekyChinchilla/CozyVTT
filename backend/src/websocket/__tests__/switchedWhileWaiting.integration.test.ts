/**
 * An event belongs to the campaign its connection was in when it was sent.
 *
 * A connection may join another campaign while an event of its last one
 * waits, for the database or for its map. A handler that asked the connection
 * again after the wait then made the change of the first campaign in the
 * second one, whose GM the sender need not be, and told its table; or it
 * judged the first campaign's event by the role held in the second.
 *
 * Each test holds one call the event makes, and lets it go once its connection
 * has joined the other campaign.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import type { Socket } from 'socket.io-client';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { prisma as appPrisma } from '../../config/database';
import { backgroundWork } from '../../utils/backgroundWork';
import { withMapsLocked, writersWaitingFor } from '../../utils/mapTokens';
import { toJson } from '../../utils/prisma-json';
import { clearState, getState } from '../initiativeState';

jest.setTimeout(20000);

let server: WsTestServer;
/** Runs `here` and plays in `there`; and the other way about. */
let anaId: string;
let benId: string;
let here: string;
let there: string;
let mapId: string;
let characterId: string;
const open: Socket[] = [];

const TOKEN = { id: randomUUID(), name: 'Rook', position: { x: 2, y: 2 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: null };
const LOCKED = { id: randomUUID(), x1: 300, y1: 100, x2: 350, y2: 100, type: 'door-locked' };
const SHEET = { hp: { current: 5, maximum: 20, temporary: 0 }, hitDice: [{ class: 'fighter', die: 'd10', maximum: 3, remaining: 3 }] };
const VIBES = { enabled: true, periods: [{ name: 'dawn', hue: 30, filter: '' }, { name: 'dusk', hue: 300, filter: '' }] };

beforeAll(async () => {
  const stamp = Date.now();
  anaId = (await createTestUser({ email: `switched-ana-${stamp}@test.cozyvtt.local`, displayName: 'Ana' })).id;
  benId = (await createTestUser({ email: `switched-ben-${stamp}@test.cozyvtt.local`, displayName: 'Ben' })).id;
  here = (await createTestCampaign(anaId, { name: `Here ${stamp}` })).id;
  there = (await createTestCampaign(benId, { name: `There ${stamp}` })).id;
  server = await createWsTestServer();
});

beforeEach(async () => {
  await prisma.campaignMembership.createMany({
    data: [
      { userId: anaId, campaignId: here, role: 'GM', characterIds: [] }, { userId: benId, campaignId: here, role: 'PLAYER', characterIds: [] },
      { userId: benId, campaignId: there, role: 'GM', characterIds: [] }, { userId: anaId, campaignId: there, role: 'PLAYER', characterIds: [] },
    ],
  });
  mapId = (await prisma.map.create({
    data: {
      campaignId: here, name: 'Here', imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: toJson([TOKEN]), annotations: [], wallSegments: toJson([LOCKED]),
      explorationEnabled: true,
      drawings: { create: { id: randomUUID(), authorId: anaId, kind: 'line', color: '#3d8bd9', width: 4, points: [[1, 1], [2, 2]], layer: 'MARKUP', audience: 'GM', sortKey: 1 } },
    },
  })).id;
  characterId = (await prisma.character.create({
    data: { userId: anaId, campaignId: here, name: 'Wren', gameSystem: 'FIFTH_EDITION', data: toJson(SHEET) },
  })).id;
  for (const id of [here, there]) {
    await prisma.campaign.update({ where: { id }, data: { status: 'ACTIVE', gameSystem: 'FIFTH_EDITION', currentVibe: 'dawn', vibeSettings: toJson(VIBES), spiritLayerEnabled: false, rollHistoryClearedAt: null } });
  }
  await prisma.campaign.update({ where: { id: here }, data: { currentMapId: mapId } });
});

afterEach(async () => {
  jest.restoreAllMocks();
  for (const socket of open.splice(0)) socket.disconnect();
  await backgroundWork.finished();
  for (const id of [here, there]) clearState(id);
  await prisma.campaign.update({ where: { id: here }, data: { currentMapId: null } });
  await prisma.diceRoll.deleteMany({ where: { campaignId: { in: [here, there] } } });
  await prisma.message.deleteMany({ where: { campaignId: { in: [here, there] } } });
  await prisma.character.deleteMany({ where: { id: characterId } });
  await prisma.map.deleteMany({ where: { campaignId: here } });
  await prisma.campaignMembership.deleteMany({ where: { campaignId: { in: [here, there] } } });
});

afterAll(async () => {
  await server?.close();
  await cleanupCampaigns([here, there]);
  await cleanupUsers([anaId, benId]);
  await prisma.$disconnect();
});

const joined = async (userId: string, campaignId: string) => {
  const socket = await server.connectAndAuth(await server.loginAs(userId), campaignId);
  open.push(socket);
  return socket;
};

/** The names of what a socket is sent from now on, but for who is online. */
function heardBy(socket: Socket): string[] {
  const heard: string[] = [];
  socket.onAny((event: string) => { if (!/^(user\.|presence\.)/.test(event)) heard.push(event); });
  return heard;
}

interface Held { reached: Promise<void>; letGo: () => void }

/** Hold the next call of `method`: it is made, and answers once let go. */
function holdNext<K extends string>(on: Record<K, (...args: never[]) => unknown>, method: K): Held {
  let letGo!: () => void;
  const free = new Promise<void>((resolve) => { letGo = resolve; });
  const call = on[method].bind(on) as (...args: never[]) => Promise<unknown>;
  let reach!: () => void;
  const reached = new Promise<void>((resolve) => { reach = resolve; });
  jest.spyOn(on, method as never).mockImplementationOnce((async (...args: never[]) => {
    const answer = await call(...args);
    reach();
    await free;
    return answer;
  }) as never);
  return { reached, letGo };
}

/** Hold the line of the map, which the event is to join. */
function holdMap(): Held {
  let letGo!: () => void;
  const free = new Promise<void>((resolve) => { letGo = resolve; });
  void withMapsLocked([mapId], () => free);
  const reached = (async () => {
    for (let tries = 0; writersWaitingFor(mapId) === 0; tries += 1) {
      if (tries > 300) throw new Error('the event never reached the line of its map');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  })();
  return { reached, letGo };
}

/** Send an event of `here`, and join `there` while the call it makes is held. */
async function sendAndSwitch(sender: Socket, hold: () => Held, event: string, data?: object, meanwhile?: () => Promise<unknown>): Promise<void> {
  const held = hold();
  sender.emit(event, ...(data ? [data] : []));
  await held.reached;
  const authenticated = waitForEvent(sender, 'authenticated', 4000);
  sender.emit('authenticate', { campaignId: there });
  await authenticated;
  // What a socket is sent as it joins has arrived by now.
  await new Promise((resolve) => setTimeout(resolve, 100));
  await meanwhile?.();
  held.letGo();
  await new Promise((resolve) => setTimeout(resolve, 300));
  await backgroundWork.finished();
}

const heldOf = async (campaignId: string) => {
  const { updatedAt: _updatedAt, ...campaign } = await prisma.campaign.findUniqueOrThrow({
    where: { id: campaignId },
    include: { messages: { select: { content: true } }, diceRolls: { select: { expression: true } } },
  });
  return { ...campaign, order: getState(campaignId).combatants.map(({ tokenId }) => tokenId) };
};

type Case = [event: string, data: () => object | undefined, hold: () => Held, told: string];

const GM_EVENTS: Case[] = [
  ['initiative.roll', () => ({ mapId, tokenId: TOKEN.id }), () => holdNext(appPrisma.map, 'findUnique'), 'initiative.state'],
  ['initiative.roll', () => ({ mapId, tokenId: TOKEN.id }), holdMap, 'initiative.state'],
  ['initiative.set', () => ({ mapId, tokenId: TOKEN.id, value: 7 }), () => holdNext(appPrisma.map, 'findUnique'), 'initiative.state'],
  ['initiative.set', () => ({ mapId, tokenId: TOKEN.id, value: 7 }), holdMap, 'initiative.state'],
  ['spirit_layer.toggle', () => ({ visible: true }), () => holdNext(appPrisma, '$transaction'), 'spirit_layer.toggled'],
  ['dice.roll', () => ({ expression: '1d20' }), () => holdNext(appPrisma.user, 'findUnique'), 'dice.rolled'],
  ['dice.clearHistory', () => undefined, () => holdNext(appPrisma, '$transaction'), 'dice.historyCleared'],
  ['character.hp.update', () => ({ characterId, delta: 3 }), () => holdNext(appPrisma.character, 'findUnique'), 'character.hp.updated'],
  ['character.hp.update', () => ({ characterId, delta: 3 }), () => holdNext(appPrisma, '$transaction'), 'character.hp.updated'],
  ['character.hp.temporary', () => ({ characterId, temporary: 3 }), () => holdNext(appPrisma, '$transaction'), 'character.hp.updated'],
  ['character.hitdice.spend', () => ({ characterId, index: 0 }), () => holdNext(appPrisma, '$transaction'), 'character.updated'],
  ['vibe.update', () => ({ period: 'dusk' }), () => holdNext(appPrisma.campaign, 'findUnique'), 'vibe.updated'],
  ['vibe.update', () => ({ period: 'dusk' }), () => holdNext(appPrisma, '$transaction'), 'vibe.updated'],
  ['atmosphere.effect.set', () => ({ effect: 'rain' }), () => holdNext(appPrisma, '$transaction'), 'atmosphere.effect.updated'],
  ['map.change', () => ({ mapId }), () => holdNext(appPrisma.map, 'findUnique'), 'map.changed'],
  ['chat.message', () => ({ content: 'The bridge is out.' }), () => holdNext(appPrisma.user, 'findUnique'), 'chat.message'],
  ['chat.message', () => ({ content: 'The bridge is out.' }), () => holdNext(appPrisma.campaign, 'findUnique'), 'chat.message'],
  ['atmosphere.audio.set', () => ({ assetId: null }), () => holdNext(appPrisma, '$transaction'), 'atmosphere.audio.updated'],
  ['exploration:reset', () => ({ mapId }), () => holdNext(appPrisma, '$transaction'), 'exploration:state'],
  ['token.move.end', () => ({ mapId, tokenId: TOKEN.id, x: 5, y: 5 }), holdMap, 'token.moved'],
];

it.each(GM_EVENTS)('%s stays in the campaign it was sent in, whatever its connection joins while it waits', async (...[event, data, hold, told]) => {
  const [sender, hereToo, thereToo] = [await joined(anaId, here), await joined(benId, here), await joined(benId, there)];
  const [before, atHere, atThere] = [await heldOf(there), heardBy(hereToo), heardBy(thereToo)];
  await sendAndSwitch(sender, hold, event, data());
  expect(await heldOf(there)).toEqual(before);
  expect(atThere).toEqual([]);
  expect(atHere).toContain(told);
});

it('initiative.roll of a GM of both, no longer one where it was sent, is made in neither', async () => {
  await prisma.campaignMembership.update({ where: { userId_campaignId: { userId: anaId, campaignId: there } }, data: { role: 'GM' } });
  const [sender, thereToo] = [await joined(anaId, here), await joined(benId, there)];
  const [before, atThere] = [[await heldOf(here), await heldOf(there)], heardBy(thereToo)];
  await sendAndSwitch(sender, holdMap, 'initiative.roll', { mapId, tokenId: TOKEN.id }, () =>
    prisma.campaignMembership.update({ where: { userId_campaignId: { userId: anaId, campaignId: here } }, data: { role: 'PLAYER' } }));
  expect([await heldOf(here), await heldOf(there)]).toEqual(before);
  expect(atThere).toEqual([]);
});

it.each<[string, () => object, () => Held]>([
  ['character.hp.update', () => ({ characterId, delta: 3 }), () => holdNext(appPrisma.character, 'findUnique')],
  ['character.hp.temporary', () => ({ characterId, temporary: 3 }), () => holdNext(appPrisma.character, 'findUnique')],
  ['character.hitdice.spend', () => ({ characterId, index: 0 }), () => holdNext(appPrisma.character, 'findUnique')],
])('%s of a player on another’s character is not made as the GM they are elsewhere', async (...[event, data, hold]) => {
  const sender = await joined(benId, here);
  await sendAndSwitch(sender, hold, event, data());
  expect((await prisma.character.findUniqueOrThrow({ where: { id: characterId } })).data).toEqual(SHEET);
});

it.each<[string, 'ana' | 'ben', () => object, () => Held, string]>([
  ['drawings:request', 'ben', () => ({ mapId }), () => holdNext(appPrisma.mapDrawing, 'findMany'), 'drawings:state'],
  ['wall:update', 'ben', () => ({ mapId, segment: { ...LOCKED, type: 'door-open' } }), holdMap, 'wall:updated'],
  ['exploration:request', 'ana', () => ({ mapId, userId: benId }), () => holdNext(appPrisma.mapExploration, 'findUnique'), 'exploration:state'],
])('%s is not answered to a connection that has joined another campaign', async (...[event, who, data, hold, answer]) => {
  const sender = await joined(who === 'ana' ? anaId : benId, here);
  const heard = heardBy(sender);
  await sendAndSwitch(sender, hold, event, data());
  expect(heard).not.toContain(answer);
});
