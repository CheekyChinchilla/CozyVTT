/**
 * WebSocket Integration Tests
 *
 * Boots the real Socket.io server with production event handlers and real
 * socket.io-client connections against the test database. These tests assert
 * the WIRE CONTRACT — event names, payload shapes, permission errors, and
 * persistence side effects — NOT handler internals, so they stay stable
 * regardless of how the handler modules are internally organized.
 *
 * Requires PostgreSQL at DATABASE_URL (same as the route e2e tests).
 */

import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import { io as ioc } from 'socket.io-client';
import { prisma } from '../../config/database';
import { Prisma } from '@prisma/client';
import { toJson, readTokens } from '../../utils/prisma-json';
import { clearState as clearCombatState } from '../initiativeState';
import {
  createWsTestServer,
  waitForEvent,
  expectNoEvent,
  WsTestServer,
} from '../../__tests__/helpers/websocket-test-server';

jest.setTimeout(20000);

/** The initiative order as broadcast; only these fields are asserted on. */
interface InitiativeState { combatants: Array<{ tokenId: string; initiative: number | null }> }

// ── Seed data ────────────────────────────────────────────────────────────────

const runId = randomUUID().slice(0, 8);
const email = (name: string) => `ws-${name}-${runId}@test.cozyvtt.local`;

const PLAYER_TOKEN_ID = randomUUID();

/** A Horror d100 sheet as versions before 1.7.0 stored it, from the server's fixtures of that shape. */
function oldHorrorD100Sheet(name: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(fs.readFileSync(path.resolve(__dirname, `../../legacy/__fixtures__/horror-d100-sheets/${name}.json`), 'utf8'));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error(`${name}.json holds no sheet`);
  return { ...parsed };
}
const GM_TOKEN_ID = randomUUID();
const SPIRIT_TOKEN_ID = randomUUID();
const WALL_ID = randomUUID();
const DOOR_CLOSED_ID = randomUUID();
const DOOR_LOCKED_ID = randomUUID();

let server: WsTestServer;
let gmId: string;
let player1Id: string;
let player2Id: string;
let outsiderId: string;
let campaignId: string;
let mapId: string;
let gmCookie: string;
let player1Cookie: string;
let player2Cookie: string;
let outsiderCookie: string;

function seedTokens() {
  const base = {
    imageUrl: '/api/assets/tokens/placeholder',
    size: { width: 1, height: 1 },
    visible: true,
    rotation: 0,
    conditions: [] as string[],
    metadata: {} as Record<string, unknown>,
  };
  return [
    { ...base, id: PLAYER_TOKEN_ID, name: 'Hero', position: { x: 5, y: 5 }, layer: 'token', controlledBy: player1Id },
    { ...base, id: GM_TOKEN_ID, name: 'Goblin', position: { x: 10, y: 10 }, layer: 'token', controlledBy: null },
    { ...base, id: SPIRIT_TOKEN_ID, name: 'Ghost', position: { x: 15, y: 15 }, layer: 'spirit', controlledBy: null },
  ];
}

function seedWalls() {
  return [
    { id: WALL_ID, x1: 0, y1: 0, x2: 5, y2: 0, type: 'wall' },
    { id: DOOR_CLOSED_ID, x1: 5, y1: 0, x2: 6, y2: 0, type: 'door-closed' },
    { id: DOOR_LOCKED_ID, x1: 6, y1: 0, x2: 7, y2: 0, type: 'door-locked' },
  ];
}

/** Reset all mutable map state and combat state between tests. */
async function resetGameState() {
  await prisma.map.update({
    where: { id: mapId },
    data: {
      tokens: toJson(seedTokens()),
      wallSegments: toJson(seedWalls()),
      fogData: Prisma.JsonNull,
      fogEnabled: false,
      lightingEnabled: false,
      lights: toJson([]),
    },
  });
  await prisma.campaign.update({
    where: { id: campaignId },
    data: { spiritLayerEnabled: false, chatCooldownEnabled: false },
  });
  clearCombatState(campaignId);
}

beforeAll(async () => {
  // Seed users
  const [gm, player1, player2, outsider] = await Promise.all(
    ['dm', 'player1', 'player2', 'outsider'].map((name) =>
      prisma.user.create({
        data: {
          email: email(name),
          passwordHash: 'not-used-by-socket-auth',
          displayName: `WS ${name}`,
        },
      })
    )
  );
  gmId = gm.id;
  player1Id = player1.id;
  player2Id = player2.id;
  outsiderId = outsider.id;

  // Seed campaign + map + memberships
  const campaign = await prisma.campaign.create({
    data: {
      name: `WS Test Campaign ${runId}`,
      ownerId: gmId,
      vibeSettings: {},
    },
  });
  campaignId = campaign.id;

  const map = await prisma.map.create({
    data: {
      campaignId,
      name: 'WS Test Map',
      imageUrl: '/api/assets/maps/placeholder',
      baseLayerUrl: '/api/assets/maps/placeholder',
      width: 30,
      height: 30,
      gridSize: 50,
      tokens: toJson(seedTokens()),
      annotations: toJson([]),
      wallSegments: toJson(seedWalls()),
    },
  });
  mapId = map.id;

  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });

  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: player1Id, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: player2Id, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });

  server = await createWsTestServer();
  [gmCookie, player1Cookie, player2Cookie, outsiderCookie] = await Promise.all([
    server.loginAs(gmId),
    server.loginAs(player1Id),
    server.loginAs(player2Id),
    server.loginAs(outsiderId),
  ]);
});

afterAll(async () => {
  await server?.close();
  // Campaign cascade removes memberships, maps, messages, dice rolls
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.user.deleteMany({ where: { id: { in: [gmId, player1Id, player2Id, outsiderId] } } });
  await prisma.$disconnect();
});

beforeEach(async () => {
  await resetGameState();
});

// ── 1. Connection & campaign authentication ─────────────────────────────────

describe('connection & authentication', () => {
  it('rejects a socket with no session', async () => {
    const rejection = await new Promise<{ message: string }>((resolve, reject) => {
      const client = ioc(server.url, {
        transports: ['websocket'],
        forceNew: true,
        reconnection: false,
      });
      const timer = setTimeout(() => reject(new Error('no rejection received')), 5000);
      client.on('error', (err: { message: string }) => {
        clearTimeout(timer);
        client.disconnect();
        resolve(err);
      });
      client.on('connected', () => {
        clearTimeout(timer);
        client.disconnect();
        reject(new Error('unauthenticated socket received "connected"'));
      });
    });
    expect(rejection.message).toBe('Unauthorized');
  });

  it('rejects campaign authentication for a non-member', async () => {
    const client = await server.connectClient(outsiderCookie);
    const revoked = waitForEvent<{ reason: string; message: string }>(client, 'campaign.access.revoked');
    client.emit('authenticate', { campaignId });
    expect(await revoked).toMatchObject({ reason: 'not-member', message: 'You are not a member of this campaign.' });
    client.disconnect();
  });

  it('authenticates a member and reports their role', async () => {
    const client = await server.connectClient(player1Cookie);
    const authed = waitForEvent<{ userId: string; campaignId: string; role: string }>(client, 'authenticated');
    client.emit('authenticate', { campaignId });
    const payload = await authed;
    expect(payload.userId).toBe(player1Id);
    expect(payload.campaignId).toBe(campaignId);
    expect(payload.role).toBe('PLAYER');
    client.disconnect();
  });
});

