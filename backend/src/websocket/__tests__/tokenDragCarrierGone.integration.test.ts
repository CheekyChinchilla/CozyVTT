/**
 * A token carried by someone whose connection drops, or who is taken out of
 * the campaign, goes back where it stands on every other screen.
 *
 * Other screens draw a carried token at the last drag frame until the
 * carrier puts it down or lets it go, and both of those come from the
 * carrier. A carrier whose tab closed or whose connection dropped mid-hold
 * sent neither, so everyone else saw the token where it was not until it
 * next moved or the map was reloaded, while sight and the ruler used where
 * it stands. Their disconnect now sends it back. A carrier removed from the
 * campaign, or whose connection joined another campaign, keeps the
 * connection, which no longer names the campaign: neither the disconnect nor
 * the carrier's own put-down reached the table, so leaving the campaign
 * sends it back too.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { prisma } from '../../config/database';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { tellTableMemberLeft } from '../../services/campaignMembers';
import type { AccessRevoked } from '../utils';
import type { AuthenticatedSocket } from '../auth';
import * as backgroundWork from '../../utils/backgroundWork';

jest.setTimeout(20000);

const runId = randomUUID().slice(0, 8);

let server: WsTestServer;
let gmId: string;
let playerId: string;
let watcherId: string;
let campaignId: string;
let otherCampaignId: string;
let strangerCampaignId: string;
let mapId: string;
let gmCookie: string;
let playerCookie: string;
let watcherCookie: string;

type Moved = { tokenId: string; x: number; y: number; dragging?: boolean };

beforeAll(async () => {
  const [gm, player, watcher] = await Promise.all(['dm', 'player', 'watcher'].map((name) =>
    prisma.user.create({ data: { email: `carriergone-${name}-${runId}@test.cozyvtt.local`, passwordHash: 'not-used-by-socket-auth', displayName: `Carrier ${name}` } })));
  gmId = gm.id;
  playerId = player.id;
  watcherId = watcher.id;
  campaignId = (await prisma.campaign.create({ data: { name: `Carrier gone ${runId}`, ownerId: gmId, vibeSettings: {}, status: 'ACTIVE' } })).id;
  otherCampaignId = (await prisma.campaign.create({ data: { name: `Carrier elsewhere ${runId}`, ownerId: playerId, vibeSettings: {} } })).id;
  // One the player is not in.
  strangerCampaignId = (await prisma.campaign.create({ data: { name: `Carrier stranger ${runId}`, ownerId: gmId, vibeSettings: {} } })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: watcherId, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: playerId, campaignId: otherCampaignId, role: 'GM', characterIds: [] },
    ],
  });
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Carrier', imageUrl: '/api/assets/maps/none', baseLayerUrl: '/api/assets/maps/none',
      width: 20, height: 20, fogEnabled: false, annotations: [], lightingEnabled: false,
      tokens: [{ id: 'hero', name: 'Hero', imageUrl: '', position: { x: 2, y: 3 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: playerId, rotation: 0, conditions: [], metadata: {} }],
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  server = await createWsTestServer();
  [gmCookie, playerCookie, watcherCookie] = await Promise.all([server.loginAs(gmId), server.loginAs(playerId), server.loginAs(watcherId)]);
});

afterAll(async () => {
  await server?.close();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId } });
  await prisma.campaign.deleteMany({ where: { id: { in: [campaignId, otherCampaignId, strangerCampaignId] } } });
  await prisma.user.deleteMany({ where: { id: { in: [gmId, playerId, watcherId] } } });
  await prisma.$disconnect();
});

const placeHero = (extra: Record<string, unknown> = {}) => prisma.map.update({
  where: { id: mapId },
  data: { tokens: [{ id: 'hero', name: 'Hero', imageUrl: '', position: { x: 2, y: 3 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: playerId, rotation: 0, conditions: [], metadata: {}, ...extra }] },
});

beforeEach(async () => {
  await placeHero();
});

it('sends the token back where it stands when its carrier disconnects', async () => {
  const gm = await server.connectAndAuth(gmCookie, campaignId);
  const player = await server.connectAndAuth(playerCookie, campaignId);

  const frame = waitForEvent<Moved>(gm, 'token.moved');
  player.emit('token.move.start', { tokenId: 'hero', mapId });
  player.emit('token.move', { tokenId: 'hero', mapId, x: 9, y: 9 });
  expect(await frame).toMatchObject({ tokenId: 'hero', x: 9, y: 9, dragging: true });

  // Started by the disconnect, after any answer: a shutdown, and the end
  // of a test file, let it finish.
  const started = jest.spyOn(backgroundWork, 'inBackground');
  const back = waitForEvent<Moved>(gm, 'token.moved', 5000);
  player.disconnect();

  const moved = await back;
  expect(moved).toMatchObject({ tokenId: 'hero', x: 2, y: 3 });
  expect(moved.dragging).toBeFalsy();
  expect(started).toHaveBeenCalledWith('a token let go when its carrier left', expect.any(Function));
  started.mockRestore();
});

// Removed by the GM, or leaving, mid-hold: the connection stays open but
// is no longer in the campaign, so its disconnect later sends nothing.
it('sends the token back where it stands when its carrier is taken out of the campaign', async () => {
  const gm = await server.connectAndAuth(gmCookie, campaignId);
  const player = await server.connectAndAuth(playerCookie, campaignId);

  const frame = waitForEvent<Moved>(gm, 'token.moved');
  player.emit('token.move.start', { tokenId: 'hero', mapId });
  player.emit('token.move', { tokenId: 'hero', mapId, x: 9, y: 9 });
  expect(await frame).toMatchObject({ tokenId: 'hero', x: 9, y: 9, dragging: true });

  const back = waitForEvent<Moved>(gm, 'token.moved', 5000);
  await tellTableMemberLeft(playerId, campaignId, 'removed');

  const moved = await back;
  expect(moved).toMatchObject({ tokenId: 'hero', x: 2, y: 3 });
  expect(moved.dragging).toBeFalsy();
  player.disconnect();
  gm.disconnect();
});

it('sends the token back where it stands when its carrier joins another campaign', async () => {
  const gm = await server.connectAndAuth(gmCookie, campaignId);
  const player = await server.connectAndAuth(playerCookie, campaignId);

  const frame = waitForEvent<Moved>(gm, 'token.moved');
  player.emit('token.move.start', { tokenId: 'hero', mapId });
  player.emit('token.move', { tokenId: 'hero', mapId, x: 9, y: 9 });
  await frame;

  const back = waitForEvent<Moved>(gm, 'token.moved', 5000);
  const joined = waitForEvent(player, 'authenticated');
  player.emit('authenticate', { campaignId: otherCampaignId });
  await joined;

  const moved = await back;
  expect(moved).toMatchObject({ tokenId: 'hero', x: 2, y: 3 });
  expect(moved.dragging).toBeFalsy();
  player.disconnect();
  gm.disconnect();
});

// A join of a campaign the carrier is not in is refused, and the connection
// leaves the campaign it was in: the table is told it left, and the token
// goes back.
it('sends the token back, and tells the table, when its carrier asks to join a campaign it is not in', async () => {
  const gm = await server.connectAndAuth(gmCookie, campaignId);
  const player = await server.connectAndAuth(playerCookie, campaignId);

  const frame = waitForEvent<Moved>(gm, 'token.moved');
  player.emit('token.move.start', { tokenId: 'hero', mapId });
  player.emit('token.move', { tokenId: 'hero', mapId, x: 9, y: 9 });
  await frame;

  const back = waitForEvent<Moved>(gm, 'token.moved', 5000);
  const left = waitForEvent<{ userId: string }>(gm, 'user.left', 5000);
  const offline = new Promise<string[]>((resolve) => {
    const onPresence = (data: { onlineUserIds: string[] }) => {
      if (data.onlineUserIds.includes(playerId)) return;
      gm.off('presence.state', onPresence);
      resolve(data.onlineUserIds);
    };
    gm.on('presence.state', onPresence);
  });
  const revoked = waitForEvent<AccessRevoked>(player, 'campaign.access.revoked', 5000);
  player.emit('authenticate', { campaignId: strangerCampaignId });

  await expect(revoked).resolves.toEqual({
    campaignId: strangerCampaignId, reason: 'not-member', message: 'You are not a member of this campaign.',
  });
  expect((await left).userId).toBe(playerId);
  expect(await offline).toEqual([gmId]);
  const moved = await back;
  expect(moved).toMatchObject({ tokenId: 'hero', x: 2, y: 3 });
  expect(moved.dragging).toBeFalsy();

  const socket = server.io.of('/').sockets.get(player.id ?? '') as AuthenticatedSocket | undefined;
  expect(socket).toBeDefined();
  expect([...(socket?.rooms ?? [])].filter((room) => room !== socket?.id && room !== playerId)).toEqual([]);
  expect(socket?.campaignId).toBeUndefined();
  expect(socket?.role).toBeUndefined();
  player.disconnect();
  gm.disconnect();
});

// The carrier let go without putting it down (Esc), so its drag was never
// closed; the GM then hid the token and moved it somewhere secret. The
// release on the carrier's disconnect must not send that place to players.
it('sends a token the GM has since hidden to no player', async () => {
  const gm = await server.connectAndAuth(gmCookie, campaignId);
  const watcher = await server.connectAndAuth(watcherCookie, campaignId);
  const player = await server.connectAndAuth(playerCookie, campaignId);

  const frame = waitForEvent<Moved>(watcher, 'token.moved');
  player.emit('token.move.start', { tokenId: 'hero', mapId });
  player.emit('token.move', { tokenId: 'hero', mapId, x: 9, y: 9 });
  await frame;
  await placeHero({ visible: false, position: { x: 15, y: 15 } });

  const leaked: Moved[] = [];
  watcher.on('token.moved', (data: Moved) => leaked.push(data));
  const toGm = waitForEvent<Moved>(gm, 'token.moved', 5000);
  player.disconnect();

  expect(await toGm).toMatchObject({ tokenId: 'hero', x: 15, y: 15 });
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(leaked).toEqual([]);
});

// On a lit map the carrier took the token past a wall, out of another
// player's sight: that player was told it had gone. Only screens still
// holding it were told on the disconnect, so it never came back for them,
// though it stands in their view.
it('gives the token back to a player it was carried out of sight of', async () => {
  await prisma.map.update({
    where: { id: mapId },
    data: {
      lightingEnabled: true, globalIllumination: true, lights: [],
      wallSegments: [{ id: 'split', x1: 500, y1: 0, x2: 500, y2: 1000, type: 'wall' }],
      tokens: [
        { id: 'hero', name: 'Hero', imageUrl: '', position: { x: 3, y: 3 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: playerId, rotation: 0, conditions: [], metadata: {} },
        { id: 'scout', name: 'Scout', imageUrl: '', position: { x: 2, y: 3 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: watcherId, rotation: 0, conditions: [], metadata: {} },
      ],
    },
  });
  try {
    const watcher = await server.connectAndAuth(watcherCookie, campaignId);
    const player = await server.connectAndAuth(playerCookie, campaignId);

    const gone = waitForEvent(watcher, 'token:disappeared');
    player.emit('token.move.start', { tokenId: 'hero', mapId });
    player.emit('token.move', { tokenId: 'hero', mapId, x: 15, y: 3 });
    expect(await gone).toEqual({ tokenId: 'hero', mapId });

    const appeared = waitForEvent<{ token: { id: string; position: { x: number; y: number } } }>(watcher, 'token:appeared', 5000);
    const back = waitForEvent<Moved>(watcher, 'token.moved', 5000);
    player.disconnect();

    expect((await appeared).token).toMatchObject({ id: 'hero', position: { x: 3, y: 3 } });
    expect(await back).toMatchObject({ tokenId: 'hero', x: 3, y: 3 });
    watcher.disconnect();
  } finally {
    await prisma.map.update({ where: { id: mapId }, data: { lightingEnabled: false, globalIllumination: false, wallSegments: [] } });
  }
});
