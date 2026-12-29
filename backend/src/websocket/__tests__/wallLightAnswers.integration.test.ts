/**
 * The edits of walls, lights and fog can be answered.
 *
 * A page draws its change of a wall, a light or the fog as it sends it. A
 * refusal is an `error` event that names nothing, so the page cannot tell
 * which of its changes was refused. Sent with an acknowledgement, each is
 * answered once, `{ ok: true }` or `{ ok: false, error }`, with no `error`
 * event, the flood ceiling included. Without one, a refusal is still an
 * `error` event. So are the two other changes a page shows before they are
 * made: the initiative order, and how the playing track sounds.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import type { Socket as ClientSocket } from 'socket.io-client';
import { prisma } from '../../config/database';
import { NOT_MADE } from '../../services/changeThatWaits';
import { MAP_TURN_LIMITS, withMapsLocked } from '../../utils/mapTokens';
import { toJson } from '../../utils/prisma-json';
import { createWsTestServer, expectNoEvent, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { WALL_OUTSIDE_MAP_MESSAGE } from '../../validators/maps';
import {
  DUPLICATE_WALL_ID_MESSAGE, MAX_LIGHT_SOURCES, MAX_WALL_PARTS, MAX_WALL_SEGMENTS, TOO_MANY_LIGHTS_MESSAGE, TOO_MANY_WALLS_MESSAGE, WALL_PARTS_MESSAGE,
} from '../../validators/walls';
import { FOG_OF_ANOTHER_MAP_MESSAGE, TOO_MANY_FOG_OPERATIONS_MESSAGE } from '../handlers/fog';
import { MAP_EDITS_PER_SECOND, SOCKET_CEILINGS, TOO_MANY_MAP_EDITS_MESSAGE } from '../shared';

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

describe('wall:split', () => {
  const parts = (count: number) => Array.from({ length: count }, wall);
  const door = () => ({ ...wall(), x2: 150, type: 'door-locked' });

  it('puts the parts in the place of the wall, and tells everyone of it once, with the walls there are', async () => {
    const [split, other] = [wall(), wall()];
    const mapId = await mapWith([split, other], []);
    const [page, player] = [await server.connectAndAuth(gmCookie, campaignId), await server.connectAndAuth(playerCookie, campaignId)];
    const heard: Array<[who: string, event: string, data: unknown]> = [];
    for (const [who, socket] of [['gm', page], ['player', player]] as const) socket.onAny((event: string, data: unknown) => { if (event.startsWith('wall')) heard.push([who, event, data]); });
    const segments = [door(), wall()];

    expect(await asked(page, 'wall:split', { mapId, segmentId: split.id, segments, opId: 'split-1' })).toEqual({ ok: true });

    expect((await stored(mapId)).wallSegments).toEqual([other, ...segments]);
    // A locked door is a closed one to anyone but the GM.
    expect(heard).toHaveLength(2);
    expect(heard).toEqual(expect.arrayContaining([
      ['gm', 'walls:replaced', { mapId, segments: [other, ...segments], opId: 'split-1' }],
      ['player', 'walls:replaced', { mapId, segments: [other, { ...segments[0], type: 'door-closed' }, segments[1]], opId: 'split-1' }],
    ]));
    page.disconnect();
    player.disconnect();
  });

  it('leaves the wall whole where any part of it cannot be stored', async () => {
    const [split, other] = [wall(), wall()];
    const mapId = await mapWith([split, other], []);
    const page = await server.connectAndAuth(gmCookie, campaignId);
    const twice = wall();
    for (const [sent, error] of [
      [{ segmentId: randomUUID(), segments: parts(2) }, 'Wall segment not found'],
      [{ segmentId: split.id, segments: [wall(), { ...wall(), x2: 200_000 }] }, WALL_OUTSIDE_MAP_MESSAGE],
      [{ segmentId: split.id, segments: [wall(), { ...wall(), id: other.id }] }, DUPLICATE_WALL_ID_MESSAGE],
      [{ segmentId: split.id, segments: [twice, twice] }, `Two wall segments have the same id (${twice.id})`],
      [{ segmentId: split.id, segments: parts(MAX_WALL_PARTS + 1) }, WALL_PARTS_MESSAGE],
      [{ segmentId: split.id, segments: [] }, WALL_PARTS_MESSAGE],
      [{ segmentId: split.id }, expect.any(String)],
      [{ segments: parts(2) }, 'mapId and segmentId required'],
    ] as const) expect(await asked(page, 'wall:split', { mapId, ...sent })).toEqual({ ok: false, error });
    expect((await stored(mapId)).wallSegments).toEqual([split, other]);
    page.disconnect();
  });

  it('refuses a split past the cap, and takes a door the length of a wall on a full map', async () => {
    const mapId = await mapOf(true);
    const [{ id }] = (await stored(mapId)).wallSegments as Array<{ id: string }>;
    const page = await server.connectAndAuth(gmCookie, campaignId);

    expect(await asked(page, 'wall:split', { mapId, segmentId: id, segments: parts(2) })).toEqual({ ok: false, error: TOO_MANY_WALLS_MESSAGE });
    expect(await asked(page, 'wall:split', { mapId, segmentId: id, segments: [door()] })).toEqual({ ok: true });
    expect((await counts(mapId)).walls).toBe(MAX_WALL_SEGMENTS);
    page.disconnect();
  });

  it('is the GM’s alone', async () => {
    const split = wall();
    const mapId = await mapWith([split], []);
    const player = await server.connectAndAuth(playerCookie, campaignId);
    expect(await asked(player, 'wall:split', { mapId, segmentId: split.id, segments: parts(2) })).toEqual({ ok: false, error: 'Only GMs can split wall segments' });
    expect((await stored(mapId)).wallSegments).toEqual([split]);
    player.disconnect();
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

/** A map with these walls and lights, fog on, that the table is on. */
async function mapWith(walls: object[], lights: object[]): Promise<string> {
  const mapId = await mapOf(false);
  await prisma.map.update({ where: { id: mapId }, data: { wallSegments: toJson(walls), lights: toJson(lights), fogEnabled: true } });
  return mapId;
}
/** `count` of an event sent together, and what each is answered; 'nothing' for one that is not. */
const burst = (page: ClientSocket, count: number, event: string, data: object) =>
  Promise.all(Array.from({ length: count }, () =>
    new Promise<Answer>((resolve) => {
      page.timeout(3000).emit(event, data, (late: Error | null, reply: Answer) => resolve(late ? { ok: false, error: 'nothing' } : reply));
    })));
