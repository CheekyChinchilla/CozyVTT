/**
 * The frames of a drag belong to that drag: none is passed on once the token
 * has been put down, and none outside a drag at all.
 *
 * A connection's frames are held apart by 16 ms, the last of those that
 * arrive sooner going out when the wait is over, and each reads the map
 * first. A drop does not wait for them, so a frame sent before it could be
 * passed on after it, and every other screen went on drawing the token
 * where that frame had it: a refused drop's put-back was undone, and so was
 * an accepted drop. The same held for a connection that closed. A frame
 * sent after the drop, which only a script does, did the same.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import type { Socket as ClientSocket } from 'socket.io-client';

/** The next plane check to hold: it says when it is reached, and waits for `until`. */
let mockHold: { reached: () => void; until: Promise<void> } | null = null;
jest.mock('../../utils/spirit-layer', () => {
  const actual = jest.requireActual('../../utils/spirit-layer');
  return {
    ...actual,
    canActOnTokenPlane: async (...args: Parameters<typeof actual.canActOnTokenPlane>) => {
      const held = mockHold;
      if (held) {
        mockHold = null;
        held.reached();
        await held.until;
      }
      return actual.canActOnTokenPlane(...args);
    },
  };
});

import { prisma } from '../../config/database';
import { readTokens } from '../../utils/prisma-json';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { SOCKET_CEILINGS } from '../shared';
import { clearDeletedCampaignFromLiveSockets } from '../utils';
import { DRAG_DECISION_MS } from '../handlers/tokens';

jest.setTimeout(30000);

const runId = randomUUID().slice(0, 8);
const HERO = 'hero';
type Moved = { tokenId: string; x: number; y: number; dragging?: boolean; movedBy: string | null };

let server: WsTestServer;
let gmId: string;
let playerId: string;
let otherId: string;
let campaignId: string;
let mapId: string;
let gm: ClientSocket;
let other: ClientSocket;
let player: ClientSocket;

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
const start = () => player.emit('token.move.start', { tokenId: HERO, mapId });
const frame = (x: number, y: number) => player.emit('token.move', { tokenId: HERO, mapId, x, y });
const drop = (x: number, y: number) => player.emit('token.move.end', { tokenId: HERO, mapId, x, y });

/** Every `token.moved` the GM and the other player are sent from now on, read once nothing more can come. */
function watching(): { settled: () => Promise<Moved[][]> } {
  const inboxes = [gm, other].map((socket) => {
    const got: Moved[] = [];
    const keep = (moved: Moved) => { got.push(moved); };
    socket.on('token.moved', keep);
    return { got, stop: () => socket.off('token.moved', keep) };
  });
  return {
    settled: async () => {
      await pause(400);
      return inboxes.map(({ got, stop }) => { stop(); return got; });
    },
  };
}
/** Hold the next frame at its plane check: resolves once it is there, with what lets it go on. */
function holdNextFrame(): { there: Promise<void>; letGo: () => void } {
  let reached!: () => void;
  const there = new Promise<void>((resolve) => { reached = resolve; });
  let letGo!: () => void;
  mockHold = { reached, until: new Promise<void>((resolve) => { letGo = resolve; }) };
  return { there, letGo };
}
/** Pick the token up and carry it to 7,4, until both screens have drawn it there. */
async function carry(): Promise<void> {
  const drawn = [gm, other].map((s) => waitForEvent<Moved>(s, 'token.moved'));
  start();
  frame(7, 4);
  for (const moved of await Promise.all(drawn)) expect(moved).toMatchObject({ x: 7, y: 4, dragging: true });
  // Past the 16 ms two frames are held apart by.
  await pause(40);
}

beforeAll(async () => {
  const [gmUser, playerUser, otherUser] = await Promise.all(['gm', 'player', 'other'].map((name) =>
    prisma.user.create({ data: { email: `after-drop-${name}-${runId}@test.cozyvtt.local`, passwordHash: 'x', displayName: `After ${name}` } })));
  gmId = gmUser.id;
  playerId = playerUser.id;
  otherId = otherUser.id;
  campaignId = (await prisma.campaign.create({ data: { name: `After drop ${runId}`, ownerId: gmId, vibeSettings: {}, status: 'ACTIVE' } })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: otherId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Landing', imageUrl: '/api/assets/maps/none', baseLayerUrl: '/api/assets/maps/none',
      width: 10, height: 10, gridSize: 50, fogEnabled: false, annotations: [], tokens: [],
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  server = await createWsTestServer();
  [gm, other] = await Promise.all([gmId, otherId].map(async (id) => server.connectAndAuth(await server.loginAs(id), campaignId)));
});

const heroAtHome = () => [{
  id: HERO, name: 'Hero', imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token',
  visible: true, controlledBy: playerId, rotation: 0, conditions: [], metadata: {},
}];
const setTokens = (tokens: ReturnType<typeof heroAtHome>) => prisma.map.update({ where: { id: mapId }, data: { tokens } });

beforeEach(async () => {
  mockHold = null;
  await setTokens(heroAtHome());
  player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
});

afterEach(async () => {
  player.disconnect();
  await pause(50);
});

afterAll(async () => {
  await server?.close();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId } });
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.user.deleteMany({ where: { id: { in: [gmId, playerId, otherId] } } });
  await prisma.$disconnect();
});