// ── 2. Token movement ────────────────────────────────────────────────────────

describe('token movement', () => {
  it('broadcasts and persists a player moving their own token', async () => {
    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const gm = await server.connectAndAuth(gmCookie, campaignId);

    const gmSees = waitForEvent<{ tokenId: string; x: number; y: number }>(gm, 'token.moved');
    player.emit('token.move.end', { tokenId: PLAYER_TOKEN_ID, mapId, x: 8, y: 9 });

    const moved = await gmSees;
    expect(moved.tokenId).toBe(PLAYER_TOKEN_ID);
    expect(moved.x).toBe(8);
    expect(moved.y).toBe(9);

    const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } });
    const token = readTokens(map.tokens).find((t) => t.id === PLAYER_TOKEN_ID);
    expect(token?.position).toEqual({ x: 8, y: 9 });

    player.disconnect();
    gm.disconnect();
  });

  it('denies a player moving a token they do not control, without broadcasting', async () => {
    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const gm = await server.connectAndAuth(gmCookie, campaignId);

    const denial = waitForEvent<{ message: string }>(player, 'error');
    const silence = expectNoEvent(gm, 'token.moved');
    player.emit('token.move.end', { tokenId: GM_TOKEN_ID, mapId, x: 12, y: 12 });

    expect((await denial).message).toBe('You do not have permission to move this token');
    await silence;

    const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } });
    const token = readTokens(map.tokens).find((t) => t.id === GM_TOKEN_ID);
    expect(token?.position).toEqual({ x: 10, y: 10 });

    player.disconnect();
    gm.disconnect();
  });

  it('rejects out-of-bounds positions', async () => {
    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const denial = waitForEvent<{ message: string }>(player, 'error');
    player.emit('token.move.end', { tokenId: PLAYER_TOKEN_ID, mapId, x: 999, y: 5 });
    expect((await denial).message).toBe('Token position out of bounds');
    player.disconnect();
  });

  // The WebSocket guide says both of these, so a drag handler written from it
  // knows what a frame gets back.
  it('answers a drag frame off the map with an error, even from a player who may not move the token', async () => {
    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const refused = waitForEvent<{ message: string }>(player, 'error');
    player.emit('token.move.start', { tokenId: GM_TOKEN_ID, mapId });
    expect((await refused).message).toMatch(/permission/);
    const denial = waitForEvent<{ message: string }>(player, 'error');
    player.emit('token.move', { tokenId: GM_TOKEN_ID, mapId, x: 999, y: 5 });
    expect((await denial).message).toBe('Token position out of bounds');
    player.disconnect();
  });

  it('drops a drag frame on the map from a player who may not move the token, without an answer', async () => {
    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const refused = waitForEvent<{ message: string }>(player, 'error');
    player.emit('token.move.start', { tokenId: GM_TOKEN_ID, mapId });
    expect((await refused).message).toMatch(/permission/);
    const noAnswer = expectNoEvent(player, 'error');
    const nothingSent = expectNoEvent(gm, 'token.moved');
    player.emit('token.move', { tokenId: GM_TOKEN_ID, mapId, x: 12, y: 12 });
    await noAnswer;
    await nothingSent;
    player.disconnect();
    gm.disconnect();
  });
});

// ── 3. Walls & doors ─────────────────────────────────────────────────────────

describe('walls & doors', () => {
  // These are about who may toggle what; a door under manual fog is refused
  // for its own reason (doorSight.integration.test.ts).
  it('GM can add a wall segment: broadcast + persisted', async () => {
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(player1Cookie, campaignId);

    const segment = { id: randomUUID(), x1: 1, y1: 1, x2: 2, y2: 2, type: 'wall' };
    const playerSees = waitForEvent<{ mapId: string; segment: { id: string; type: string } }>(player, 'wall:added');
    gm.emit('wall:add', { mapId, segment });

    expect((await playerSees).segment).toEqual(segment);

    const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { wallSegments: true } });
    expect((map.wallSegments as Array<{ id: string }>).some((s) => s.id === segment.id)).toBe(true);

    gm.disconnect();
    player.disconnect();
  });

  it('rejects a Zod-invalid wall segment without persisting', async () => {
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const denial = waitForEvent<{ message: string }>(gm, 'error');
    gm.emit('wall:add', { mapId, segment: { id: randomUUID(), x1: 1, y1: 1, x2: 2, y2: 2, type: 'force-field' } });
    expect((await denial).message).toBeTruthy();

    const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { wallSegments: true } });
    expect(map.wallSegments as Array<{ id: string }>).toHaveLength(seedWalls().length);
    gm.disconnect();
  });

  it('denies wall:add from a PLAYER', async () => {
    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const denial = waitForEvent<{ message: string }>(player, 'error');
    player.emit('wall:add', { mapId, segment: { id: randomUUID(), x1: 1, y1: 1, x2: 2, y2: 2, type: 'wall' } });
    expect((await denial).message).toBe('Only GMs can add wall segments');
    player.disconnect();
  });

  it('a player can toggle an unlocked door', async () => {
    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const gm = await server.connectAndAuth(gmCookie, campaignId);

    const opened = { ...seedWalls()[1], type: 'door-open' };
    const gmSees = waitForEvent<{ segment: { id: string; type: string } }>(gm, 'wall:updated');
    player.emit('wall:update', { mapId, segment: opened });

    expect((await gmSees).segment.type).toBe('door-open');
    player.disconnect();
    gm.disconnect();
  });

  it('a player cannot open a locked door', async () => {
    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const denial = waitForEvent<{ message: string }>(player, 'error');
    player.emit('wall:update', { mapId, segment: { ...seedWalls()[2], type: 'door-open' } });
    expect((await denial).message).toBe('That door is locked');
    player.disconnect();
  });

  it('a player cannot convert a plain wall into a door', async () => {
    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const denial = waitForEvent<{ message: string }>(player, 'error');
    player.emit('wall:update', { mapId, segment: { ...seedWalls()[0], type: 'door-open' } });
    expect((await denial).message).toBe('Players may only toggle doors');
    player.disconnect();
  });

  it("a player's toggle keeps the door where the GM drew it", async () => {
    // The whole segment the client sent used to be stored, so a player could
    // move or stretch any unlocked door by toggling it with new coordinates.
    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const gm = await server.connectAndAuth(gmCookie, campaignId);

    const moved = { ...seedWalls()[1], x1: 0, y1: 0, x2: 19, y2: 19, type: 'door-open' };
    const gmSees = waitForEvent<{ segment: { id: string; type: string; x1: number; y1: number; x2: number; y2: number } }>(gm, 'wall:updated');
    player.emit('wall:update', { mapId, segment: moved });

    const seen = (await gmSees).segment;
    expect(seen.type).toBe('door-open');
    expect([seen.x1, seen.y1, seen.x2, seen.y2]).toEqual([5, 0, 6, 0]);

    const map = await prisma.map.findUnique({ where: { id: mapId }, select: { wallSegments: true } });
    const stored = (map!.wallSegments as Array<{ id: string; x1: number; y1: number; x2: number; y2: number; type: string }>)
      .find((s) => s.id === DOOR_CLOSED_ID);
    expect(stored).toMatchObject({ x1: 5, y1: 0, x2: 6, y2: 0, type: 'door-open' });

    player.disconnect();
    gm.disconnect();
  });

  it('a spectator cannot toggle a door', async () => {
    await prisma.campaignMembership.updateMany({
      where: { userId: player1Id, campaignId },
      data: { role: 'SPECTATOR' },
    });
    try {
      const spectator = await server.connectAndAuth(player1Cookie, campaignId);
      const denial = waitForEvent<{ message: string }>(spectator, 'error');
      spectator.emit('wall:update', { mapId, segment: { ...seedWalls()[1], type: 'door-open' } });
      expect((await denial).message).toBe('Spectators cannot open or close doors');
      spectator.disconnect();
    } finally {
      await prisma.campaignMembership.updateMany({
        where: { userId: player1Id, campaignId },
        data: { role: 'PLAYER' },
      });
    }
  });
});