const stored = (mapId: string) =>
  prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { wallSegments: true, lights: true, fogData: true } });

describe('a change of a wall that is there', () => {
  it('is answered once it is stored', async () => {
    const [door, other] = [{ ...wall(), type: 'door-closed' }, wall()];
    const mapId = await mapWith([door, other], []);
    const page = await server.connectAndAuth(gmCookie, campaignId);

    expect(await asked(page, 'wall:update', { mapId, segment: { ...door, type: 'door-open' } })).toEqual({ ok: true });
    expect(await asked(page, 'wall:remove', { mapId, segmentId: other.id })).toEqual({ ok: true });
    expect((await stored(mapId)).wallSegments).toEqual([expect.objectContaining({ id: door.id, type: 'door-open' })]);
    page.disconnect();
  });

  it('is answered its refusal', async () => {
    const locked = { ...wall(), type: 'door-locked' };
    const mapId = await mapWith([locked], []);
    const page = await server.connectAndAuth(gmCookie, campaignId);
    expect(await asked(page, 'wall:remove', { mapId, segmentId: randomUUID() })).toEqual({ ok: false, error: 'Wall segment not found' });
    expect(await asked(page, 'wall:remove', { mapId })).toEqual({ ok: false, error: 'mapId and segmentId required' });
    expect(await asked(page, 'wall:update', { mapId, segment: wall() })).toMatchObject({ ok: false });
    expect(await asked(page, 'wall:update', { segment: locked })).toEqual({ ok: false, error: 'mapId required' });
    page.disconnect();

    const player = await server.connectAndAuth(playerCookie, campaignId);
    expect(await asked(player, 'wall:remove', { mapId, segmentId: locked.id })).toEqual({ ok: false, error: 'Only GMs can remove wall segments' });
    expect(await asked(player, 'wall:update', { mapId, segment: { ...locked, type: 'door-open' } })).toMatchObject({ ok: false });
    player.disconnect();
    expect((await stored(mapId)).wallSegments).toHaveLength(1);
  });
});

