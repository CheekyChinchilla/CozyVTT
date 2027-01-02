/**
 * Explored memory over the socket: what each player has seen of a map.
 *
 * Per user, per map, in the fog grid's shape. A reveal is stored, bounds
 * checked and echoed to that user; another player's memory is their own; the
 * GM can read a player's (for Player Preview) and can forget everyone's. The
 * server never consults this table when deciding which tokens to send, so a
 * forged reveal shows a player nothing they were not already given.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { prisma } from '../../config/database';
import {
  createWsTestServer,
  expectNoEvent,
  waitForEvent,
  WsTestServer,
} from '../../__tests__/helpers/websocket-test-server';
import { toJson } from '../../utils/prisma-json';

jest.setTimeout(20000);

const runId = randomUUID().slice(0, 8);
const email = (name: string) => `explore-${name}-${runId}@test.cozyvtt.local`;

let server: WsTestServer;
let gmId: string;
let p1Id: string;
let p2Id: string;
let specId: string;
let campaignId: string;
let mapId: string;
let gmCookie: string;
let p1Cookie: string;
let p2Cookie: string;
let specCookie: string;

type StateEvent = { mapId: string; cells: number[] };

beforeAll(async () => {
  const [gm, p1, p2, spec] = await Promise.all(
    ['dm', 'p1', 'p2', 'spec'].map((name) =>
      prisma.user.create({ data: { email: email(name), passwordHash: 'not-used-by-socket-auth', displayName: `Explore ${name}` } })
    )
  );
  gmId = gm.id; p1Id = p1.id; p2Id = p2.id; specId = spec.id;
  const campaign = await prisma.campaign.create({ data: { name: `Explore ${runId}`, ownerId: gmId, vibeSettings: {} } });
  campaignId = campaign.id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: p1Id, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: p2Id, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: specId, campaignId, role: 'SPECTATOR', characterIds: [] },
    ],
  });
  const map = await prisma.map.create({
    data: {
      campaignId, name: 'Explore Map', imageUrl: '/api/assets/maps/none', baseLayerUrl: '/api/assets/maps/none',
      width: 10, height: 10, gridSize: 50, tokens: [
        { id: 'mine', name: 'mine', imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: p1Id, rotation: 0, conditions: [], metadata: {}, sightRadius: 0 },
        { id: 'npc', name: 'npc', imageUrl: '', position: { x: 8, y: 8 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {} },
      ], annotations: [], lightingEnabled: true, globalIllumination: false, explorationEnabled: true,
    },
  });
  mapId = map.id;
  // The campaign is showing this map: a player is answered about the current map only.
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  server = await createWsTestServer();
  [gmCookie, p1Cookie, p2Cookie, specCookie] = await Promise.all([server.loginAs(gmId), server.loginAs(p1Id), server.loginAs(p2Id), server.loginAs(specId)]);
});

afterAll(async () => {
  await server?.close();
  await prisma.map.deleteMany({ where: { campaignId } });
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.user.deleteMany({ where: { id: { in: [gmId, p1Id, p2Id, specId] } } });
  await prisma.$disconnect();
});

beforeEach(async () => {
  await prisma.mapExploration.deleteMany({ where: { mapId } });
  await prisma.map.update({ where: { id: mapId }, data: { explorationEnabled: true } });
});

describe('exploration:reveal', () => {
  it('stores the cells, unions later reveals, and echoes the user\'s whole memory', async () => {
    const p1 = await server.connectAndAuth(p1Cookie, campaignId);

    const first = waitForEvent<StateEvent>(p1, 'exploration:state');
    p1.emit('exploration:reveal', { mapId, cells: [0, 1, 2] });
    expect((await first).cells).toEqual([0, 1, 2]);

    const second = waitForEvent<StateEvent>(p1, 'exploration:state');
    p1.emit('exploration:reveal', { mapId, cells: [5] });
    expect((await second).cells).toEqual([0, 1, 2, 5]);

    const row = await prisma.mapExploration.findUniqueOrThrow({ where: { mapId_userId: { mapId, userId: p1Id } } });
    expect((row.explored as { revealed: boolean[] }).revealed[5]).toBe(true);
    p1.disconnect();
  });

  it('keeps memory whose sizes are stored as text, and remembers the squares stored as open', async () => {
    const revealed = Array.from({ length: 100 }, (_, cell): unknown => cell === 6 || (cell === 7 ? 'false' : cell === 8 ? 1 : 0));
    await prisma.mapExploration.create({ data: { mapId, userId: p1Id, explored: toJson({ fogCols: '10', fogRows: '10', cellPx: '50', revealed }) } });
    const p1 = await server.connectAndAuth(p1Cookie, campaignId);
    const state = waitForEvent<StateEvent>(p1, 'exploration:state');
    p1.emit('exploration:reveal', { mapId, cells: [7] });
    expect((await state).cells).toEqual([6, 7, 8]);
    p1.disconnect();
  });

  it('ignores cells outside the map', async () => {
    const p1 = await server.connectAndAuth(p1Cookie, campaignId);
    const state = waitForEvent<StateEvent>(p1, 'exploration:state');
    p1.emit('exploration:reveal', { mapId, cells: [3, 999999] });
    expect((await state).cells).toEqual([3]);
    p1.disconnect();
  });

  const DRAWN = { width: 10, height: 10, imageCellSize: null, imageOffsetX: 0, imageOffsetY: 0 };

  // A page from before the report said which map it was drawn from, still
  // open through an upgrade, says none of it.
  it('is taken of the map as it is, whether it says so or says nothing of it', async () => {
    const p1 = await server.connectAndAuth(p1Cookie, campaignId);
    for (const [cell, drawn] of [[1, DRAWN], [2, {}], [3, { width: 10 }]] as const) {
      const state = waitForEvent<StateEvent>(p1, 'exploration:state');
      p1.emit('exploration:reveal', { mapId, cells: [cell], ...drawn });
      expect((await state).cells).toContain(cell);
    }
    p1.disconnect();
  });

  it.each<[string, Record<string, unknown>]>([
    ['text', { width: '10' }],
    ['a fraction of a square', { width: 10.5 }],
    ['no side at all', { height: 0 }],
    ['a side longer than any map', { height: 1e9 }],
    ['an object', { imageCellSize: { valueOf: 'x' } }],
    ['a cell size of nothing', { imageCellSize: 0 }],
    ['an offset below 0', { imageOffsetX: -1 }],
    ['an offset longer than any map has', { imageOffsetY: 3464.11 }],
    ['a list', { imageOffsetY: [0] }],
    ['null for a side', { width: null }],
  ])('stores nothing of one that says something no map is: %s', async (_what, odd) => {
    const p1 = await server.connectAndAuth(p1Cookie, campaignId);
    const refused = waitForEvent(p1, 'error');
    p1.emit('exploration:reveal', { mapId, cells: [1], ...DRAWN, ...odd });
    await refused;
    expect(await prisma.mapExploration.count({ where: { mapId } })).toBe(0);
    p1.disconnect();
  });

  // The longest offsets there are: hexes repeat every √3 cells on one side.
  it.each([
    ['hex-rows', { imageOffsetX: 1999.99, imageOffsetY: 3464.1 }],
    ['hex-columns', { imageOffsetX: 3464.1, imageOffsetY: 1999.99 }],
  ])('is taken of a %s map whose picture starts as far in as it can', async (gridType, offsets) => {
    const placed = { imageCellSize: 2000, ...offsets };
    const hexes = await prisma.map.create({ data: { campaignId, name: 'Hexes', imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, gridType, ...placed, tokens: [], annotations: [], explorationEnabled: true } });
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: hexes.id } });
    try {
      const p1 = await server.connectAndAuth(p1Cookie, campaignId);
      const state = waitForEvent<StateEvent>(p1, 'exploration:state');
      p1.emit('exploration:reveal', { mapId: hexes.id, cells: [7], ...DRAWN, ...placed });
      expect((await state).cells).toEqual([7]);
      p1.disconnect();
    } finally {
      await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
    }
  });

  // One stored before the size limits: longer than a map can be made now, and still small enough to remember.
  it('is taken of a map longer than one can be made', async () => {
    const long = await prisma.map.create({ data: { campaignId, name: 'Long', imageUrl: '', baseLayerUrl: '', width: 600, height: 4, gridSize: 50, tokens: [], annotations: [], explorationEnabled: true } });
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: long.id } });
    try {
      const p1 = await server.connectAndAuth(p1Cookie, campaignId);
      const state = waitForEvent<StateEvent>(p1, 'exploration:state');
      p1.emit('exploration:reveal', { mapId: long.id, cells: [599], ...DRAWN, width: 600, height: 4 });
      expect((await state).cells).toEqual([599]);
      p1.disconnect();
    } finally {
      await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
    }
  });

  // The page reports on its own, and a report can cross the GM turning
  // memory off; an error would land in the player's dice panel.
  it('is dropped quietly while explored memory is off for the map', async () => {
    await prisma.map.update({ where: { id: mapId }, data: { explorationEnabled: false } });
    const p1 = await server.connectAndAuth(p1Cookie, campaignId);
    const quiet = expectNoEvent(p1, 'error', 500);
    p1.emit('exploration:reveal', { mapId, cells: [0] });
    await quiet;
    expect(await prisma.mapExploration.count({ where: { mapId } })).toBe(0);
    p1.disconnect();
  });

  it('drops a flood silently', async () => {
    const p1 = await server.connectAndAuth(p1Cookie, campaignId);
    const states: StateEvent[] = [];
    p1.on('exploration:state', (d: StateEvent) => states.push(d));
    for (let i = 0; i < 15; i++) p1.emit('exploration:reveal', { mapId, cells: [i] });
    await new Promise((r) => setTimeout(r, 700));
    expect(states.length).toBeGreaterThan(0);
    expect(states.length).toBeLessThanOrEqual(10);
    p1.disconnect();
    // The ceiling is counted per user, not per socket, so let the window pass
    // before the next case opens a fresh socket for the same player.
    await new Promise((resolve) => setTimeout(resolve, 1100));
  });

  it('never makes the server send a token: exploring the cell an unseen token stands on shows nothing', async () => {
    const p1 = await server.connectAndAuth(p1Cookie, campaignId);
    // The npc at (8,8) is dark to p1 (no light, no darkvision). Its fog cell:
    // top-origin row (10 - 1 - 8) = 1, col 8 → index 1 * 10 + 8 = 18.
    const nothing = expectNoEvent(p1, 'token:appeared', 500);
    const state = waitForEvent<StateEvent>(p1, 'exploration:state');
    p1.emit('exploration:reveal', { mapId, cells: [18] });
    expect((await state).cells).toEqual([18]);
    await nothing;
    p1.disconnect();
  });
});

describe('exploration:reveal, seen by the GM and on a player\'s behalf', () => {
  it('reaches a GM socket previewing that player as the player\'s memory grows', async () => {
    const p1 = await server.connectAndAuth(p1Cookie, campaignId);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    // The preview asks for the player's memory by name when it starts.
    const opened = waitForEvent<StateEvent & { userId: string | null }>(gm, 'exploration:state');
    gm.emit('exploration:request', { mapId, userId: p1Id });
    await opened;
    const seenByGm = waitForEvent<StateEvent & { userId: string | null }>(gm, 'exploration:state');
    const echoed = waitForEvent<StateEvent>(p1, 'exploration:state');
    p1.emit('exploration:reveal', { mapId, cells: [2, 3] });
    await echoed;
    const got = await seenByGm;
    expect(got.userId).toBe(p1Id);
    expect(got.cells).toEqual([2, 3]);
    p1.disconnect();
    gm.disconnect();
  });

  // Closing the preview asks as nobody, which is how a GM socket stops
  // following the player it previewed.
  it('stops following a player once the GM asks as nobody', async () => {
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const p1 = await server.connectAndAuth(p1Cookie, campaignId);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const opened = waitForEvent(gm, 'exploration:state');
    gm.emit('exploration:request', { mapId, userId: p1Id });
    await opened;
    gm.emit('exploration:request', { mapId: '' });
    await new Promise((resolve) => setTimeout(resolve, 200));

    const quiet = expectNoEvent(gm, 'exploration:state', 600);
    const echoed = waitForEvent(p1, 'exploration:state');
    p1.emit('exploration:reveal', { mapId, cells: [5] });
    await echoed;
    await quiet;
    p1.disconnect();
    gm.disconnect();
  });

  // Switching the preview between players quickly can run past the request
  // limit. The dropped request still names who the GM is now previewing, or
  // the socket went on following the previous player and never heard the
  // new one's memory grow.
  it('follows the player a GM previews even when the request for them is over the limit', async () => {
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const p2 = await server.connectAndAuth(p2Cookie, campaignId);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const states: Array<StateEvent & { userId: string | null }> = [];
    gm.on('exploration:state', (d: StateEvent & { userId: string | null }) => states.push(d));
    for (let i = 0; i < 5; i++) gm.emit('exploration:request', { mapId, userId: p1Id });
    gm.emit('exploration:request', { mapId, userId: p2Id });
    await new Promise((resolve) => setTimeout(resolve, 300));

    const echoed = waitForEvent<StateEvent>(p2, 'exploration:state');
    p2.emit('exploration:reveal', { mapId, cells: [4] });
    await echoed;
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(states.some((d) => d.userId === p2Id && d.cells.includes(4))).toBe(true);
    p2.disconnect();
    gm.disconnect();
  });

  // Each reveal carries the player's whole memory, a few times a second while
  // they move. A GM who is not previewing that player throws it away, so it
  // is not sent: before, every GM received every player's memory.
  it("reaches no GM socket that is not previewing that player", async () => {
    const p1 = await server.connectAndAuth(p1Cookie, campaignId);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const quiet = expectNoEvent(gm, 'exploration:state', 800);
    const echoed = waitForEvent<StateEvent>(p1, 'exploration:state');
    p1.emit('exploration:reveal', { mapId, cells: [4] });
    await echoed;
    await quiet;
    p1.disconnect();
    gm.disconnect();
  });

  it('lets the GM record cells for a named player, who receives them', async () => {
    const p1 = await server.connectAndAuth(p1Cookie, campaignId);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const theirs = waitForEvent<StateEvent & { userId: string | null }>(p1, 'exploration:state');
    gm.emit('exploration:reveal', { mapId, cells: [4], userId: p1Id });
    const got = await theirs;
    expect(got.userId).toBe(p1Id);
    expect(got.cells).toEqual([4]);
    expect(await prisma.mapExploration.count({ where: { mapId, userId: p1Id } })).toBe(1);
    expect(await prisma.mapExploration.count({ where: { mapId, userId: gmId } })).toBe(0);
    p1.disconnect();
    gm.disconnect();
  });

  // The page reports as the GM only for the player Player Preview shows. A
  // report of the GM's own, which a script could direct at every map of the
  // campaign, would write and send a whole map's memory each time.
  it("takes no report of the GM's own memory, named or not, and sends nothing for it", async () => {
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const quiet = expectNoEvent(gm, 'exploration:state', 1500);
    gm.emit('exploration:reveal', { mapId, cells: [1, 2] });
    gm.emit('exploration:reveal', { mapId, cells: [3], userId: gmId });
    await quiet;
    expect(await prisma.mapExploration.count({ where: { mapId, userId: gmId } })).toBe(0);
    gm.disconnect();
  });

  it('refuses a player naming another user, and stores nothing', async () => {
    const p2 = await server.connectAndAuth(p2Cookie, campaignId);
    const denial = waitForEvent<{ message: string }>(p2, 'error');
    p2.emit('exploration:reveal', { mapId, cells: [1], userId: p1Id });
    expect((await denial).message).toMatch(/own/);
    expect(await prisma.mapExploration.count({ where: { mapId } })).toBe(0);
    p2.disconnect();
  });

  it('refuses the GM naming someone who is not a member', async () => {
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const denial = waitForEvent<{ message: string }>(gm, 'error');
    gm.emit('exploration:reveal', { mapId, cells: [1], userId: randomUUID() });
    expect((await denial).message).toMatch(/member/);
    expect(await prisma.mapExploration.count({ where: { mapId } })).toBe(0);
    gm.disconnect();
  });

  // A spectator is a non-GM like any other for memory: they may write only
  // their own, and are sent nobody else's.
  it("refuses a spectator naming another user, and shows them nobody's memory", async () => {
    const p1 = await server.connectAndAuth(p1Cookie, campaignId);
    const spectator = await server.connectAndAuth(specCookie, campaignId);
    const denial = waitForEvent<{ message: string }>(spectator, 'error');
    spectator.emit('exploration:reveal', { mapId, cells: [1], userId: p1Id });
    expect((await denial).message).toMatch(/own/);
    expect(await prisma.mapExploration.count({ where: { mapId, userId: p1Id } })).toBe(0);

    const nothing = expectNoEvent(spectator, 'exploration:state', 400);
    const echoed = waitForEvent<StateEvent>(p1, 'exploration:state');
    p1.emit('exploration:reveal', { mapId, cells: [6] });
    await echoed;
    await nothing;
    p1.disconnect();
    spectator.disconnect();
  });

  it('never shows one player another\'s memory', async () => {
    const p1 = await server.connectAndAuth(p1Cookie, campaignId);
    const p2 = await server.connectAndAuth(p2Cookie, campaignId);
    const nothing = expectNoEvent(p2, 'exploration:state', 400);
    const echoed = waitForEvent<StateEvent>(p1, 'exploration:state');
    p1.emit('exploration:reveal', { mapId, cells: [6] });
    await echoed;
    await nothing;
    p1.disconnect();
    p2.disconnect();
  });
});

describe('exploration:request', () => {
  it('gives each player their own memory, and nothing of another\'s', async () => {
    const p1 = await server.connectAndAuth(p1Cookie, campaignId);
    const p2 = await server.connectAndAuth(p2Cookie, campaignId);
    const stored = waitForEvent<StateEvent>(p1, 'exploration:state');
    p1.emit('exploration:reveal', { mapId, cells: [7] });
    await stored;

    const own = waitForEvent<StateEvent>(p2, 'exploration:state');
    p2.emit('exploration:request', { mapId, userId: p1Id }); // naming another user is ignored for a player
    expect((await own).cells).toEqual([]);
    p1.disconnect();
    p2.disconnect();
  });

  it('lets the GM read a named player\'s memory', async () => {
    const p1 = await server.connectAndAuth(p1Cookie, campaignId);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const stored = waitForEvent<StateEvent>(p1, 'exploration:state');
    p1.emit('exploration:reveal', { mapId, cells: [7, 8] });
    await stored;

    const theirs = waitForEvent<StateEvent & { userId: string }>(gm, 'exploration:state');
    gm.emit('exploration:request', { mapId, userId: p1Id });
    const got = await theirs;
    expect(got.userId).toBe(p1Id);
    expect(got.cells).toEqual([7, 8]);
    p1.disconnect();
    gm.disconnect();
  });

  it('answers nothing while explored memory is off', async () => {
    await prisma.map.update({ where: { id: mapId }, data: { explorationEnabled: false } });
    const p1 = await server.connectAndAuth(p1Cookie, campaignId);
    const nothing = expectNoEvent(p1, 'exploration:state', 400);
    p1.emit('exploration:request', { mapId });
    await nothing;
    p1.disconnect();
  });
});

describe('exploration:reset', () => {
  it('lets the GM forget every player\'s memory, and tells the room', async () => {
    const p1 = await server.connectAndAuth(p1Cookie, campaignId);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const stored = waitForEvent<StateEvent>(p1, 'exploration:state');
    p1.emit('exploration:reveal', { mapId, cells: [1] });
    await stored;

    const cleared = waitForEvent<StateEvent>(p1, 'exploration:state');
    gm.emit('exploration:reset', { mapId });
    expect((await cleared).cells).toEqual([]);
    expect(await prisma.mapExploration.count({ where: { mapId } })).toBe(0);
    p1.disconnect();
    gm.disconnect();
  });

  it('refuses a player', async () => {
    const p1 = await server.connectAndAuth(p1Cookie, campaignId);
    const denial = waitForEvent<{ message: string }>(p1, 'error');
    p1.emit('exploration:reset', { mapId });
    expect((await denial).message).toMatch(/GM/);
    p1.disconnect();
  });
});