// ── 4. Fog of war ────────────────────────────────────────────────────────────

describe('fog of war', () => {
  beforeEach(async () => {
    await prisma.map.update({ where: { id: mapId }, data: { fogEnabled: true } });
  });

  it('GM fog reveal: GM gets full state, player gets revealed cells, state persists', async () => {
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(player1Cookie, campaignId);

    const gmSees = waitForEvent<{ mapId: string; fogState: { revealed: boolean[] } }>(gm, 'fog:updated');
    const playerSees = waitForEvent<{ revealedCells: number[]; fogCols: number; fogRows: number }>(player, 'fog:cells');
    gm.emit('fog:operation', { mapId, operation: { op: 'reveal', cells: [0, 1, 2] } });

    const gmPayload = await gmSees;
    expect(gmPayload.fogState.revealed[0]).toBe(true);

    const playerPayload = await playerSees;
    expect(playerPayload.revealedCells).toEqual(expect.arrayContaining([0, 1, 2]));
    expect(playerPayload.fogCols).toBe(30);

    const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { fogData: true } });
    expect((map.fogData as unknown as { revealed: boolean[] }).revealed[1]).toBe(true);

    gm.disconnect();
    player.disconnect();
  });

  it('refuses fog operations and sends no fog state while fog is off for the map', async () => {
    await prisma.map.update({ where: { id: mapId }, data: { fogEnabled: false } });
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(player1Cookie, campaignId);

    const denial = waitForEvent<{ message: string }>(gm, 'error');
    const playerSeesNothing = expectNoEvent(player, 'fog:cells');
    gm.emit('fog:operation', { mapId, operation: { op: 'reveal', cells: [0, 1, 2] } });
    expect((await denial).message).toBe('Fog of war is off for this map');
    await playerSeesNothing;

    const noState = expectNoEvent(player, 'fog:cells');
    player.emit('fog:request_state', { mapId });
    await noState;

    const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { fogData: true } });
    expect(map.fogData).toBeNull();

    gm.disconnect();
    player.disconnect();
  });

  it('denies fog operations from a PLAYER', async () => {
    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const denial = waitForEvent<{ message: string }>(player, 'error');
    player.emit('fog:operation', { mapId, operation: { op: 'reveal_all' } });
    expect((await denial).message).toBe('Only GMs can modify fog of war');
    player.disconnect();
  });
});

// ── 5. Lights ────────────────────────────────────────────────────────────────

describe('lights', () => {
  const validLight = () => ({
    id: randomUUID(),
    x: 10,
    y: 10,
    brightRadius: 4,
    dimRadius: 8,
    color: '#ffcc88',
    enabled: true,
  });

  it('GM can add a light: broadcast to a player who sees it + persisted', async () => {
    await prisma.map.update({ where: { id: mapId }, data: { lightingEnabled: true } });
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(player1Cookie, campaignId);

    const light = validLight();
    const playerSees = waitForEvent<{ light: { id: string } }>(player, 'light:added');
    gm.emit('light:add', { mapId, light });
    expect((await playerSees).light).toEqual(light);

    const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { lights: true } });
    expect((map.lights as Array<{ id: string }>).some((l) => l.id === light.id)).toBe(true);

    gm.disconnect();
    player.disconnect();
  });

  it('rejects a light with dimRadius < brightRadius', async () => {
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const denial = waitForEvent<{ message: string }>(gm, 'error');
    gm.emit('light:add', { mapId, light: { ...validLight(), brightRadius: 10, dimRadius: 5 } });
    expect((await denial).message).toContain('dimRadius');
    gm.disconnect();
  });

  it('denies light:add from a PLAYER', async () => {
    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const denial = waitForEvent<{ message: string }>(player, 'error');
    player.emit('light:add', { mapId, light: validLight() });
    expect((await denial).message).toBe('Only GMs can add light sources');
    player.disconnect();
  });
});

// ── 6. Initiative ────────────────────────────────────────────────────────────

