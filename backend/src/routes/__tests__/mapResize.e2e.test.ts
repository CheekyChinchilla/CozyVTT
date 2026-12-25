/**
 * Walls, doors and lights stay on the picture when a map is resized.
 *
 * The picture is drawn across the map's width and height in squares at its
 * grid size, and walls and lights are stored in map pixels. Changing the
 * grid size, the width or the height stretched the picture and left every
 * wall, door and light where it was, so none lined up with the art any more.
 * They now scale with the picture, each axis by its own change. Light radii
 * are in squares and tokens in squares, so neither moves.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import { randomUUID } from 'crypto';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { toJson } from '../../utils/prisma-json';
import { withMapsLocked, writersWaitingFor } from '../../utils/mapTokens';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';

jest.setTimeout(20000);

const app = createTestApp();
let gmId: string;
let campaignId: string;
let agent: ReturnType<typeof request.agent>;
let server: WsTestServer;

const WALL = { id: 'w1', x1: 100, y1: 200, x2: 300, y2: 200, type: 'door-closed' };
const LAMP = { id: 'l1', x: 150, y: 250, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true };

beforeAll(async () => {
  const stamp = randomUUID().slice(0, 8);
  const gm = await createTestUser({ email: `resize-dm-${stamp}@test.cozyvtt.local`, displayName: 'GM' });
  gmId = gm.id;
  campaignId = (await createTestCampaign(gmId, { name: `Resize ${stamp}` })).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
  agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: gm.email, password: TEST_PASSWORD })).status).toBe(200);
  server = await createWsTestServer();
});

afterAll(async () => {
  await server?.close();
  await prisma.map.deleteMany({ where: { campaignId } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
});

async function newMap(): Promise<string> {
  const map = await prisma.map.create({
    data: {
      campaignId, name: 'Hall', imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x',
      width: 20, height: 10, gridSize: 50, tokens: [], annotations: [],
      wallSegments: toJson([WALL]), lights: toJson([LAMP]),
    },
  });
  return map.id;
}

const edit = (mapId: string, body: Record<string, unknown>) =>
  agent.put(`/api/campaigns/${campaignId}/maps/${mapId}`).send(body);
const stored = async (mapId: string) => {
  const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId } });
  return { walls: map.wallSegments as unknown as typeof WALL[], lights: map.lights as unknown as typeof LAMP[] };
};
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Until `count` edits wait in line for the map's lock. Each has read the map
 * before the lock by then; a slow machine only waits longer.
 */
async function editsWaiting(mapId: string, count: number): Promise<void> {
  for (let tries = 0; tries < 100; tries++) {
    if (writersWaitingFor(mapId) >= count) return;
    await pause(50);
  }
  throw new Error(`fewer than ${count} edits reached the map lock`);
}

/**
 * Send `bodies` one after another while the map's lock is held, each once
 * the one before it waits for the lock, then release it: every edit reads
 * the map as it was before any of them, and they write in the order sent.
 */
async function editsQueuedBehindLock(mapId: string, bodies: Array<Record<string, unknown>>) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let locked!: () => void;
  const holding = new Promise<void>((resolve) => { locked = resolve; });
  const holder = withMapsLocked([mapId], async () => { locked(); await gate; });
  await holding;
  const answers: Array<Promise<{ status: number }>> = [];
  for (const body of bodies) {
    answers.push(edit(mapId, body).then((res) => res));
    await editsWaiting(mapId, answers.length);
  }
  release();
  await holder;
  return Promise.all(answers);
}