const STORED = { x: 1, y: 1, movedBy: null };

describe('a frame sent before a drop and read after it', () => {
  it.each([
    ['refused', 3.5, STORED],
    ['taken', 3, { x: 3, y: 4 }],
  ])('leaves the word of a %s drop the last one: two frames inside 16 ms, then the drop', async (_what, x, last) => {
    const screens = watching();
    start();
    frame(6, 6);
    frame(8, 8);
    drop(x, 4);
    for (const moves of await screens.settled()) {
      expect(moves[moves.length - 1]).toMatchObject(last);
      expect(moves[moves.length - 1].dragging).toBeUndefined();
    }
  });

  it.each([
    ['refused', 3.5, STORED],
    ['taken', 3, { x: 3, y: 4 }],
  ])('is sent to nobody, however late, after a %s drop', async (_what, x, last) => {
    await carry();
    const screens = watching();
    const held = holdNextFrame();
    frame(8, 8);
    await held.there;
    const told = waitForEvent<Moved>(gm, 'token.moved');
    drop(x, 4);
    expect(await told).toMatchObject(last);
    held.letGo();
    for (const moves of await screens.settled()) {
      expect(moves).toHaveLength(1);
      expect(moves[0]).toMatchObject(last);
    }
  });

  it('is sent to nobody when the token has been picked up again since', async () => {
    await carry();
    const screens = watching();
    const held = holdNextFrame();
    frame(8, 8);
    await held.there;
    const told = waitForEvent<Moved>(gm, 'token.moved');
    drop(3.5, 4);
    await told;
    const lifted = waitForEvent(gm, 'token.move.start');
    start();
    await lifted;
    held.letGo();
    for (const moves of await screens.settled()) expect(moves).toEqual([expect.objectContaining(STORED)]);
  });
});

describe('a frame read more slowly than the one after it', () => {
  it('is sent to nobody once the later one is out, so a hold let go with a last frame at home ends there', async () => {
    await carry();
    const screens = watching();
    const held = holdNextFrame();
    frame(8, 8);
    await held.there;
    const home = [gm, other].map((s) => waitForEvent<Moved>(s, 'token.moved'));
    frame(1, 1);
    for (const moved of await Promise.all(home)) expect(moved).toMatchObject({ x: 1, y: 1, dragging: true });
    held.letGo();
    for (const moves of await screens.settled()) expect(moves).toEqual([expect.objectContaining({ x: 1, y: 1, dragging: true })]);
  });

  it('does not hold back the frames after it', async () => {
    await carry();
    const screens = watching();
    const held = holdNextFrame();
    frame(8, 8);
    await held.there;
    frame(2, 2);
    await pause(100);
    held.letGo();
    await pause(100);
    frame(3, 3);
    for (const moves of await screens.settled()) {
      expect(moves.map(({ x, y }) => [x, y])).toEqual([[2, 2], [3, 3]]);
    }
  });

  it('is still sent when the later one is refused', async () => {
    await carry();
    const screens = watching();
    const held = holdNextFrame();
    frame(8, 8);
    await held.there;
    const refused = waitForEvent(player, 'error');
    frame(50, 50);
    await refused;
    held.letGo();
    for (const moves of await screens.settled()) expect(moves).toEqual([expect.objectContaining({ x: 8, y: 8 })]);
  });
});