describe('initiative', () => {
  it('denies initiative mutations from a PLAYER', async () => {
    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const denial = waitForEvent<{ message: string }>(player, 'error');
    player.emit('initiative.add', { tokenId: PLAYER_TOKEN_ID, mapId });
    expect((await denial).message).toBe('Only the GM can modify initiative');
    player.disconnect();
  });

  it('GM adds a combatant and sets initiative: state broadcast + token persisted', async () => {
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(player1Cookie, campaignId);

    const playerSeesAdd = waitForEvent<{ combatants: Array<{ tokenId: string; initiative: number | null }> }>(player, 'initiative.state');
    gm.emit('initiative.add', { tokenId: PLAYER_TOKEN_ID, mapId });
    const stateAfterAdd = await playerSeesAdd;
    expect(stateAfterAdd.combatants).toHaveLength(1);
    expect(stateAfterAdd.combatants[0].tokenId).toBe(PLAYER_TOKEN_ID);

    const playerSeesSet = waitForEvent<{ combatants: Array<{ tokenId: string; initiative: number | null }> }>(player, 'initiative.state');
    gm.emit('initiative.set', { tokenId: PLAYER_TOKEN_ID, mapId, value: 17 });
    const stateAfterSet = await playerSeesSet;
    expect(stateAfterSet.combatants[0].initiative).toBe(17);

    const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } });
    const token = readTokens(map.tokens).find((t) => t.id === PLAYER_TOKEN_ID);
    expect(token?.initiative).toBe(17);

    gm.disconnect();
    player.disconnect();
  });

  // A rolled value is persisted onto the map token and survives the fight it was
  // rolled for — ending combat clears only the in-memory order. Adding a token
  // to a new fight must therefore not seed from it, or the token arrives already
  // placed in the order carrying last fight's result.
  it('adds a token with no initiative, even when it still carries one from a previous fight', async () => {
    const gm = await server.connectAndAuth(gmCookie, campaignId);

    // First fight: roll for the Goblin, which persists the value on the token.
    const firstAdd = waitForEvent<InitiativeState>(gm, 'initiative.state');
    gm.emit('initiative.add', { tokenId: GM_TOKEN_ID, mapId });
    await firstAdd;

    const firstRoll = waitForEvent<InitiativeState>(gm, 'initiative.state');
    gm.emit('initiative.roll', { tokenId: GM_TOKEN_ID, mapId, expression: '1d20' });
    await firstRoll;

    const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } });
    const stored = readTokens(map.tokens).find((t) => t.id === GM_TOKEN_ID);
    expect(typeof stored?.initiative).toBe('number');   // the value that used to leak

    // The fight ends, and the same token is added to the next one.
    gm.emit('initiative.end');
    await waitForEvent<{ active: boolean }>(gm, 'initiative.state');

    const secondAdd = waitForEvent<InitiativeState>(gm, 'initiative.state');
    gm.emit('initiative.add', { tokenId: GM_TOKEN_ID, mapId });
    const state = await secondAdd;

    const entry = state.combatants.find((c) => c.tokenId === GM_TOKEN_ID);
    expect(entry?.initiative).toBeNull();

    gm.disconnect();
  });

  // Rolling is the one initiative action a player may take, and only for their
  // own token, and only once the GM has put it in the order. Everything else —
  // who is in the fight, the order, whose turn it is — stays with the GM.
  describe('a player rolling their own initiative', () => {
    it('is allowed once the GM has added their token', async () => {
      const gm = await server.connectAndAuth(gmCookie, campaignId);
      const player = await server.connectAndAuth(player1Cookie, campaignId);

      const added = waitForEvent<InitiativeState>(player, 'initiative.state');
      gm.emit('initiative.add', { tokenId: PLAYER_TOKEN_ID, mapId });
      await added;

      const rolled = waitForEvent<InitiativeState>(player, 'initiative.state');
      const diceLogged = waitForEvent<{ purpose: string; userId: string }>(gm, 'dice.rolled');
      player.emit('initiative.roll', { tokenId: PLAYER_TOKEN_ID, mapId, expression: '1d20' });

      const state = await rolled;
      const entry = state.combatants.find((c) => c.tokenId === PLAYER_TOKEN_ID);
      expect(entry?.initiative).toBeGreaterThanOrEqual(1);
      expect(entry?.initiative).toBeLessThanOrEqual(20);

      // The roll is public — it reaches the GM's dice log, attributed to the
      // player rather than to the GM.
      const roll = await diceLogged;
      expect(roll.purpose).toBe('Hero Initiative');
      expect(roll.userId).toBe(player1Id);

      // And it is persisted on the token, not just held in memory.
      const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } });
      const token = readTokens(map.tokens).find((t) => t.id === PLAYER_TOKEN_ID);
      expect(token?.initiative).toBe(entry?.initiative);

      gm.disconnect();
      player.disconnect();
    });

    it('is refused before the GM has added their token', async () => {
      const player = await server.connectAndAuth(player1Cookie, campaignId);
      const denial = waitForEvent<{ message: string }>(player, 'error');
      player.emit('initiative.roll', { tokenId: PLAYER_TOKEN_ID, mapId, expression: '1d20' });
      expect((await denial).message).toBe('That token is not in the initiative order yet');
      player.disconnect();
    });

    it("is refused for a token they do not control, even when it is in the order", async () => {
      const gm = await server.connectAndAuth(gmCookie, campaignId);
      const player = await server.connectAndAuth(player1Cookie, campaignId);

      const added = waitForEvent<InitiativeState>(player, 'initiative.state');
      gm.emit('initiative.add', { tokenId: GM_TOKEN_ID, mapId });   // the Goblin
      await added;

      const denial = waitForEvent<{ message: string }>(player, 'error');
      player.emit('initiative.roll', { tokenId: GM_TOKEN_ID, mapId, expression: '1d20' });
      expect((await denial).message).toBe('You can only roll initiative for your own token');

      // Nothing was rolled for it.
      const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } });
      const token = readTokens(map.tokens).find((t) => t.id === GM_TOKEN_ID);
      expect(token?.initiative ?? null).toBeNull();

      gm.disconnect();
      player.disconnect();
    });

    it('is refused for another player\'s token', async () => {
      const gm = await server.connectAndAuth(gmCookie, campaignId);
      const player2 = await server.connectAndAuth(player2Cookie, campaignId);

      const added = waitForEvent<InitiativeState>(player2, 'initiative.state');
      gm.emit('initiative.add', { tokenId: PLAYER_TOKEN_ID, mapId });   // player1's Hero
      await added;

      const denial = waitForEvent<{ message: string }>(player2, 'error');
      player2.emit('initiative.roll', { tokenId: PLAYER_TOKEN_ID, mapId, expression: '1d20' });
      expect((await denial).message).toBe('You can only roll initiative for your own token');

      gm.disconnect();
      player2.disconnect();
    });

    it('is refused once combat has started', async () => {
      // Re-rolling re-sorts the order, and the turn pointer walks it by
      // position, so a player who rolls above the current combatant would end
      // the round early and skip whoever was in between.
      const gm = await server.connectAndAuth(gmCookie, campaignId);
      const player = await server.connectAndAuth(player1Cookie, campaignId);

      const added = waitForEvent<InitiativeState>(player, 'initiative.state');
      gm.emit('initiative.add', { tokenId: PLAYER_TOKEN_ID, mapId });
      await added;

      const started = waitForEvent<{ active: boolean }>(player, 'initiative.state');
      gm.emit('initiative.start');
      expect((await started).active).toBe(true);

      const denial = waitForEvent<{ message: string }>(player, 'error');
      player.emit('initiative.roll', { tokenId: PLAYER_TOKEN_ID, mapId });
      expect((await denial).message).toMatch(/Combat has started/);

      gm.disconnect();
      player.disconnect();
    });

    it('is refused for a spectator, even on a token still marked as theirs', async () => {
      // `controlledBy` survives a demotion, so an ex-player would otherwise keep
      // the ability to reorder a fight after losing the ability to move a token.
      const gm = await server.connectAndAuth(gmCookie, campaignId);
      const added = waitForEvent<InitiativeState>(gm, 'initiative.state');
      gm.emit('initiative.add', { tokenId: PLAYER_TOKEN_ID, mapId });
      await added;

      await prisma.campaignMembership.updateMany({
        where: { userId: player1Id, campaignId },
        data: { role: 'SPECTATOR' },
      });
      try {
        const spectator = await server.connectAndAuth(player1Cookie, campaignId);
        const denial = waitForEvent<{ message: string }>(spectator, 'error');
        spectator.emit('initiative.roll', { tokenId: PLAYER_TOKEN_ID, mapId });
        expect((await denial).message).toBe('Spectators cannot roll initiative');
        spectator.disconnect();
      } finally {
        await prisma.campaignMembership.updateMany({
          where: { userId: player1Id, campaignId },
          data: { role: 'PLAYER' },
        });
      }

      gm.disconnect();
    });

    // A player's roll must never be a back door into the combatant list.
    it('does not let a player add a combatant by rolling for it', async () => {
      const player = await server.connectAndAuth(player1Cookie, campaignId);
      const denial = waitForEvent<{ message: string }>(player, 'error');
      player.emit('initiative.roll', { tokenId: PLAYER_TOKEN_ID, mapId, expression: '1d20' });
      await denial;

      const gm = await server.connectAndAuth(gmCookie, campaignId);
      const state = waitForEvent<InitiativeState>(gm, 'initiative.state');
      gm.emit('initiative.request_state');
      expect((await state).combatants).toHaveLength(0);

      gm.disconnect();
      player.disconnect();
    });

    it('still lets the GM roll for any token, including one not yet in the order', async () => {
      const gm = await server.connectAndAuth(gmCookie, campaignId);

      const rolled = waitForEvent<InitiativeState>(gm, 'initiative.state');
      gm.emit('initiative.roll', { tokenId: GM_TOKEN_ID, mapId, expression: '1d20' });

      const state = await rolled;
      const entry = state.combatants.find((c) => c.tokenId === GM_TOKEN_ID);
      expect(entry).toBeDefined();
      expect(entry?.initiative).toBeGreaterThanOrEqual(1);

      gm.disconnect();
    });
  });

  // The server decides what initiative means, from the combatant's sheet. Every
  // roll used to be a flat 1d20 whatever the character or the system.
  describe('deriving the roll from the character', () => {
    /** Attach a character to the player's token so the server can find it. */
    async function linkCharacter(gameSystem: string, data: unknown) {
      const character = await prisma.character.create({
        data: { userId: player1Id, campaignId, name: 'Initiative Test', gameSystem, data: toJson(data) },
      });
      const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } });
      const tokens = readTokens(map.tokens).map((t) =>
        t.id === PLAYER_TOKEN_ID ? { ...t, characterId: character.id } : t
      );
      await prisma.map.update({ where: { id: mapId }, data: { tokens: toJson(tokens) } });
      return character.id;
    }

    const fifthEditionSheet = (dexScore: number, initiativeBonus = 0) => ({
      stats: {
        strength: { score: 10, modifier: 0 },
        dexterity: { score: dexScore, modifier: Math.floor((dexScore - 10) / 2) },
        constitution: { score: 10, modifier: 0 },
        intelligence: { score: 10, modifier: 0 },
        wisdom: { score: 10, modifier: 0 },
        charisma: { score: 10, modifier: 0 },
      },
      initiativeBonus,
    });

    it('uses a 5E character\'s Dexterity modifier', async () => {
      // Dexterity 20 is +5, so every result must land in [6, 25]. A flat d20
      // could return 1..5, which this rejects.
      await linkCharacter('FIFTH_EDITION', fifthEditionSheet(20));
      const gm = await server.connectAndAuth(gmCookie, campaignId);

      for (let i = 0; i < 12; i++) {
        const rolled = waitForEvent<InitiativeState>(gm, 'initiative.state');
        gm.emit('initiative.roll', { tokenId: PLAYER_TOKEN_ID, mapId });
        const state = await rolled;
        const entry = state.combatants.find((c) => c.tokenId === PLAYER_TOKEN_ID);
        expect(entry?.initiative).toBeGreaterThanOrEqual(6);
        expect(entry?.initiative).toBeLessThanOrEqual(25);
      }

      gm.disconnect();
    });

    it('adds the manual bonus a feat gives', async () => {
      // Dexterity 14 (+2) with a feat's +5 is +7, so results land in [8, 27].
      await linkCharacter('FIFTH_EDITION', fifthEditionSheet(14, 5));
      const gm = await server.connectAndAuth(gmCookie, campaignId);

      const logged = waitForEvent<{ expression: string }>(gm, 'dice.rolled');
      const rolled = waitForEvent<InitiativeState>(gm, 'initiative.state');
      gm.emit('initiative.roll', { tokenId: PLAYER_TOKEN_ID, mapId });

      expect((await logged).expression).toBe('1d20+7');
      const entry = (await rolled).combatants.find((c) => c.tokenId === PLAYER_TOKEN_ID);
      expect(entry?.initiative).toBeGreaterThanOrEqual(8);
      expect(entry?.initiative).toBeLessThanOrEqual(27);

      gm.disconnect();
    });

    it('ignores a dice expression the client tries to supply', async () => {
      // The server derives its own, so a client cannot roll d100 for initiative.
      await linkCharacter('FIFTH_EDITION', fifthEditionSheet(14));
      const gm = await server.connectAndAuth(gmCookie, campaignId);

      const logged = waitForEvent<{ expression: string }>(gm, 'dice.rolled');
      gm.emit('initiative.roll', { tokenId: PLAYER_TOKEN_ID, mapId, expression: '1d100+99' });

      expect((await logged).expression).toBe('1d20+2');
      gm.disconnect();
    });

    it('takes a Horror d100 character\'s DEX without rolling', async () => {
      // Horror d100 ranks combatants in DEX order; there is no roll.
      await linkCharacter('HORROR_D100', {
        characteristics: { STR: 10, CON: 10, SIZ: 10, INT: 10, POW: 10, DEX: 13, CHA: 10 },
      });
      const gm = await server.connectAndAuth(gmCookie, campaignId);

      const rolled = waitForEvent<InitiativeState>(gm, 'initiative.state');
      const noDice = expectNoEvent(gm, 'dice.rolled', 600);
      gm.emit('initiative.roll', { tokenId: PLAYER_TOKEN_ID, mapId });

      const entry = (await rolled).combatants.find((c) => c.tokenId === PLAYER_TOKEN_ID);
      expect(entry?.initiative).toBe(13);   // exactly DEX, every time
      await noDice;                        // and nothing claimed dice were thrown

      gm.disconnect();
    });

    it('takes the DEX of a Horror d100 character still stored in the shape before 1.7.0, on the new scale, and writes nothing', async () => {
      // DEX 70 on the old scale is 14 on the open rules'.
      const id = await linkCharacter('HORROR_D100', oldHorrorD100Sheet('v1.6.0-detective-played'));
      const before = await prisma.character.findUniqueOrThrow({ where: { id } });
      const gm = await server.connectAndAuth(gmCookie, campaignId);

      const rolled = waitForEvent<InitiativeState>(gm, 'initiative.state');
      gm.emit('initiative.roll', { tokenId: PLAYER_TOKEN_ID, mapId });

      expect((await rolled).combatants.find((c) => c.tokenId === PLAYER_TOKEN_ID)?.initiative).toBe(14);
      expect(await prisma.character.findUniqueOrThrow({ where: { id } })).toEqual(before);
      gm.disconnect();
    });

    it('uses a Fantasy d20 character\'s Perception, or the skill they switch to', async () => {
      // Level 1, trained: Perception 3 + Wisdom 6 is +9; Stealth 3 + Dexterity
      // 1 is +4. Worked out from these parts, the stored totals left at 0.
      await linkCharacter('FANTASY_D20', {
        level: 1,
        attributes: { wisdom: { score: 22, modifier: 6 }, dexterity: { score: 12, modifier: 1 } },
        initiative: { usedStat: 'stealth', bonus: 0 },
        perception: { proficiencyRank: 'trained', bonus: 0 },
        skills: { stealth: { attribute: 'dexterity', proficiencyRank: 'trained', bonus: 0 } },
      });
      const gm = await server.connectAndAuth(gmCookie, campaignId);

      const logged = waitForEvent<{ expression: string }>(gm, 'dice.rolled');
      gm.emit('initiative.roll', { tokenId: PLAYER_TOKEN_ID, mapId });
      expect((await logged).expression).toBe('1d20+4');

      gm.disconnect();
    });

    it('falls back to a plain d20 for a token with nothing to derive from', async () => {
      const gm = await server.connectAndAuth(gmCookie, campaignId);

      const logged = waitForEvent<{ expression: string }>(gm, 'dice.rolled');
      gm.emit('initiative.roll', { tokenId: GM_TOKEN_ID, mapId });   // plain NPC, no stat block
      expect((await logged).expression).toBe('1d20');

      gm.disconnect();
    });

    // A player may control a token with no sheet and no stat block — a GM can
    // assign them one — which is the one path where a client expression would
    // otherwise be used. It must not be, or a player could name their own dice.
    it('ignores a player\'s dice expression even when nothing can be derived', async () => {
      const gm = await server.connectAndAuth(gmCookie, campaignId);
      const player = await server.connectAndAuth(player1Cookie, campaignId);

      const added = waitForEvent<InitiativeState>(player, 'initiative.state');
      gm.emit('initiative.add', { tokenId: PLAYER_TOKEN_ID, mapId });
      await added;

      const logged = waitForEvent<{ expression: string }>(gm, 'dice.rolled');
      const rolled = waitForEvent<InitiativeState>(player, 'initiative.state');
      // The seeded Hero token has no characterId and no statBlock.
      player.emit('initiative.roll', { tokenId: PLAYER_TOKEN_ID, mapId, expression: '1d20+9999' });

      expect((await logged).expression).toBe('1d20');
      const entry = (await rolled).combatants.find((c) => c.tokenId === PLAYER_TOKEN_ID);
      expect(entry?.initiative).toBeLessThanOrEqual(20);

      gm.disconnect();
      player.disconnect();
    });

    // The GM keeps the fallback: they can type any initiative value in by hand
    // anyway, so there is nothing to gain by restricting them.
    it('still honours the GM\'s own expression on the fallback path', async () => {
      const gm = await server.connectAndAuth(gmCookie, campaignId);

      const logged = waitForEvent<{ expression: string }>(gm, 'dice.rolled');
      gm.emit('initiative.roll', { tokenId: GM_TOKEN_ID, mapId, expression: '1d20+3' });
      expect((await logged).expression).toBe('1d20+3');

      gm.disconnect();
    });
  });
});