describe('resizing a map', () => {
  it('scales walls and lights with the grid size', async () => {
    const mapId = await newMap();
    expect((await edit(mapId, { gridSize: 100 })).status).toBe(200);
    const { walls, lights } = await stored(mapId);
    expect(walls).toEqual([{ ...WALL, x1: 200, y1: 400, x2: 600, y2: 400 }]);
    expect(lights).toEqual([{ ...LAMP, x: 300, y: 500 }]);
  });

  it('scales each axis by its own change when only the width changes', async () => {
    const mapId = await newMap();
    expect((await edit(mapId, { width: 40 })).status).toBe(200);
    const { walls, lights } = await stored(mapId);
    expect(walls).toEqual([{ ...WALL, x1: 200, x2: 600 }]);
    expect(lights).toEqual([{ ...LAMP, x: 300 }]);
  });

  // A wall or a light 500 squares past the edges of a small map used to be
  // taken as far past the resized one as the picture grew.
  it('keeps a wall and a light within 500 squares of the edges of a map made larger', async () => {
    const far = { ...WALL, id: 'far', x1: 11000, y1: -10000, x2: 30, y2: 10 };
    const map = await prisma.map.create({
      data: {
        campaignId, name: 'Closet', imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x',
        width: 1, height: 1, gridSize: 20, tokens: [], annotations: [],
        wallSegments: toJson([far, { ...WALL, id: 'text', x1: '1e308', y1: 5, x2: '-1e308', y2: 'a' }]), lights: toJson([{ ...LAMP, x: -10000, y: 11000 }]),
      },
    });
    expect((await edit(map.id, { width: 20, height: 10 })).status).toBe(200);
    const { walls, lights } = await stored(map.id);
    expect(walls).toEqual([
      { ...far, x1: 10400, y1: -4371, x2: 600, y2: 100 },
      // Nowhere, with an end that gives no number, and still two numbers.
      { ...WALL, id: 'text', x1: Number.MAX_SAFE_INTEGER, y1: 50, x2: -Number.MAX_SAFE_INTEGER, y2: 'a' },
    ]);
    expect(lights).toEqual([{ ...LAMP, x: -10000, y: 10200 }]);
  });

  it('leaves a wall and a light past that where they are when the map keeps its size', async () => {
    const map = await prisma.map.create({
      data: {
        campaignId, name: 'Closet', imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x',
        width: 1, height: 1, gridSize: 20, tokens: [], annotations: [],
        wallSegments: toJson([{ ...WALL, x1: 90000 }]), lights: toJson([{ ...LAMP, y: -90000 }]),
      },
    });
    expect((await edit(map.id, { name: 'Cupboard', width: 1, gridSize: 20 })).status).toBe(200);
    expect(await stored(map.id)).toEqual({ walls: [{ ...WALL, x1: 90000 }], lights: [{ ...LAMP, y: -90000 }] });
  });

  // Brought in side by side, that end would be at 30000, 5000, and the wall
  // would cross the map along another line than the one it is drawn on.
  it('shortens a wall that reaches too far out along its own line', async () => {
    const wall = { ...WALL, x1: 100, y1: 100, x2: 20000, y2: 5000 };
    const map = await prisma.map.create({
      data: {
        campaignId, name: 'Closet', imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x',
        width: 10, height: 10, gridSize: 50, tokens: [], annotations: [], wallSegments: toJson([wall]),
      },
    });
    expect((await edit(map.id, { width: 100 })).status).toBe(200);
    const { walls } = await stored(map.id);
    expect(walls).toEqual([{ ...wall, x1: 1000, x2: 30000, y2: 814 }]);
    // Where the wall leaves the map, at its right edge: 1000, 100 to 200000, 5000 by scale alone.
    const [{ x1, y1, x2, y2 }] = walls;
    expect(y1 + ((5000 - x1) * (y2 - y1)) / (x2 - x1)).toBeCloseTo(100 + (4000 * 4900) / 199000, 0);
  });

  // Maps from before the limit of 500 squares can be wider than any made now:
  // this one is 300,000 pixels across.
  describe('stored larger than a map may be now', () => {
    const wall = { ...WALL, x1: 260000, y1: 1000, x2: 299000, y2: 72000 };
    const lamp = { ...LAMP, x: 280000, y: 36000 };
    const oversized = async () => (await prisma.map.create({
      data: {
        campaignId, name: 'Old road', imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x',
        width: 2500, height: 600, gridSize: 120, tokens: [], annotations: [], wallSegments: toJson([wall]), lights: toJson([lamp]),
      },
    })).id;

    it('moves its walls and lights down alone when its height alone changes', async () => {
      const mapId = await oversized();
      expect((await edit(mapId, { height: 500 })).status).toBe(200);
      expect(await stored(mapId)).toEqual({ walls: [{ ...wall, y1: 833, y2: 60000 }], lights: [{ ...lamp, y: 30000 }] });
    });

    it('scales them as far as its new edge with the grid size', async () => {
      const mapId = await oversized();
      expect((await edit(mapId, { gridSize: 150 })).status).toBe(200);
      expect(await stored(mapId)).toEqual({
        walls: [{ ...wall, x1: 325000, y1: 1250, x2: 373750, y2: 90000 }], lights: [{ ...lamp, x: 350000, y: 45000 }],
      });
    });
  });

  it('leaves a side that keeps its size as it is, however far out a wall or a light stands', async () => {
    const wall = { ...WALL, x1: 90000.5, y1: 10, x2: 5, y2: 10 };
    const map = await prisma.map.create({
      data: {
        campaignId, name: 'Closet', imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x',
        width: 1, height: 1, gridSize: 20, tokens: [], annotations: [],
        wallSegments: toJson([wall]), lights: toJson([{ ...LAMP, x: -90000, y: 10 }]),
      },
    });
    expect((await edit(map.id, { height: 2 })).status).toBe(200);
    expect(await stored(map.id)).toEqual({ walls: [{ ...wall, y1: 20, y2: 20 }], lights: [{ ...LAMP, x: -90000, y: 20 }] });
  });

  it('leaves walls and lights alone for any other change', async () => {
    const mapId = await newMap();
    expect((await edit(mapId, { name: 'Great Hall', feetPerSquare: 10 })).status).toBe(200);
    expect(await stored(mapId)).toEqual({ walls: [WALL], lights: [LAMP] });
  });
});

