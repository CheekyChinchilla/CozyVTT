/**
 * The edits of walls, lights and fog can be answered.
 *
 * The GM's page draws an edit as it sends it. A refusal was an `error` event
 * that named nothing, and none at all past the flood ceiling, so the page could
 * not tell which of its edits had been refused and kept drawing it: a light it
 * had put out, or ground it had covered, that the players still saw. Each of
 * them sent with an acknowledgement is answered once, `{ ok: true }` or
 * `{ ok: false, error }`, with no `error` event, the flood ceiling included.
 * Without one, a refusal is still an `error` event.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import type { Socket as ClientSocket } from 'socket.io-client';
import { prisma } from '../../config/database';
import { MAP_TURN_LIMITS, withMapsLocked } from '../../utils/mapTokens';
import { toJson } from '../../utils/prisma-json';
import { createWsTestServer, expectNoEvent, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { MAX_LIGHT_SOURCES, MAX_WALL_SEGMENTS, TOO_MANY_LIGHTS_MESSAGE, TOO_MANY_WALLS_MESSAGE } from '../../validators/walls';
import { MAP_EDITS_PER_SECOND, TOO_MANY_MAP_EDITS_MESSAGE } from '../shared';

jest.setTimeout(30000);

const runId = randomUUID().slice(0, 8);

let server: WsTestServer;
let gmId: string;
let playerId: string;
let campaignId: string;
let gmCookie: string;
let playerCookie: string;

type Answer = { ok: true } | { ok: false; error: string };

const wall = () => ({ id: randomUUID(), x1: 100, y1: 100, x2: 300, y2: 100, type: 'wall' });
const light = () => ({ id: randomUUID(), x: 500, y: 500, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A map of the campaign, empty or already holding as many walls and lights as a map may. */
async function mapOf(full: boolean): Promise<string> {
  const map = await prisma.map.create({
    data: {
      campaignId, name: full ? 'Full' : 'Empty', imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x',
      width: 20, height: 20, gridSize: 50, tokens: [], annotations: [],
      wallSegments: toJson(full ? Array.from({ length: MAX_WALL_SEGMENTS }, wall) : []),
      lights: toJson(full ? Array.from({ length: MAX_LIGHT_SOURCES }, light) : []),
    },
  });
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: map.id } });
  return map.id;
}
const counts = async (mapId: string) => {
  const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { wallSegments: true, lights: true } });
  return { walls: (map.wallSegments as unknown[]).length, lights: (map.lights as unknown[]).length };
};