// ── 6b. Map pings ────────────────────────────────────────────────────────────

describe('map pings', () => {
  it('a PLAYER can ping, and every member including the sender receives it', async () => {
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(player1Cookie, campaignId);

    const gmSees = waitForEvent<{ mapId: string; x: number; y: number; userId: string }>(gm, 'map.pinged');
    const senderSees = waitForEvent<{ x: number; y: number }>(player, 'map.pinged');

    player.emit('map.ping', { mapId, x: 123.5, y: 456.25 });

    const received = await gmSees;
    expect(received.mapId).toBe(mapId);
    expect(received.x).toBeCloseTo(123.5);
    expect(received.y).toBeCloseTo(456.25);
    // Only the id travels — clients resolve the name and colour locally
    expect(received.userId).toBeTruthy();
    expect(received).not.toHaveProperty('name');

    // io.to (not socket.to) — the sender sees their own ping
    expect((await senderSees).x).toBeCloseTo(123.5);

    gm.disconnect();
    player.disconnect();
  });

  it('ignores a ping with non-finite coordinates', async () => {
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(player1Cookie, campaignId);

    let seen = false;
    gm.on('map.pinged', () => { seen = true; });

    player.emit('map.ping', { mapId, x: Number.NaN, y: 10 });
    player.emit('map.ping', { mapId, x: 10, y: Number.POSITIVE_INFINITY });
    player.emit('map.ping', { mapId, x: '5' as unknown as number, y: 10 });

    // A valid ping afterwards proves the socket is still live and that the
    // three above were dropped rather than merely slow.
    const valid = waitForEvent<{ x: number }>(gm, 'map.pinged');
    player.emit('map.ping', { mapId, x: 7, y: 8 });
    expect((await valid).x).toBe(7);
    expect(seen).toBe(true); // only from the valid one

    gm.disconnect();
    player.disconnect();
  });

  // Every screen draws a ping where it says, so one far off any map is
  // dropped as a non-number is: silently, and before the limit, so a burst
  // of them costs the sender none of their ten pings.
  it('ignores a ping far off any map, and counts none against the limit', async () => {
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(player2Cookie, campaignId);

    const first = waitForEvent<{ x: number; y: number }>(gm, 'map.pinged');
    const silent = expectNoEvent(player, 'error');
    for (let i = 0; i < 6; i++) player.emit('map.ping', { mapId, x: i % 2 === 0 ? 1e9 : -1e9, y: 10 });
    for (let i = 0; i < 6; i++) player.emit('map.ping', { mapId, x: 10, y: i % 2 === 0 ? 1e9 : -1e9 });
    player.emit('map.ping', { mapId, x: 7, y: 8 });

    const received = await first;
    expect(received.x).toBe(7);
    expect(received.y).toBe(8);
    await silent;

    gm.disconnect();
    player.disconnect();
  });
});

