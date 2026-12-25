/**
 * Who is sent a token's drag frames.
 *
 * `token.move.end` decides per player whether the final position is sent,
 * but the frames before it (`token.move`, up to sixty a second) went to the
 * whole room for any visible material token, so on a lit map a player
 * received the exact path of a monster in the dark or behind a wall. The
 * frames now go to the GM's sockets and to the players whose tokens can see
 * the token where each frame puts it, tested against sight decided once per
 * drag; the end event still decides who is sent where it stopped.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import type { Socket as ClientSocket } from 'socket.io-client';
import { prisma } from '../../config/database';
import * as spiritLayer from '../../utils/spirit-layer';
import { DRAG_DECISION_MS } from '../handlers/tokens';
import { applyRoleToLiveSockets } from '../utils';
import {
  createWsTestServer,
  expectNoEvent,
  waitForEvent,
  WsTestServer,
} from '../../__tests__/helpers/websocket-test-server';

jest.setTimeout(20000);

const runId = randomUUID().slice(0, 8);
const email = (name: string) => `dragframes-${name}-${runId}@test.cozyvtt.local`;

let server: WsTestServer;
let gmId: string;
let playerId: string;
let campaignId: string;
let mapId: string;
let gmCookie: string;
let playerCookie: string;

const OWN = 'token-own';
const FAR = 'token-far';

function token(id: string, x: number, controlledBy: string | null, visible = true) {
  return {
    id, name: id, imageUrl: '/api/assets/tokens/none',
    position: { x, y: 5 }, size: { width: 1, height: 1 },
    layer: 'token', visible, controlledBy, rotation: 0, conditions: [], metadata: {},
  };
}

/** The player's token at x=5; a visible token twelve squares away in the dark. */
async function resetMap(lightingEnabled: boolean, globalIllumination: boolean) {
  await prisma.map.update({
    where: { id: mapId },
    data: { lightingEnabled, globalIllumination, lights: [], tokens: [token(OWN, 5, playerId), token(FAR, 17, null)] },
  });
}

/** A drag as the client sends it: a start event, then frames. */
function drag(gm: ClientSocket, tokenId: string, xs: number[]) {
  gm.emit('token.move.start', { tokenId, mapId });
  for (const x of xs) gm.emit('token.move', { tokenId, mapId, x, y: 5 });
}

beforeAll(async () => {
  const [gm, player] = await Promise.all(
    ['dm', 'player'].map((name) =>
      prisma.user.create({ data: { email: email(name), passwordHash: 'not-used-by-socket-auth', displayName: `Frames ${name}` } })
    )
  );
  gmId = gm.id;
  playerId = player.id;
  const campaign = await prisma.campaign.create({ data: { name: `Drag Frames ${runId}`, ownerId: gmId, vibeSettings: {} } });
  campaignId = campaign.id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  const map = await prisma.map.create({
    data: {
      campaignId, name: 'Frames Map', imageUrl: '/api/assets/maps/none', baseLayerUrl: '/api/assets/maps/none',
      width: 20, height: 20, tokens: [], fogEnabled: false, annotations: [], lightingEnabled: true,
    },
  });
  mapId = map.id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  server = await createWsTestServer();
  [gmCookie, playerCookie] = await Promise.all([server.loginAs(gmId), server.loginAs(playerId)]);
});

afterAll(async () => {
  await server?.close();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId } });
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.user.deleteMany({ where: { id: { in: [gmId, playerId] } } });
  await prisma.$disconnect();
});

describe('drag frames on a lit map', () => {
  it('do not reach a player whose tokens cannot see the token', async () => {
    await resetMap(true, false);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const gmToo = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(playerCookie, campaignId);

    const noStart = expectNoEvent(player, 'token.move.start', 600);
    const noFrames = expectNoEvent(player, 'token.moved', 600);
    const gmFrame = waitForEvent<{ tokenId: string; x: number }>(gmToo, 'token.moved');
    drag(gm, FAR, [16, 15, 14]);
    await Promise.all([noStart, noFrames]);
    expect((await gmFrame).tokenId).toBe(FAR);

    gm.disconnect();
    gmToo.disconnect();
    player.disconnect();
  });

  it('reach a player whose tokens can see it', async () => {
    await resetMap(true, true);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(playerCookie, campaignId);

    const frame = waitForEvent<{ tokenId: string; x: number }>(player, 'token.moved');
    drag(gm, FAR, [16]);
    expect(await frame).toMatchObject({ tokenId: FAR, x: 16 });

    gm.disconnect();
    player.disconnect();
  });

  it('are decided again for the next drag once the last one ends', async () => {
    await resetMap(true, false);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(playerCookie, campaignId);

    const dark = expectNoEvent(player, 'token.moved', 500);
    drag(gm, FAR, [16]);
    await dark;
    gm.emit('token.move.end', { tokenId: FAR, mapId, x: 16, y: 5 });
    await waitForEvent(gm, 'token.moved');

    // Lit now: the next drag is decided afresh.
    await prisma.map.update({ where: { id: mapId }, data: { globalIllumination: true } });
    const frame = waitForEvent<{ tokenId: string; x: number }>(player, 'token.moved');
    drag(gm, FAR, [15]);
    expect(await frame).toMatchObject({ tokenId: FAR, x: 15 });

    gm.disconnect();
    player.disconnect();
  });
});