describe('a change of a light that is there', () => {
  it('is answered once it is stored', async () => {
    const [lamp, other] = [light(), light()];
    const mapId = await mapWith([], [lamp, other]);
    const page = await server.connectAndAuth(gmCookie, campaignId);

    expect(await asked(page, 'light:update', { mapId, light: { ...lamp, enabled: false } })).toEqual({ ok: true });
    expect(await asked(page, 'light:remove', { mapId, lightId: other.id })).toEqual({ ok: true });
    expect((await stored(mapId)).lights).toEqual([expect.objectContaining({ id: lamp.id, enabled: false })]);
    expect(await asked(page, 'lights:replace', { mapId, lights: [] })).toEqual({ ok: true });
    expect((await stored(mapId)).lights).toEqual([]);
    page.disconnect();
  });

  it('is answered its refusal', async () => {
    const lamp = light();
    const mapId = await mapWith([], [lamp]);
    const page = await server.connectAndAuth(gmCookie, campaignId);
    expect(await asked(page, 'light:remove', { mapId: randomUUID(), lightId: lamp.id })).toEqual({ ok: false, error: 'Map not found' });
    expect(await asked(page, 'light:update', { mapId, light: { ...lamp, x: 'far' } })).toMatchObject({ ok: false });
    expect(await asked(page, 'lights:replace', { mapId, lights: 'none' })).toMatchObject({ ok: false });
    page.disconnect();

    const player = await server.connectAndAuth(playerCookie, campaignId);
    for (const [event, data] of [['light:remove', { lightId: lamp.id }], ['light:update', { light: lamp }], ['lights:replace', { lights: [] }]] as const) {
      expect(await asked(player, event, { mapId, ...data })).toMatchObject({ ok: false, error: expect.stringMatching(/^Only GMs can/) });
    }
    player.disconnect();
    expect((await stored(mapId)).lights).toHaveLength(1);
  });
});

describe('fog:operation', () => {
  const reveal = { op: 'reveal', cells: [0, 1] };

  it('is answered once it is stored, and its refusal', async () => {
    const mapId = await mapWith([], []);
    const page = await server.connectAndAuth(gmCookie, campaignId);
    expect(await asked(page, 'fog:operation', { mapId, operation: reveal })).toEqual({ ok: true });
    expect(await asked(page, 'fog:operation', { mapId, operation: { op: 'lift' } })).toMatchObject({ ok: false });
    await prisma.map.update({ where: { id: mapId }, data: { fogEnabled: false } });
    expect(await asked(page, 'fog:operation', { mapId, operation: reveal })).toEqual({ ok: false, error: 'Fog of war is off for this map' });
    page.disconnect();

    const player = await server.connectAndAuth(playerCookie, campaignId);
    expect(await asked(player, 'fog:operation', { mapId, operation: reveal })).toEqual({ ok: false, error: 'Only GMs can modify fog of war' });
    player.disconnect();
  });

  it('is answered that the map has changed when it was drawn on another', async () => {
    const mapId = await mapWith([], []);
    const page = await server.connectAndAuth(gmCookie, campaignId);

    expect(await asked(page, 'fog:operation', { mapId, operation: reveal, width: 12, height: 12 }))
      .toEqual({ ok: false, error: FOG_OF_ANOTHER_MAP_MESSAGE });
    page.disconnect();
  });

  it('is answered past its ceiling, and dropped without a word when it asked for no answer', async () => {
    const mapId = await mapWith([], []);
    const page = await server.connectAndAuth(gmCookie, campaignId);

    const answers = await burst(page, 11, 'fog:operation', { mapId, operation: reveal });
    expect(answers.filter((a) => !a.ok)).toEqual([{ ok: false, error: TOO_MANY_FOG_OPERATIONS_MESSAGE }]);

    const quiet = expectNoEvent(page, 'error', 300);
    page.emit('fog:operation', { mapId, operation: reveal });
    await quiet;
    page.disconnect();
  });
});