/** Send an edit with an acknowledgement, and the answer, which must come with no `error` event. */
async function asked(page: ClientSocket, event: string, data: object): Promise<Answer> {
  const noError = expectNoEvent(page, 'error', 500);
  const answer = await new Promise<Answer>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer to ${event}`)), 5000);
    page.emit(event, data, (reply: Answer) => { clearTimeout(timer); resolve(reply); });
  });
  await noError;
  return answer;
}

beforeAll(async () => {
  const [gm, player] = await Promise.all(
    ['dm', 'player'].map((name) =>
      prisma.user.create({ data: { email: `wallanswers-${name}-${runId}@test.cozyvtt.local`, passwordHash: 'not-used-by-socket-auth', displayName: `Answers ${name}` } })
    )
  );
  gmId = gm.id;
  playerId = player.id;
  campaignId = (await prisma.campaign.create({ data: { name: `Wall answers ${runId}`, ownerId: gmId, vibeSettings: {} } })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  server = await createWsTestServer();
  [gmCookie, playerCookie] = await Promise.all([server.loginAs(gmId), server.loginAs(playerId)]);
});

beforeEach(async () => {
  // A fresh second for the edit ceiling.
  await sleep(1100);
});

afterAll(async () => {
  await server?.close();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId } });
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.user.deleteMany({ where: { id: { in: [gmId, playerId] } } });
  await prisma.$disconnect();
});

describe('wall:add', () => {
  it('answers ok for a wall it stores', async () => {
    const mapId = await mapOf(false);
    const page = await server.connectAndAuth(gmCookie, campaignId);

    expect(await asked(page, 'wall:add', { mapId, segment: wall() })).toEqual({ ok: true });
    expect((await counts(mapId)).walls).toBe(1);
    page.disconnect();
  });

  it('answers the refusal of a wall past the cap', async () => {
    const mapId = await mapOf(true);
    const page = await server.connectAndAuth(gmCookie, campaignId);

    expect(await asked(page, 'wall:add', { mapId, segment: wall() })).toEqual({ ok: false, error: TOO_MANY_WALLS_MESSAGE });
    expect((await counts(mapId)).walls).toBe(MAX_WALL_SEGMENTS);
    page.disconnect();
  });

  it('answers any other refusal the same way', async () => {
    const mapId = await mapOf(false);
    const page = await server.connectAndAuth(gmCookie, campaignId);

    expect(await asked(page, 'wall:add', { mapId: randomUUID(), segment: wall() })).toEqual({ ok: false, error: 'Map not found' });
    expect(await asked(page, 'wall:add', { mapId, segment: { ...wall(), x2: 'far' } })).toMatchObject({ ok: false });
    page.disconnect();
    const player = await server.connectAndAuth(playerCookie, campaignId);
    expect(await asked(player, 'wall:add', { mapId, segment: wall() })).toEqual({ ok: false, error: 'Only GMs can add wall segments' });
    player.disconnect();
  });

  it('answers an add past the edit ceiling, where it was dropped without a word', async () => {
    const mapId = await mapOf(false);
    const page = await server.connectAndAuth(gmCookie, campaignId);

    const answers = await Promise.all(Array.from({ length: MAP_EDITS_PER_SECOND + 1 }, () =>
      new Promise<Answer>((resolve) => { page.emit('wall:add', { mapId, segment: wall() }, resolve); })));

    expect(answers.filter((a) => a.ok)).toHaveLength(MAP_EDITS_PER_SECOND);
    expect(answers.filter((a) => !a.ok)).toEqual([{ ok: false, error: TOO_MANY_MAP_EDITS_MESSAGE }]);
    page.disconnect();
  });

  it('still refuses with an error event when sent without an acknowledgement', async () => {
    const mapId = await mapOf(true);
    const page = await server.connectAndAuth(gmCookie, campaignId);
    const refused = waitForEvent<{ message: string }>(page, 'error');

    page.emit('wall:add', { mapId, segment: wall() });

    expect((await refused).message).toBe(TOO_MANY_WALLS_MESSAGE);
    page.disconnect();
  });
});

describe('walls:replace', () => {
  it('answers ok for a list it stores, and the refusal of one past the cap', async () => {
    const mapId = await mapOf(false);
    const page = await server.connectAndAuth(gmCookie, campaignId);

    expect(await asked(page, 'walls:replace', { mapId, segments: [wall(), wall()] })).toEqual({ ok: true });
    expect(await asked(page, 'walls:replace', { mapId, segments: Array.from({ length: MAX_WALL_SEGMENTS + 1 }, wall) }))
      .toEqual({ ok: false, error: TOO_MANY_WALLS_MESSAGE });
    expect((await counts(mapId)).walls).toBe(2);
    page.disconnect();
  });
});

describe('light:add', () => {
  it('answers ok for a light it stores, and the refusal of one past the cap', async () => {
    const roomy = await mapOf(false);
    const page = await server.connectAndAuth(gmCookie, campaignId);
    expect(await asked(page, 'light:add', { mapId: roomy, light: light() })).toEqual({ ok: true });
    expect((await counts(roomy)).lights).toBe(1);

    const full = await mapOf(true);
    expect(await asked(page, 'light:add', { mapId: full, light: light() })).toEqual({ ok: false, error: TOO_MANY_LIGHTS_MESSAGE });
    expect((await counts(full)).lights).toBe(MAX_LIGHT_SOURCES);
    page.disconnect();
  });
});

describe('the edits that change or remove one, and those of the fog', () => {
  const [WALL, DOOR, LIGHT] = [wall(), { ...wall(), type: 'door-closed' }, light()];
  /** A map with a wall, a door, a light and its fog on, which the table is on. */
  async function laidOut(): Promise<string> {
    const mapId = await mapOf(false);
    await prisma.map.update({ where: { id: mapId }, data: { wallSegments: toJson([WALL, DOOR]), lights: toJson([LIGHT]), fogEnabled: true, fogData: undefined } });
    return mapId;
  }
  const stored = (mapId: string) => prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { wallSegments: true, lights: true, fogData: true } });
  /** Each edit: its event, what it is sent with, and what another member is refused with, who may toggle a door. */
  const EDITS: Array<[string, object, string | null]> = [
    ['wall:remove', { segmentId: WALL.id }, 'Only GMs can remove wall segments'],
    ['wall:update', { segment: { ...DOOR, type: 'door-open' } }, null],
    ['light:remove', { lightId: LIGHT.id }, 'Only GMs can remove light sources'],
    ['light:update', { light: { ...LIGHT, x: 600 } }, 'Only GMs can update light sources'],
    ['lights:replace', { lights: [] }, 'Only GMs can replace light sources'],
    ['fog:operation', { operation: { op: 'reveal_all' } }, 'Only GMs can modify fog of war'],
  ];

  it.each(EDITS)('%s is answered once it is stored, and with why it is not', async (event, edit, toAPlayer) => {
    const mapId = await laidOut();
    const before = await stored(mapId);
    const page = await server.connectAndAuth(gmCookie, campaignId);

    expect(await asked(page, event, { mapId: randomUUID(), ...edit })).toEqual({ ok: false, error: 'Map not found' });
    expect(await stored(mapId)).toEqual(before);
    expect(await asked(page, event, { mapId, ...edit })).toEqual({ ok: true });
    expect(await stored(mapId)).not.toEqual(before);
    page.disconnect();

    if (toAPlayer === null) return;
    const player = await server.connectAndAuth(playerCookie, campaignId);
    expect(await asked(player, event, { mapId, ...edit })).toEqual({ ok: false, error: toAPlayer });
    player.disconnect();
  });

  it.each(EDITS)('%s that did not get its turn in time is refused, and stores nothing', async (event, edit) => {
    const mapId = await laidOut();
    const before = await stored(mapId);
    const page = await server.connectAndAuth(gmCookie, campaignId);
    let letGo = () => { /* set below */ };
    const held = new Promise<void>((resolve) => { letGo = resolve; });
    const turn = withMapsLocked([mapId], () => held);
    jest.replaceProperty(MAP_TURN_LIMITS, 'waitMs', 200);
    try {
      expect(await asked(page, event, { mapId, ...edit })).toEqual({ ok: false, error: 'The server is busy with other requests, so this one was not made. Try again in a moment.' });
    } finally {
      jest.restoreAllMocks();
      letGo();
      await turn;
    }
    expect(await stored(mapId)).toEqual(before);
    page.disconnect();
  });

  it('a player who tries a door they may not open is answered, and sent it as it stands', async () => {
    const mapId = await laidOut();
    await prisma.map.update({ where: { id: mapId }, data: { fogEnabled: false, wallSegments: toJson([{ ...DOOR, type: 'door-locked' }]) } });
    const player = await server.connectAndAuth(playerCookie, campaignId);
    const asItStands = waitForEvent<{ segment: object }>(player, 'wall:updated');
    expect(await asked(player, 'wall:update', { mapId, segment: { ...DOOR, type: 'door-open' } })).toEqual({ ok: false, error: 'That door is locked' });
    // As the player is sent any locked door: closed, and not that it is locked.
    expect((await asItStands).segment).toEqual(DOOR);
    player.disconnect();
  });

  it('the fog past its ceiling is answered, where it was dropped without a word', async () => {
    const mapId = await laidOut();
    const page = await server.connectAndAuth(gmCookie, campaignId);
    const answers = await Promise.all(Array.from({ length: 11 }, () =>
      new Promise<Answer>((resolve) => { page.emit('fog:operation', { mapId, operation: { op: 'hide_all' } }, resolve); })));
    expect(answers.filter(({ ok }) => ok)).toHaveLength(10);
    expect(answers.filter(({ ok }) => !ok)).toEqual([{ ok: false, error: 'Too many fog changes at once. Wait a moment, then try again.' }]);
    page.disconnect();
  });

  it('a box of fog drawn on the map as it was before an edit of it is answered as not made', async () => {
    const mapId = await laidOut();
    const page = await server.connectAndAuth(gmCookie, campaignId);
    const before = await stored(mapId);
    const drawnOn = { width: 10, height: 20, imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0 };
    expect(await asked(page, 'fog:operation', { mapId, operation: { op: 'hide', cells: [0, 1] }, ...drawnOn }))
      .toEqual({ ok: false, error: 'The map has changed since you drew that, so the fog is as it was. Draw it again.' });
    expect(await stored(mapId)).toEqual(before);
    page.disconnect();
  });
});