describe('a frame sent with the token put down', () => {
  it('is sent to nobody after a refused drop, however many are sent', async () => {
    await carry();
    const screens = watching();
    drop(3.5, 4);
    for (let x = 2; x < 8; x++) {
      frame(x, 8);
      await pause(20);
    }
    for (const moves of await screens.settled()) expect(moves).toEqual([expect.objectContaining(STORED)]);
  });

  it('is sent to nobody after a drop that names a map or a token that is not there', async () => {
    await carry();
    const screens = watching();
    drop(3.5, 4);
    player.emit('token.move.end', { tokenId: HERO, mapId: randomUUID(), x: 2, y: 2 });
    player.emit('token.move.end', { tokenId: randomUUID(), mapId, x: 2, y: 2 });
    player.emit('token.move.start', { tokenId: HERO, mapId: randomUUID() });
    await pause(100);
    frame(8, 8);
    for (const moves of await screens.settled()) expect(moves).toEqual([expect.objectContaining(STORED)]);
  });

  /** Spend this second's drops on a token that is not there, and drop the hero past them. */
  const dropPastCeiling = async () => {
    const { windows: [{ limit }], refusal } = SOCKET_CEILINGS['token.move.end'];
    const refused = new Promise<void>((resolve) => {
      player.on('error', ({ message }: { message: string }) => { if (message === refusal) resolve(); });
    });
    for (let i = 0; i < limit; i++) player.emit('token.move.end', { tokenId: 'nobody', mapId, x: 2, y: 2 });
    drop(3, 4);
    await refused;
  };

  it('is sent to nobody after a drop past the ceiling, which puts the token back once on every screen', async () => {
    await carry();
    const screens = watching();
    const mover: Moved[] = [];
    player.on('token.moved', (moved: Moved) => { mover.push(moved); });
    await dropPastCeiling();
    // Neither its frames nor any more drops past the ceiling are heard of by
    // anybody else. The mover's own screen has drawn each of those drops, and is
    // told each time where the token stands.
    for (let x = 2; x < 6; x++) {
      frame(x, 8);
      drop(x, 4);
      await pause(20);
    }
    for (const moves of await screens.settled()) expect(moves).toEqual([expect.objectContaining(STORED)]);
    expect(mover).toEqual(Array.from({ length: 5 }, () => expect.objectContaining(STORED) as unknown));
    expect(readTokens((await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).tokens)[0].position).toEqual({ x: 1, y: 1 });
    await pause(1100);
  });

  it('a drop past the ceiling with nothing carried tells nobody else anything', async () => {
    const screens = watching();
    await dropPastCeiling();
    expect(await screens.settled()).toEqual([[], []]);
    await pause(1100);
  });

  it.each([['none', undefined], ['a number', 7], ['empty', '']])('is sent to nobody after a drop whose mapId is %s, which puts the token back', async (_what, id) => {
    await carry();
    const screens = watching();
    const answered = waitForEvent(player, 'error');
    player.emit('token.move.end', { tokenId: HERO, mapId: id, x: 3, y: 4 });
    expect(await answered).toEqual({ message: 'Invalid token move data' });
    frame(8, 8);
    for (const moves of await screens.settled()) expect(moves).toEqual([expect.objectContaining(STORED)]);
  });

  it('is sent to nobody when it was never picked up', async () => {
    const screens = watching();
    frame(8, 8);
    expect(await screens.settled()).toEqual([[], []]);
  });

  it('is passed on once the token is picked up again, and the next drop puts it back', async () => {
    await carry();
    drop(3.5, 4);
    await pause(100);
    await carry();
    const screens = watching();
    drop(3.5, 4);
    for (const moves of await screens.settled()) expect(moves).toEqual([expect.objectContaining(STORED)]);
  });
});

it('is sent to nobody once the connection that sent it has closed', async () => {
  await carry();
  const screens = watching();
  const held = holdNextFrame();
  frame(8, 8);
  await held.there;
  const back = waitForEvent<Moved>(gm, 'token.moved');
  player.disconnect();
  expect(await back).toMatchObject(STORED);
  held.letGo();
  for (const moves of await screens.settled()) expect(moves).toEqual([expect.objectContaining(STORED)]);
});

describe('a connection that joins in the middle of a drag', () => {
  const joinAgain = async () => {
    player.disconnect();
    await pause(100);
    player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
  };

  it('has its frames passed on once it says the token is picked up, and its drop taken', async () => {
    await carry();
    await joinAgain();
    // carry() waits until both screens have drawn the frame.
    await carry();
    const screens = watching();
    drop(3, 4);
    for (const moves of await screens.settled()) expect(moves).toEqual([expect.objectContaining({ x: 3, y: 4 })]);
  });

  it('has none passed on before that, and is put back if it closes after it', async () => {
    await carry();
    await joinAgain();
    let screens = watching();
    frame(8, 8);
    expect(await screens.settled()).toEqual([[], []]);
    await carry();
    screens = watching();
    player.disconnect();
    for (const moves of await screens.settled()) expect(moves).toEqual([expect.objectContaining(STORED)]);
  });
});