describe('without an acknowledgement', () => {
  it.each([
    ['wall:remove', { segmentId: 'none' }],
    ['wall:split', { segmentId: 'none', segments: [wall()] }],
    ['light:update', { light: { id: 'none' } }],
    ['fog:operation', { operation: { op: 'lift' } }],
  ])('a refused %s is still an error event', async (event, data) => {
    const mapId = await mapWith([], []);
    const page = await server.connectAndAuth(gmCookie, campaignId);
    const refused = waitForEvent<{ message: string }>(page, 'error');
    page.emit(event, { mapId, ...data });
    expect((await refused).message).toBeTruthy();
    page.disconnect();
  });
});

it.each([
  ['wall:remove', { segmentId: 'none' }],
  ['wall:split', { segmentId: 'none', segments: [wall()] }],
  ['wall:update', { segment: wall() }],
  ['light:remove', { lightId: 'none' }],
  ['light:update', { light: light() }],
  ['lights:replace', { lights: [] }],
])('answers a %s past the edit ceiling', async (event, data) => {
  const mapId = await mapWith([], []);
  const page = await server.connectAndAuth(gmCookie, campaignId);

  const answers = await burst(page, MAP_EDITS_PER_SECOND + 1, event, { mapId, ...data });

  expect(answers.filter((a) => !a.ok && a.error === TOO_MANY_MAP_EDITS_MESSAGE)).toHaveLength(1);
  page.disconnect();
});

describe.each([
  ['initiative.reorder', { orderedTokenIds: [] }, { orderedTokenIds: 'none' }, 'Only the GM can reorder initiative'],
  ['atmosphere.audio.set', { assetId: null, volume: 0.4, loop: true }, { assetId: randomUUID() }, 'Only the GM can control ambient audio'],
] as const)('%s', (event, made, refused, gmOnly) => {
  it('is answered once it is made, and its refusal', async () => {
    const page = await server.connectAndAuth(gmCookie, campaignId);
    expect(await asked(page, event, made)).toEqual({ ok: true });
    expect(await asked(page, event, refused)).toMatchObject({ ok: false });
    page.disconnect();
    const player = await server.connectAndAuth(playerCookie, campaignId);
    expect(await asked(player, event, made)).toEqual({ ok: false, error: gmOnly });
    player.disconnect();
  });

  it('is answered past its ceiling', async () => {
    const page = await server.connectAndAuth(gmCookie, campaignId);
    const { limit } = SOCKET_CEILINGS[event].windows[0];
    const answers = await burst(page, limit + 1, event, refused);
    expect(answers.filter((a) => !a.ok && a.error === SOCKET_CEILINGS[event].refusal)).toHaveLength(1);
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
      expect(await asked(page, event, { mapId, ...edit })).toEqual({ ok: false, error: NOT_MADE.tooLong });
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
    expect(answers.filter(({ ok }) => !ok)).toEqual([{ ok: false, error: TOO_MANY_FOG_OPERATIONS_MESSAGE }]);
    page.disconnect();
  });

  it('a box of fog drawn on the map as it was before an edit of it is answered as not made', async () => {
    const mapId = await laidOut();
    const page = await server.connectAndAuth(gmCookie, campaignId);
    const before = await stored(mapId);
    const drawnOn = { width: 10, height: 20, imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0 };
    expect(await asked(page, 'fog:operation', { mapId, operation: { op: 'hide', cells: [0, 1] }, ...drawnOn }))
      .toEqual({ ok: false, error: FOG_OF_ANOTHER_MAP_MESSAGE });
    expect(await stored(mapId)).toEqual(before);
    page.disconnect();
  });
});