// ── 7. Chat ──────────────────────────────────────────────────────────────────

describe('chat', () => {
  it('broadcasts and persists a chat message', async () => {
    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const gm = await server.connectAndAuth(gmCookie, campaignId);

    const gmSees = waitForEvent<{ id: string; userId: string; userName: string; content: string; type: string }>(gm, 'chat.message');
    player.emit('chat.message', { content: 'Hello from the integration test', type: 'PLAYER' });

    const msg = await gmSees;
    expect(msg.userId).toBe(player1Id);
    expect(msg.content).toBe('Hello from the integration test');
    expect(msg.type).toBe('PLAYER');

    const row = await prisma.message.findUnique({ where: { id: msg.id } });
    expect(row?.content).toBe('Hello from the integration test');

    player.disconnect();
    gm.disconnect();
  });

  it('rejects an invalid message type', async () => {
    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const denial = waitForEvent<{ message: string }>(player, 'error');
    player.emit('chat.message', { content: 'hi', type: 'SYSTEM' });
    expect((await denial).message).toBe('Invalid message type. Must be PLAYER or GM.');
    player.disconnect();
  });

  it('marks a player\'s message PLAYER even when the payload claims GM', async () => {
    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const gm = await server.connectAndAuth(gmCookie, campaignId);

    const gmSees = waitForEvent<{ id: string; type: string }>(gm, 'chat.message');
    player.emit('chat.message', { content: 'You all take 4d6 damage.', type: 'GM' });

    const msg = await gmSees;
    expect(msg.type).toBe('PLAYER');
    const row = await prisma.message.findUnique({ where: { id: msg.id } });
    expect(row?.type).toBe('PLAYER');

    player.disconnect();
    gm.disconnect();
  });

  it('gives the GM\'s message the type GM, and PLAYER when the GM asks for it', async () => {
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(player1Cookie, campaignId);

    const first = waitForEvent<{ type: string }>(player, 'chat.message');
    gm.emit('chat.message', { content: 'The door creaks open.', type: 'GM' });
    expect((await first).type).toBe('GM');

    const second = waitForEvent<{ type: string }>(player, 'chat.message');
    gm.emit('chat.message', { content: '(ooc) back in five', type: 'PLAYER' });
    expect((await second).type).toBe('PLAYER');

    gm.disconnect();
    player.disconnect();
  });

  it('enforces the campaign chat cooldown', async () => {
    await prisma.campaign.update({
      where: { id: campaignId },
      data: { chatCooldownEnabled: true, chatCooldownSeconds: 30 },
    });

    const player = await server.connectAndAuth(player2Cookie, campaignId);
    const first = waitForEvent(player, 'chat.message');
    player.emit('chat.message', { content: 'first', type: 'PLAYER' });
    await first;

    const denial = waitForEvent<{ message: string }>(player, 'error');
    player.emit('chat.message', { content: 'second too fast', type: 'PLAYER' });
    expect((await denial).message).toContain('Rate limit');
    player.disconnect();
  });
});