it('is sent to nobody once a frame has found the token deleted, though it is put back', async () => {
  await carry();
  await setTokens([]);
  frame(6, 6);
  await pause(100);
  await setTokens(heroAtHome());
  let screens = watching();
  frame(8, 8);
  expect(await screens.settled()).toEqual([[], []]);
  screens = watching();
  start();
  frame(5, 5);
  for (const moves of await screens.settled()) expect(moves).toEqual([expect.objectContaining({ x: 5, y: 5 })]);
});

describe('a connection that carries a token in another campaign', () => {
  let elsewhereId: string;
  let elsewhereMapId: string;

  /** Another campaign of the same three, its map holding a token with the same id, and the player carrying it there. */
  beforeEach(async () => {
    elsewhereId = (await prisma.campaign.create({ data: { name: `Elsewhere ${runId}`, ownerId: gmId, vibeSettings: {}, status: 'ACTIVE' } })).id;
    await prisma.campaignMembership.create({ data: { userId: playerId, campaignId: elsewhereId, role: 'PLAYER', characterIds: [] } });
    elsewhereMapId = (await prisma.map.create({
      data: {
        campaignId: elsewhereId, name: 'Elsewhere', imageUrl: '/api/assets/maps/none', baseLayerUrl: '/api/assets/maps/none',
        width: 10, height: 10, gridSize: 50, fogEnabled: false, annotations: [], tokens: heroAtHome(),
      },
    })).id;
    await prisma.campaign.update({ where: { id: elsewhereId }, data: { currentMapId: elsewhereMapId } });
    await join(elsewhereId);
    player.emit('token.move.start', { tokenId: HERO, mapId: elsewhereMapId });
    player.emit('token.move', { tokenId: HERO, mapId: elsewhereMapId, x: 6, y: 6 });
    await pause(100);
  });

  afterEach(async () => {
    await prisma.campaign.updateMany({ where: { id: elsewhereId }, data: { currentMapId: null } });
    await prisma.map.deleteMany({ where: { campaignId: elsewhereId } });
    await prisma.campaign.deleteMany({ where: { id: elsewhereId } });
  });

  /** The same connection joins a campaign. */
  async function join(id: string): Promise<void> {
    const joined = waitForEvent(player, 'authenticated');
    player.emit('authenticate', { campaignId: id });
    await joined;
  }

  it('is sent to nobody here before a pick-up here, after it changed campaign in the middle of the drag', async () => {
    await join(campaignId);
    let screens = watching();
    frame(8, 8);
    expect(await screens.settled()).toEqual([[], []]);
    await carry();
    screens = watching();
    drop(3, 4);
    for (const moves of await screens.settled()) expect(moves).toEqual([expect.objectContaining({ x: 3, y: 4 })]);
  });

  it('is sent to nobody there or here when it is still being read as the connection changes campaign', async () => {
    await prisma.campaignMembership.create({ data: { userId: gmId, campaignId: elsewhereId, role: 'GM', characterIds: [] } });
    const gmThere = await server.connectAndAuth(await server.loginAs(gmId), elsewhereId);
    const shown = waitForEvent<Moved>(gmThere, 'token.moved');
    player.emit('token.move.start', { tokenId: HERO, mapId: elsewhereMapId });
    player.emit('token.move', { tokenId: HERO, mapId: elsewhereMapId, x: 5, y: 5 });
    expect(await shown).toMatchObject({ x: 5, y: 5, dragging: true });
    await pause(40);

    const screens = watching();
    const there: Moved[] = [];
    gmThere.on('token.moved', (moved: Moved) => { there.push(moved); });
    const held = holdNextFrame();
    player.emit('token.move', { tokenId: HERO, mapId: elsewhereMapId, x: 9, y: 9 });
    await held.there;
    await join(campaignId);
    held.letGo();
    expect(await screens.settled()).toEqual([[], []]);
    expect(there).toEqual([expect.objectContaining(STORED)]);
    gmThere.disconnect();
  });

  it('is sent to nobody here before a pick-up here, after that campaign was deleted', async () => {
    await clearDeletedCampaignFromLiveSockets(elsewhereId);
    await join(campaignId);
    // Past the time the other table's audience, which holds nobody here, is reused for.
    await pause(DRAG_DECISION_MS);
    const screens = watching();
    frame(8, 8);
    expect(await screens.settled()).toEqual([[], []]);
    await carry();
  });
});
