/**
 * Every live-table event that is the GM's alone refuses a player and a
 * spectator: they are told no, nobody else hears of it, and nothing is
 * stored.
 *
 * The events are those the WebSocket guide's event table marks "GM only".
 * That table is generated from the handlers and checked against them by
 * scripts/websocket-events.py, so an event the handlers make the GM's alone
 * appears here, and this file fails until it has a payload below.
 *
 * The payloads name real things (the map, a wall, a light, a combatant), and
 * the GM sending each of them is shown to reach the table, so a refusal is
 * the role check and not a payload the handler would refuse from anyone.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import type { Socket as ClientSocket } from 'socket.io-client';
import { prisma } from '../../config/database';
import { toJson } from '../../utils/prisma-json';
import { createWsTestServer, waitForEvent, expectNoEvent, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { setState, getState, clearState, type CombatantEntry } from '../initiativeState';
import { soon } from '../../__tests__/helpers/soon';

const runId = randomUUID().slice(0, 8);
let server: WsTestServer;
let campaignId: string;
let mapId: string;
const userIds: string[] = [];
const cookies: Record<'GM' | 'PLAYER' | 'SPECTATOR', string> = { GM: '', PLAYER: '', SPECTATOR: '' };

const wallId = randomUUID();
const lightId = randomUUID();
const tokenA = randomUUID();
const tokenB = randomUUID();
/** On the map and not in the fight, so the GM can add it. */
const tokenC = randomUUID();
const wall = { id: wallId, x1: 100, y1: 100, x2: 200, y2: 100, type: 'wall' };
const light = { id: lightId, x: 300, y: 300, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true };
const token = (id: string) => ({ id, name: id, position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, imageUrl: '', type: 'npc', layer: 'token', visible: true });
const entry = (tokenId: string, initiative: number): CombatantEntry => ({
  tokenId, mapId, name: tokenId, imageUrl: '', initiative, hp: null, type: 'npc', disposition: null, characterId: null,
});

/**
 * What the map holds at the start of every test, with one drawing (below).
 * Its fog is all revealed, so its tokens are the table's to see, and one of
 * them is the player's, so its light is one they are sent.
 */
const mapContents = () => ({
  tokens: toJson([{ ...token(tokenA), controlledBy: userIds[1] }, token(tokenB), token(tokenC)]),
  lightingEnabled: true,
  wallSegments: toJson([wall]),
  lights: toJson([light]),
  fogData: toJson({ fogCols: 20, fogRows: 20, cellPx: 50, revealed: Array.from({ length: 400 }, () => true) }),
});

/** One payload per GM-only event, naming things that exist. */
const PAYLOADS: Record<string, () => unknown> = {
  'atmosphere.audio.set': () => ({ assetId: null }),
  'atmosphere.effect.set': () => ({ effect: 'rain' }),
  'dice.clearHistory': () => undefined,
  'drawing:clear': () => ({ mapId, layer: 'MARKUP' }),
  'exploration:reset': () => ({ mapId }),
  'fog:operation': () => ({ mapId, operation: { op: 'reveal_all' } }),
  'initiative.add': () => ({ tokenId: tokenC, mapId }),
  'initiative.end': () => undefined,
  'initiative.next': () => undefined,
  'initiative.remove': () => ({ tokenId: tokenA }),
  'initiative.reorder': () => ({ orderedTokenIds: [tokenB, tokenA] }),
  'initiative.set': () => ({ tokenId: tokenA, mapId, value: 20 }),
  'initiative.start': () => undefined,
  'light:add': () => ({ mapId, light: { ...light, id: randomUUID() } }),
  'light:remove': () => ({ mapId, lightId }),
  'light:update': () => ({ mapId, light: { ...light, brightRadius: 3, dimRadius: 6 } }),
  // Two others: a player is told of one light that changed by its own event.
  'lights:replace': () => ({ mapId, lights: [{ ...light, id: randomUUID() }, { ...light, id: randomUUID() }] }),
  'map.change': () => ({ mapId }),
  'spirit_layer.style_change': () => ({ style: 'ethereal' }),
  'spirit_layer.toggle': () => ({ visible: true }),
  'spirit_layer.token.toggle': () => ({ mapId, tokenId: tokenA, visible: false }),
  'vibe.update': () => ({ period: 'night' }),
  'wall:add': () => ({ mapId, segment: { ...wall, id: randomUUID(), x2: 250 } }),
  'wall:remove': () => ({ mapId, segmentId: wallId }),
  'wall:split': () => ({ mapId, segmentId: wallId, segments: [{ ...wall, id: randomUUID(), x2: 150 }, { ...wall, id: randomUUID(), x1: 150 }] }),
  'walls:replace': () => ({ mapId, segments: [] }),
};