// ── 8. Dice ──────────────────────────────────────────────────────────────────

describe('dice', () => {
  it('broadcasts and persists a dice roll', async () => {
    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const gm = await server.connectAndAuth(gmCookie, campaignId);

    const gmSees = waitForEvent<{ userId: string; expression: string; result: number }>(gm, 'dice.rolled');
    player.emit('dice.roll', { expression: '1d20' });

    const roll = await gmSees;
    expect(roll.userId).toBe(player1Id);
    expect(roll.expression).toBe('1d20');
    expect(roll.result).toBeGreaterThanOrEqual(1);
    expect(roll.result).toBeLessThanOrEqual(20);

    const rows = await prisma.diceRoll.findMany({ where: { campaignId, userId: player1Id, expression: '1d20' } });
    expect(rows.length).toBeGreaterThanOrEqual(1);

    player.disconnect();
    gm.disconnect();
  });

  it('rejects an invalid dice expression', async () => {
    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const denial = waitForEvent<{ message: string }>(player, 'error');
    player.emit('dice.roll', { expression: 'not-dice' });
    expect((await denial).message).toContain('Invalid dice expression');
    player.disconnect();
  });
});

// ── 9. Spirit layer filtering ────────────────────────────────────────────────

describe('spirit layer filtering', () => {
  it('refuses a spirit style outside the allowlist and broadcasts nothing', async () => {
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(player1Cookie, campaignId);

    const denial = waitForEvent<{ message: string }>(gm, 'error');
    const nothing = expectNoEvent(player, 'spirit_layer.style_changed');
    gm.emit('spirit_layer.style_change', { style: 'custom:url(https://evil.example/x.svg):wispy' });

    expect((await denial).message).toMatch(/style/i);
    await nothing;
    gm.disconnect();
    player.disconnect();
  });

  it('broadcasts a valid custom spirit style', async () => {
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(player1Cookie, campaignId);

    const seen = waitForEvent<{ style: string }>(player, 'spirit_layer.style_changed');
    gm.emit('spirit_layer.style_change', { style: 'custom:#7c3aed:dream' });
    expect((await seen).style).toBe('custom:#7c3aed:dream');

    gm.disconnect();
    player.disconnect();
  });

  it('spirit token movement is hidden from players without spirit visibility', async () => {
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(player1Cookie, campaignId);

    // GM (sender) receives the spirit-branch broadcast; the player must not.
    const gmSees = waitForEvent<{ tokenId: string }>(gm, 'token.moved');
    const playerBlind = expectNoEvent(player, 'token.moved');
    gm.emit('token.move.end', { tokenId: SPIRIT_TOKEN_ID, mapId, x: 16, y: 16 });

    expect((await gmSees).tokenId).toBe(SPIRIT_TOKEN_ID);
    await playerBlind;

    gm.disconnect();
    player.disconnect();
  });

  it('spirit token movement reaches players once the spirit layer is enabled', async () => {
    await prisma.campaign.update({ where: { id: campaignId }, data: { spiritLayerEnabled: true } });

    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(player1Cookie, campaignId);

    const playerSees = waitForEvent<{ tokenId: string; x: number }>(player, 'token.moved');
    gm.emit('token.move.end', { tokenId: SPIRIT_TOKEN_ID, mapId, x: 17, y: 17 });

    const moved = await playerSees;
    expect(moved.tokenId).toBe(SPIRIT_TOKEN_ID);
    expect(moved.x).toBe(17);

    gm.disconnect();
    player.disconnect();
  });

  it('a player controlling a spirit token has crossed over and can move it', async () => {
    // A player whose own token sits on the spirit layer of the
    // current map has personally crossed over — spirit visibility is granted
    // even while the campaign-wide toggle is off.
    const tokens = seedTokens();
    tokens[2].controlledBy = player1Id;
    await prisma.map.update({ where: { id: mapId }, data: { tokens: toJson(tokens) } });

    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const gm = await server.connectAndAuth(gmCookie, campaignId);

    const gmSees = waitForEvent<{ tokenId: string; x: number }>(gm, 'token.moved');
    player.emit('token.move.end', { tokenId: SPIRIT_TOKEN_ID, mapId, x: 18, y: 18 });

    const moved = await gmSees;
    expect(moved.tokenId).toBe(SPIRIT_TOKEN_ID);
    expect(moved.x).toBe(18);

    const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } });
    const token = readTokens(map.tokens).find((t) => t.id === SPIRIT_TOKEN_ID);
    expect(token?.position).toEqual({ x: 18, y: 18 });

    player.disconnect();
    gm.disconnect();
  });

  // A hidden spirit token does not take its player across, so they may not
  // act on it. token.move.start and token.move.end refuse; the frames in
  // between used to go out anyway, to the GM and any player who could see
  // the plane.
  it('drops the drag frames of a player who has not crossed over', async () => {
    await prisma.campaign.update({ where: { id: campaignId }, data: { spiritLayerEnabled: false } });
    const tokens = seedTokens();
    tokens[2].controlledBy = player1Id;
    tokens[2].visible = false;
    await prisma.map.update({ where: { id: mapId }, data: { tokens: toJson(tokens) } });

    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const quiet = expectNoEvent(gm, 'token.moved', 800);
    player.emit('token.move.start', { tokenId: SPIRIT_TOKEN_ID, mapId });
    player.emit('token.move', { tokenId: SPIRIT_TOKEN_ID, mapId, x: 16, y: 16 });
    await expect(quiet).resolves.toBeUndefined();

    player.disconnect();
    gm.disconnect();
  });

  it('a player without control cannot move a spirit token', async () => {
    // Spirit layer globally enabled (so the player can SEE it), but the token
    // is not theirs — the controlledBy permission check still applies.
    await prisma.campaign.update({ where: { id: campaignId }, data: { spiritLayerEnabled: true } });

    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const denial = waitForEvent<{ message: string }>(player, 'error');
    player.emit('token.move.end', { tokenId: SPIRIT_TOKEN_ID, mapId, x: 19, y: 19 });
    expect((await denial).message).toBe('You do not have permission to move this token');
    player.disconnect();
  });
});