/**
 * Where a drag goes, judged frame by frame. Who could see the token where it
 * was picked up is not who can see where it is carried: a monster dragged
 * from the torchlight round a corner is out of sight halfway, and the frames
 * after that would say where it waits. Each frame's position is now tested
 * against each player's sight; a player who loses sight of it is told it has
 * gone and sent no more frames, and one who gains sight of it is sent it.
 *
 * The map: lit, everything in sight bright, 50 px squares, a wall from top
 * to bottom at x = 500 px. The player's token stands at square 5; squares 10
 * and beyond are on the far side of the wall.
 */
describe('drag frames carried across the edge of sight', () => {
  const WALL = [{ id: 'wall-split', x1: 500, y1: 0, x2: 500, y2: 1000, type: 'wall' }];

  async function litMapWith(farX: number) {
    await prisma.map.update({
      where: { id: mapId },
      data: {
        lightingEnabled: true, globalIllumination: true, lights: [], wallSegments: WALL,
        tokens: [token(OWN, 5, playerId), { ...token(FAR, farX, null), notes: 'Waits by the altar' }],
      },
    });
  }

  afterAll(async () => {
    await prisma.map.update({ where: { id: mapId }, data: { wallSegments: [] } });
  });

  it('stop reaching a player once the token is carried out of their sight, who is told it has gone', async () => {
    await litMapWith(8);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(playerCookie, campaignId);

    const seen = waitForEvent<{ tokenId: string; x: number }>(player, 'token.moved');
    drag(gm, FAR, [9]);
    expect(await seen).toMatchObject({ tokenId: FAR, x: 9 });

    const beyond: number[] = [];
    const gone: unknown[] = [];
    player.on('token.moved', (e: { x: number }) => beyond.push(e.x));
    player.on('token:disappeared', (e: unknown) => gone.push(e));
    gm.emit('token.move', { tokenId: FAR, mapId, x: 12, y: 5 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    gm.emit('token.move', { tokenId: FAR, mapId, x: 13, y: 5 });
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(beyond).toEqual([]);
    expect(gone).toEqual([{ tokenId: FAR, mapId }]);

    gm.disconnect();
    player.disconnect();
  });

  it('bring the token back to a player when it is carried back into their sight, as a cancelled drag does', async () => {
    await litMapWith(8);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(playerCookie, campaignId);

    const gone = waitForEvent(player, 'token:disappeared');
    drag(gm, FAR, [12]);
    await gone;

    await new Promise((resolve) => setTimeout(resolve, 100));
    const back = waitForEvent<{ token: { id: string; position: { x: number; y: number }; notes?: string }; mapId: string }>(player, 'token:appeared');
    const frame = waitForEvent<{ tokenId: string; x: number; dragging?: boolean }>(player, 'token.moved');
    gm.emit('token.move', { tokenId: FAR, mapId, x: 8, y: 5 });
    const appeared = await back;
    expect(appeared.token).toMatchObject({ id: FAR, position: { x: 8, y: 5 } });
    expect(appeared.token.notes).toBeUndefined();
    expect(await frame).toMatchObject({ tokenId: FAR, x: 8, dragging: true });

    gm.disconnect();
    player.disconnect();
  });

  it('reach a player once the token is carried into their sight from beyond it', async () => {
    await litMapWith(12);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(playerCookie, campaignId);

    const unseen = expectNoEvent(player, 'token.moved', 400);
    drag(gm, FAR, [13]);
    await unseen;

    await new Promise((resolve) => setTimeout(resolve, 100));
    const appeared = waitForEvent<{ token: { id: string; position: { x: number; y: number } } }>(player, 'token:appeared');
    const frame = waitForEvent<{ tokenId: string; x: number }>(player, 'token.moved');
    gm.emit('token.move', { tokenId: FAR, mapId, x: 9, y: 5 });
    expect((await appeared).token).toMatchObject({ id: FAR, position: { x: 9, y: 5 } });
    expect(await frame).toMatchObject({ tokenId: FAR, x: 9 });

    gm.disconnect();
    player.disconnect();
  });
});

/**
 * What a lit-map drag costs. Working out one player's line of sight takes
 * tens of milliseconds on a map with many walls, once per player token and
 * once per light, and every frame is tested against the sight worked out
 * last. So a drag works it out again no more often than an unlit map
 * decides who its frames go to: once every DRAG_DECISION_MS.
 */
describe('line of sight during a drag on a lit map', () => {
  it('is worked out once for each player, and again only after DRAG_DECISION_MS', async () => {
    await resetMap(true, true);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(playerCookie, campaignId);

    // The server's clock, moved by hand: each frame below arrives as far
    // into the drag as it says, whatever the test machine's speed.
    const start = Date.now();
    let elapsed = 0;
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => start + elapsed);
    const sight = jest.spyOn(spiritLayer, 'playerSightOnLitMap');
    try {
      const first = waitForEvent<{ x: number }>(player, 'token.moved');
      drag(gm, FAR, [16]);
      expect((await first).x).toBe(16);

      const frameAt = async (ms: number, x: number) => {
        elapsed = ms;
        const frame = waitForEvent<{ x: number }>(player, 'token.moved');
        gm.emit('token.move', { tokenId: FAR, mapId, x, y: 5 });
        expect((await frame).x).toBe(x);
      };
      await frameAt(DRAG_DECISION_MS * 0.3, 15);
      await frameAt(DRAG_DECISION_MS * 0.6, 14);
      await frameAt(DRAG_DECISION_MS * 0.9, 13);
      expect(sight).toHaveBeenCalledTimes(1);

      await frameAt(DRAG_DECISION_MS, 12);
      expect(sight).toHaveBeenCalledTimes(2);
    } finally {
      sight.mockRestore();
      clock.mockRestore();
    }

    gm.disconnect();
    player.disconnect();
  });
});

// A frame says where a token is being carried; the drop, where it stands. A
// page moves sight and explored memory only for the second, so a GM carrying
// a player's token about reveals nothing to that player on the way.
describe('a drag frame and the drop', () => {
  it('are told apart: every frame is marked as dragging, the drop is not', async () => {
    await resetMap(false, false);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(playerCookie, campaignId);

    const frame = waitForEvent<{ tokenId: string; x: number; dragging?: boolean }>(player, 'token.moved');
    drag(gm, OWN, [7]);
    expect(await frame).toMatchObject({ tokenId: OWN, x: 7, dragging: true });

    const drop = new Promise<{ tokenId: string; x: number; dragging?: boolean }>((resolve) => {
      player.on('token.moved', (e: { tokenId: string; x: number; dragging?: boolean }) => { if (e.x === 8) resolve(e); });
    });
    gm.emit('token.move.end', { tokenId: OWN, mapId, x: 8, y: 5 });
    const dropped = await drop;
    expect(dropped).toMatchObject({ tokenId: OWN, x: 8 });
    expect(dropped.dragging).toBeUndefined();

    gm.disconnect();
    player.disconnect();
  });
});

describe('drag frames on an unlit map', () => {
  it('still reach every player, as the map fetch sends every visible token', async () => {
    await resetMap(false, false);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(playerCookie, campaignId);

    const frame = waitForEvent<{ tokenId: string; x: number }>(player, 'token.moved');
    drag(gm, FAR, [16]);
    expect(await frame).toMatchObject({ tokenId: FAR, x: 16 });

    gm.disconnect();
    player.disconnect();
  });

  // Frames arrive up to sixty times a second. Who they go to used to be
  // decided afresh on every one of them, which on an unlit map meant three
  // more database reads per frame; it is now decided once per drag, as a lit
  // map already did.
  it('decide who they go to once per drag, not once per frame', async () => {
    await resetMap(false, false);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(playerCookie, campaignId);
    const memberships = jest.spyOn(prisma.campaignMembership, 'findMany');
    memberships.mockClear();

    // Frames the server cannot keep up with are coalesced, so only the last
    // one is certain to arrive; it is what the drag is waited on.
    const last = new Promise<void>((resolve) => {
      player.on('token.moved', (e: { x: number }) => { if (e.x === 19) resolve(); });
    });
    drag(gm, FAR, [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    await last;

    expect(memberships.mock.calls.length).toBeLessThanOrEqual(1);
    memberships.mockRestore();
    gm.disconnect();
    player.disconnect();
  });

  // Who the frames go to is decided once per drag, from the token as it was.
  // The GM can hide it, or move it to the other plane, while the drag goes
  // on; from then on it must reach only those who may still see it.
  it('stop reaching a player once the token is hidden mid-drag', async () => {
    await resetMap(false, false);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(playerCookie, campaignId);

    const first = waitForEvent<{ x: number }>(player, 'token.moved');
    drag(gm, FAR, [16]);
    expect((await first).x).toBe(16);

    await prisma.map.update({ where: { id: mapId }, data: { tokens: [token(OWN, 5, playerId), token(FAR, 16, null, false)] } });
    const quiet = expectNoEvent(player, 'token.moved', 800);
    gm.emit('token.move', { tokenId: FAR, mapId, x: 15, y: 5 });
    await quiet;

    gm.disconnect();
    player.disconnect();
  });

  it('stop reaching a material-plane player once the token moves to the spirit layer mid-drag', async () => {
    await resetMap(false, false);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(playerCookie, campaignId);

    const first = waitForEvent<{ x: number }>(player, 'token.moved');
    drag(gm, FAR, [16]);
    expect((await first).x).toBe(16);

    await prisma.map.update({ where: { id: mapId }, data: { tokens: [token(OWN, 5, playerId), { ...token(FAR, 16, null), layer: 'spirit' }] } });
    const quiet = expectNoEvent(player, 'token.moved', 800);
    gm.emit('token.move', { tokenId: FAR, mapId, x: 15, y: 5 });
    await quiet;

    gm.disconnect();
    player.disconnect();
  });

  // Who may see the token also turns on each player's plane, which the GM
  // can change mid-drag without touching the token. The decision is made
  // again at least once a second, so such a change is followed within one.
  it('stop reaching a player who crosses to the other plane mid-drag, within a second', async () => {
    await resetMap(false, false);
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    const player = await server.connectAndAuth(playerCookie, campaignId);

    const first = waitForEvent<{ x: number }>(player, 'token.moved');
    drag(gm, FAR, [16]);
    expect((await first).x).toBe(16);

    // Every player is now on the spirit plane; the dragged token is not.
    await prisma.campaign.update({ where: { id: campaignId }, data: { spiritLayerEnabled: true } });
    const later = Date.now() + DRAG_DECISION_MS + 500;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(later);
    try {
      const quiet = expectNoEvent(player, 'token.moved', 800);
      gm.emit('token.move', { tokenId: FAR, mapId, x: 15, y: 5 });
      await quiet;
    } finally {
      clock.mockRestore();
      await prisma.campaign.update({ where: { id: campaignId }, data: { spiritLayerEnabled: false } });
    }

    gm.disconnect();
    player.disconnect();
  });
});

describe('drag frames and a member whose role changes mid-drag', () => {
  let secondId: string;
  let gm: ClientSocket;
  let second: ClientSocket;

  const setRole = async (role: 'GM' | 'PLAYER') => {
    await prisma.campaignMembership.update({ where: { userId_campaignId: { userId: secondId, campaignId } }, data: { role } });
    await applyRoleToLiveSockets(secondId, campaignId, role);
  };
  /** The GM carries FAR, and the second GM is shown it at 16. */
  async function carryFar(visible: boolean): Promise<void> {
    await prisma.map.update({
      where: { id: mapId },
      data: { lightingEnabled: false, tokens: [token(OWN, 5, playerId), token(FAR, 17, null, visible)] },
    });
    const shown = waitForEvent(second, 'token.moved');
    drag(gm, FAR, [16]);
    expect(await shown).toMatchObject({ tokenId: FAR, x: 16 });
  }

  beforeAll(async () => {
    secondId = (await prisma.user.create({ data: { email: email('second'), passwordHash: 'x', displayName: 'Frames second' } })).id;
    await prisma.campaignMembership.create({ data: { userId: secondId, campaignId, role: 'GM', characterIds: [] } });
  });
  beforeEach(async () => {
    await setRole('GM');
    gm = await server.connectAndAuth(gmCookie, campaignId);
    second = await server.connectAndAuth(await server.loginAs(secondId), campaignId);
  });
  afterEach(() => {
    gm.disconnect();
    second.disconnect();
  });
  afterAll(async () => { await prisma.user.delete({ where: { id: secondId } }); });

  it('send a hidden token no further to a GM who is a player since the drag was decided', async () => {
    await carryFar(false);
    await setRole('PLAYER');
    const nothing = ['token.moved', 'token:appeared'].map((event) => expectNoEvent(second, event, 500));
    for (const x of [15, 14, 13]) {
      gm.emit('token.move', { tokenId: FAR, mapId, x, y: 5 });
      await new Promise((resolve) => { setTimeout(resolve, 30); });
    }
    await Promise.all(nothing);
  });

  it('go on reaching them for a token players are shown, decided again at the next frame', async () => {
    await carryFar(true);
    await setRole('PLAYER');
    gm.emit('token.move', { tokenId: FAR, mapId, x: 15, y: 5 });
    await new Promise((resolve) => { setTimeout(resolve, 100); });
    const frame = waitForEvent(second, 'token.moved', DRAG_DECISION_MS / 2);
    gm.emit('token.move', { tokenId: FAR, mapId, x: 14, y: 5 });
    expect(await frame).toMatchObject({ tokenId: FAR, x: 14 });
  });
});