/**
 * What a player hears when the GM sends each payload. Every GM-only event is
 * here, so a payload that the handler refuses from the GM too fails below.
 */
const REACHES_TABLE_AS: Record<string, string> = {
  'atmosphere.audio.set': 'atmosphere.audio.updated',
  'atmosphere.effect.set': 'atmosphere.effect.updated',
  'dice.clearHistory': 'dice.historyCleared',
  'drawing:clear': 'drawings:cleared',
  'exploration:reset': 'exploration:state',
  'fog:operation': 'fog:cells',
  'initiative.add': 'initiative.state',
  'initiative.end': 'initiative.state',
  'initiative.next': 'initiative.state',
  'initiative.remove': 'initiative.state',
  'initiative.reorder': 'initiative.state',
  'initiative.set': 'initiative.state',
  'initiative.start': 'initiative.state',
  'light:add': 'light:added',
  'light:remove': 'light:removed',
  'light:update': 'light:updated',
  'lights:replace': 'lights:replaced',
  'map.change': 'map.changed',
  'spirit_layer.style_change': 'spirit_layer.style_changed',
  'spirit_layer.toggle': 'spirit_layer.toggled',
  'spirit_layer.token.toggle': 'map.changed',
  'vibe.update': 'vibe.updated',
  'wall:add': 'wall:added',
  'wall:remove': 'wall:removed',
  'wall:split': 'walls:replaced',
  'walls:replace': 'walls:replaced',
};