// Each edit took its scale from the map it read before taking the lock, so
// two that overlapped both scaled from the old grid.
describe('two edits at once', () => {
  it('scale walls and lights once when both set the same new grid size', async () => {
    const mapId = await newMap();
    const answers = await editsQueuedBehindLock(mapId, [{ gridSize: 100 }, { gridSize: 100 }]);
    expect(answers.map((res) => res.status)).toEqual([200, 200]);
    const { walls, lights } = await stored(mapId);
    expect(walls).toEqual([{ ...WALL, x1: 200, y1: 400, x2: 600, y2: 400 }]);
    expect(lights).toEqual([{ ...LAMP, x: 300, y: 500 }]);
  });

  // Edit Map sends every field, so a form opened before another edit sends
  // the old grid size back as if unchanged.
  it('put walls and lights back where they began when the second sends the old grid size', async () => {
    const mapId = await newMap();
    const answers = await editsQueuedBehindLock(mapId, [{ gridSize: 100 }, { name: 'Hall', gridSize: 50 }]);
    expect(answers.map((res) => res.status)).toEqual([200, 200]);
    expect((await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).gridSize).toBe(50);
    expect(await stored(mapId)).toEqual({ walls: [WALL], lights: [LAMP] });
  });
});

describe('a page open on the map', () => {
  // The page held its walls and lights from when it loaded them; a resize
  // left it drawing them where they were, and its next bulk wall edit would
  // have put them back there.
  it('is sent the moved walls and lights', async () => {
    const mapId = await newMap();
    const page = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
    try {
      const walls = waitForEvent<{ mapId: string; segments: typeof WALL[] }>(page, 'walls:replaced');
      const lights = waitForEvent<{ mapId: string; lights: typeof LAMP[] }>(page, 'lights:replaced');
      expect((await edit(mapId, { gridSize: 100 })).status).toBe(200);
      expect((await walls).segments).toEqual([{ ...WALL, x1: 200, y1: 400, x2: 600, y2: 400 }]);
      expect((await lights).lights).toEqual([{ ...LAMP, x: 300, y: 500 }]);
    } finally {
      page.disconnect();
    }
  });
});