// ── 10. Hit dice ─────────────────────────────────────────────────────────────

describe('hit dice', () => {
  /** The hit dice pools inside a stored sheet blob. */
  const hitDiceOf = (data: unknown) => (data as { hitDice: Array<{ remaining: number }> }).hitDice;

  /** A 5e character with one hit dice pool, owned by player 1 and in the campaign. */
  async function giveHitDice(remaining: number, pool: Record<string, unknown> = { total: '5d10' }) {
    const character = await prisma.character.create({
      data: {
        userId: player1Id,
        campaignId,
        name: 'Hit Dice Test',
        gameSystem: 'FIFTH_EDITION',
        data: toJson({ hitDice: [{ class: 'fighter', ...pool, remaining }] }),
      },
    });
    // The handler looks the character up through the membership, the same way
    // character.hp.update does.
    await prisma.campaignMembership.updateMany({
      where: { campaignId, userId: player1Id },
      data: { characterIds: [character.id] },
    });
    return character.id;
  }

  it('spends one die from a pool written in the current die/maximum shape', async () => {
    const characterId = await giveHitDice(3, { die: 'd10', maximum: 3 });
    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const spent = waitForEvent<{ character: { data: { hitDice: Array<{ die: string; maximum: number; remaining: number }> } } }>(player, 'character.updated');
    player.emit('character.hitdice.spend', { characterId, index: 0 });
    const pool = (await spent).character.data.hitDice[0];
    expect(pool).toMatchObject({ die: 'd10', maximum: 3, remaining: 2 });
    player.disconnect();
  });

  it('spends one die and tells the campaign', async () => {
    const characterId = await giveHitDice(3);
    const player = await server.connectAndAuth(player1Cookie, campaignId);
    const gm = await server.connectAndAuth(gmCookie, campaignId);

    const gmSees = waitForEvent<{ characterId: string; character: { data: { hitDice: Array<{ remaining: number }> } } }>(gm, 'character.updated');
    player.emit('character.hitdice.spend', { characterId, index: 0 });

    const update = await gmSees;
    expect(update.characterId).toBe(characterId);
    expect(update.character.data.hitDice[0].remaining).toBe(2);

    // Persisted, not just broadcast.
    const row = await prisma.character.findUniqueOrThrow({ where: { id: characterId } });
    expect(hitDiceOf(row.data)[0].remaining).toBe(2);

    player.disconnect();
    gm.disconnect();
  });

  it('refuses to spend a die that is not there', async () => {
    const characterId = await giveHitDice(0);
    const player = await server.connectAndAuth(player1Cookie, campaignId);

    const denial = waitForEvent<{ message: string }>(player, 'error');
    player.emit('character.hitdice.spend', { characterId, index: 0 });
    expect((await denial).message).toMatch(/no hit dice remaining/i);

    const row = await prisma.character.findUniqueOrThrow({ where: { id: characterId } });
    expect(hitDiceOf(row.data)[0].remaining).toBe(0);

    player.disconnect();
  });

  it('refuses a player spending another player’s hit die', async () => {
    const characterId = await giveHitDice(3);
    const other = await server.connectAndAuth(player2Cookie, campaignId);

    const denial = waitForEvent<{ message: string }>(other, 'error');
    other.emit('character.hitdice.spend', { characterId, index: 0 });
    expect((await denial).message).toMatch(/permission/i);

    const row = await prisma.character.findUniqueOrThrow({ where: { id: characterId } });
    expect(hitDiceOf(row.data)[0].remaining).toBe(3);

    other.disconnect();
  });

  it('lets the GM spend for a player, to cover an absent one', async () => {
    const characterId = await giveHitDice(3);
    const gm = await server.connectAndAuth(gmCookie, campaignId);

    const spent = waitForEvent<{ character: { data: { hitDice: Array<{ remaining: number }> } } }>(gm, 'character.updated');
    gm.emit('character.hitdice.spend', { characterId, index: 0 });
    expect((await spent).character.data.hitDice[0].remaining).toBe(2);

    gm.disconnect();
  });

  it('refuses an index that is not in the pool', async () => {
    const characterId = await giveHitDice(3);
    const player = await server.connectAndAuth(player1Cookie, campaignId);

    const denial = waitForEvent<{ message: string }>(player, 'error');
    player.emit('character.hitdice.spend', { characterId, index: 7 });
    expect((await denial).message).toMatch(/hit dice/i);

    player.disconnect();
  });
});