/** What the guide's event table marks "GM only". */
function gmOnlyInGuide(): string[] {
  const guide = fs.readFileSync(path.resolve(__dirname, '../../../docs/WEBSOCKET_DOCUMENTATION.md'), 'utf8');
  return [...guide.matchAll(/^\| `([^`]+)` \| GM only \|/gm)].map((m) => m[1]);
}

/** Everything the refusals could have changed, as stored. */
async function snapshot(): Promise<string> {
  const [campaign, map, rolls, drawings] = await Promise.all([
    prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } }),
    prisma.map.findUniqueOrThrow({ where: { id: mapId } }),
    prisma.diceRoll.count({ where: { campaignId } }),
    prisma.mapDrawing.count({ where: { mapId } }),
  ]);
  return JSON.stringify({ campaign, map, rolls, drawings, combat: getState(campaignId) });
}

/** Who is at the table, sent as sockets join; not anyone's action. */
const PRESENCE = new Set(['user.joined', 'user.left', 'presence.state']);

/** Every event a socket receives from now on, presence aside. */
function record(client: ClientSocket): string[] {
  const heard: string[] = [];
  client.onAny((event: string) => {
    if (!PRESENCE.has(event)) heard.push(event);
  });
  return heard;
}

beforeAll(async () => {
  const roles = ['GM', 'PLAYER', 'SPECTATOR'] as const;
  const users = await Promise.all(
    roles.map((role) =>
      prisma.user.create({ data: { email: `dmonly-${role}-${runId}@test.cozyvtt.local`, passwordHash: 'x', displayName: role } })
    )
  );
  userIds.push(...users.map((u) => u.id));
  campaignId = (await prisma.campaign.create({ data: { name: `GM only ${runId}`, ownerId: users[0].id, vibeSettings: {} } })).id;
  await prisma.campaignMembership.createMany({
    data: roles.map((role, i) => ({ userId: users[i].id, campaignId, role, characterIds: [] })),
  });
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'GM only', imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x',
      width: 20, height: 20, gridSize: 50, annotations: [], fogEnabled: true,
      ...mapContents(),
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });

  server = await createWsTestServer();
  for (const [i, role] of roles.entries()) cookies[role] = await server.loginAs(users[i].id);
});

beforeEach(async () => {
  await prisma.map.update({ where: { id: mapId }, data: mapContents() });
  // Everyone on the material plane, as the tokens are.
  await prisma.campaign.update({ where: { id: campaignId }, data: { spiritLayerEnabled: false } });
  // One drawing for everyone, which only the GM may clear.
  await prisma.mapDrawing.deleteMany({ where: { mapId } });
  await prisma.mapDrawing.create({ data: { mapId, authorId: null, kind: 'line', color: '#1a1a1a', width: 2, points: [[0, 0], [50, 50]] } });
  clearState(campaignId);
  setState(campaignId, { active: true, round: 1, currentTokenId: tokenA, combatants: [entry(tokenA, 15), entry(tokenB, 10)] });
});

afterAll(async () => {
  await server.close();
  clearState(campaignId);
  await prisma.diceRoll.deleteMany({ where: { campaignId } });
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId } });
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

it('has a payload for every event the guide marks GM only, and none for any other', () => {
  expect(Object.keys(PAYLOADS).sort()).toEqual(gmOnlyInGuide().sort());
});

it('knows what the table hears from the GM for every one of those events', () => {
  expect(Object.keys(REACHES_TABLE_AS).sort()).toEqual(Object.keys(PAYLOADS).sort());
});

describe.each(['PLAYER', 'SPECTATOR'] as const)('a %s', (role) => {
  it('is refused every GM-only event, and nobody else hears of it or sees it stored', async () => {
    const gm = await server.connectAndAuth(cookies.GM, campaignId);
    const otherRole = role === 'PLAYER' ? 'SPECTATOR' : 'PLAYER';
    const other = await server.connectAndAuth(cookies[otherRole], campaignId);
    const sender = await server.connectAndAuth(cookies[role], campaignId);
    const heardByGm = record(gm);
    const heardByOther = record(other);
    const before = await snapshot();

    const notRefused: string[] = [];
    for (const [event, payload] of Object.entries(PAYLOADS)) {
      const told = waitForEvent<{ message: string }>(sender, 'error').then(() => true, () => false);
      sender.emit(event, payload());
      if (!(await told)) notRefused.push(event);
    }
    // Long enough for a broadcast that a refusal let through to arrive.
    await expectNoEvent(gm, 'never-sent', 400);

    expect(notRefused).toEqual([]);
    expect(heardByGm).toEqual([]);
    expect(heardByOther).toEqual([]);
    expect(await snapshot()).toBe(before);

    for (const client of [gm, other, sender]) client.disconnect();
  });
});

describe('the GM, sending the same payloads', () => {
  let gm: ClientSocket;
  let player: ClientSocket;

  beforeEach(async () => {
    gm = await server.connectAndAuth(cookies.GM, campaignId);
    player = await server.connectAndAuth(cookies.PLAYER, campaignId);
  });

  afterEach(() => {
    gm.disconnect();
    player.disconnect();
  });

  it.each(Object.entries(REACHES_TABLE_AS))('%s reaches the table as %s, with no error', async (event, broadcast) => {
    // Whichever comes first: the table hearing it, or the GM being told no.
    const outcome = new Promise<string>((resolve) => {
      const timer = setTimeout(() => resolve('neither'), 3000);
      player.once(broadcast, () => { clearTimeout(timer); resolve(broadcast); });
      gm.once('error', (e: { message?: unknown }) => { clearTimeout(timer); resolve(`error: ${String(e?.message)}`); });
    });
    gm.emit(event, PAYLOADS[event]());
    expect(await outcome).toBe(broadcast);
  });

  /**
   * Each order of combatants this socket is sent, as it comes. An earlier
   * test's change to the map can have the order as it stood sent again a
   * moment later, so the newest one heard is the one to read.
   */
  function ordersSentTo(socket: ClientSocket): string[][] {
    const orders: string[][] = [];
    socket.on('initiative.state', (state: { combatants: Array<{ tokenId: string }> }) => {
      orders.push(state.combatants.map((c) => c.tokenId));
    });
    return orders;
  }

  it('initiative.reorder puts the combatants in the order sent', async () => {
    const orders = ordersSentTo(gm);
    gm.emit('initiative.reorder', PAYLOADS['initiative.reorder']());
    await soon(() => orders.length > 0 && orders[orders.length - 1].join() === [tokenB, tokenA].join());
    expect(orders[orders.length - 1]).toEqual([tokenB, tokenA]);
  });

  it('initiative.reorder lists each combatant once, however often its id is sent, and those left out after them', async () => {
    const orders = ordersSentTo(player);
    gm.emit('initiative.reorder', { orderedTokenIds: [tokenB, tokenB, 'nobody', tokenB] });
    await soon(() => orders.length > 0 && orders[orders.length - 1].join() === [tokenB, tokenA].join());
    expect(orders[orders.length - 1]).toEqual([tokenB, tokenA]);
    expect(getState(campaignId).combatants.map((c) => c.tokenId)).toEqual([tokenB, tokenA]);
  });
});

describe('ping', () => {
  it('is answered to the socket that sent it, and to nobody else', async () => {
    // A light changed by an earlier test sends the lit map again a moment later.
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    const gm = await server.connectAndAuth(cookies.GM, campaignId);
    const player = await server.connectAndAuth(cookies.PLAYER, campaignId);
    const heardByGm = record(gm);

    const pong = waitForEvent<{ timestamp: string }>(player, 'pong');
    player.emit('ping');
    expect(typeof (await pong).timestamp).toBe('string');
    await expectNoEvent(gm, 'pong', 300);
    expect(heardByGm).toEqual([]);

    gm.disconnect();
    player.disconnect();
  });
});
