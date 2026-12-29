/**
 * Who is told of a drop, and with what, is asked when they are told.
 *
 * A drop was told by the map the table was on when it was saved, to the
 * campaign its connection was in when the telling began: after a map switch
 * the new table was sent a token of the map it had left, and a connection
 * that had joined another campaign told that campaign's members instead of
 * the ones it had moved the token for. And what a player sees was worked out
 * again for each of their connections, of which one account may have forty.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import type { Socket } from 'socket.io-client';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { whenPagesAreRead } from '../../__tests__/helpers/tellingReads';
import { backgroundWork } from '../../utils/backgroundWork';
import { MAP_CHANGES_WAITING, mapChangesWaiting, tellInMapTurn, withMapsLocked, writersWaitingFor } from '../../utils/mapTokens';
import { NOT_MADE } from '../../services/changeThatWaits';
import { toJson } from '../../utils/prisma-json';
import * as spiritLayer from '../../utils/spirit-layer';
import { broadcastMapData, mapsWithUntoldNews } from '../shared';
import { applyRoleToLiveSockets } from '../utils';

jest.setTimeout(20000);

let server: WsTestServer;
let gmId: string;
let otherGmId: string;
let playerId: string;
let campaignId: string;
let elsewhereId: string;
let mapId: string;
let otherMapId: string;
let sockets: Socket[] = [];

const token = (id: string, more: object = {}) => ({
  id, name: id, imageUrl: '', position: { x: 2, y: 2 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: null,
  rotation: 0, conditions: [], metadata: {}, ...more,
});
const ROOK = 'rook';

beforeAll(async () => {
  const stamp = Date.now();
  const user = async (name: string) => (await createTestUser({ email: `droptold-${name}-${stamp}@test.cozyvtt.local`, displayName: name })).id;
  [gmId, otherGmId, playerId] = [await user('gm'), await user('othergm'), await user('player')];
  campaignId = (await createTestCampaign(gmId, { name: `Drops ${stamp}` })).id;
  elsewhereId = (await createTestCampaign(otherGmId, { name: `Elsewhere ${stamp}` })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: otherGmId, campaignId: elsewhereId, role: 'GM', characterIds: [] },
      { userId: gmId, campaignId: elsewhereId, role: 'PLAYER', characterIds: [] },
    ],
  });
  const made = async (name: string) => (await prisma.map.create({
    data: { campaignId, name, imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, fogEnabled: false, tokens: [], annotations: [] },
  })).id;
  [mapId, otherMapId] = [await made('Table'), await made('Next')];
  server = await createWsTestServer();
});

beforeEach(async () => {
  await tableIsOn(mapId);
  await holds(mapId, token(ROOK), token('hero', { controlledBy: playerId, position: { x: 4, y: 2 } }));
  await holds(otherMapId);
});
afterEach(async () => {
  jest.restoreAllMocks();
  await backgroundWork.finished();
  for (const socket of sockets) socket.disconnect();
  sockets = [];
});

afterAll(async () => {
  await server?.close();
  await tableIsOn(null);
  await cleanupCampaigns([campaignId, elsewhereId]);
  await cleanupUsers([gmId, otherGmId, playerId]);
  await prisma.$disconnect();
});

const tableIsOn = (id: string | null) => prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: id } });
const holds = (id: string, ...tokens: object[]) => prisma.map.update({ where: { id }, data: { tokens: toJson(tokens), lightingEnabled: false, globalIllumination: true } });
async function joins(userId: string, campaign = campaignId): Promise<Socket> {
  const socket = await server.connectAndAuth(await server.loginAs(userId), campaign);
  sockets.push(socket);
  return socket;
}
function namesTo(socket: Socket): string[] {
  const names: string[] = [];
  socket.onAny((name: string) => names.push(name));
  return names;
}
/** Until everything told of the map so far has arrived. */
async function settled(...of: Socket[]): Promise<void> {
  await withMapsLocked([mapId], async () => undefined);
  await Promise.all(of.map((socket) => { const pong = waitForEvent(socket, 'pong'); socket.emit('ping'); return pong; }));
}
const drop = (socket: Socket, x = 7) => socket.emit('token.move.end', { tokenId: ROOK, mapId, x, y: 2 });

it('tells players nothing of a drop on a map the table left before they were told', async () => {
  const [gm, player] = [await joins(gmId), await joins(playerId)];
  const [toGm, toPlayer] = [waitForEvent(gm, 'token.moved'), namesTo(player)];
  whenPagesAreRead(async (read) => { await tableIsOn(otherMapId); return read(); }, 1);
  drop(gm);
  expect(await toGm).toMatchObject({ tokenId: ROOK, mapId, x: 7 });
  await settled(player);
  expect(toPlayer.filter((name) => name.startsWith('token'))).toEqual([]);
});

it('tells players nothing of a refused drop on a map the table left before they were told', async () => {
  const [gm, player] = [await joins(gmId), await joins(playerId)];
  gm.emit('token.move.start', { tokenId: ROOK, mapId });
  await waitForEvent(player, 'token.move.start');
  const [toGm, toPlayer] = [waitForEvent(gm, 'token.moved'), namesTo(player)];
  whenPagesAreRead(async (read) => { await tableIsOn(otherMapId); return read(); }, 1);
  drop(gm, 40);
  expect(await toGm).toMatchObject({ tokenId: ROOK, x: 2 });
  await settled(player);
  expect(toPlayer.filter((name) => name.startsWith('token'))).toEqual([]);
});

it("tells a member who was a GM when the drop was saved, and is a player now, nothing of a hidden token", async () => {
  await holds(mapId, token(ROOK, { visible: false }));
  await prisma.campaignMembership.update({ where: { userId_campaignId: { userId: playerId, campaignId } }, data: { role: 'GM' } });
  const [gm, demoted] = [await joins(gmId), await joins(playerId)];
  const [toGm, toDemoted] = [waitForEvent(gm, 'token.moved'), namesTo(demoted)];
  whenPagesAreRead(async (read) => {
    await prisma.campaignMembership.update({ where: { userId_campaignId: { userId: playerId, campaignId } }, data: { role: 'PLAYER' } });
    await applyRoleToLiveSockets(playerId, campaignId, 'PLAYER');
    return read();
  }, 1);
  drop(gm);
  await toGm;
  await settled(demoted);
  expect(toDemoted.filter((name) => name.startsWith('token'))).toEqual([]);
});

it('tells the campaign the drop was made in, though its connection has joined another', async () => {
  const [gm, player, stranger] = [await joins(gmId), await joins(playerId), await joins(otherGmId, elsewhereId)];
  const [toPlayer, toStranger] = [waitForEvent(player, 'token.moved'), namesTo(stranger)];
  let letGo!: () => void;
  const free = new Promise<void>((resolve) => { letGo = resolve; });
  let holding!: Promise<void>;
  await new Promise<void>((resolve) => { holding = withMapsLocked([mapId], () => { resolve(); return free; }); });
  drop(gm);
  while (writersWaitingFor(mapId) === 0) await new Promise((resolve) => setTimeout(resolve, 10));
  const joined = waitForEvent(gm, 'authenticated');
  gm.emit('authenticate', { campaignId: elsewhereId });
  await joined;
  letGo();
  await holding;
  expect(await toPlayer).toMatchObject({ tokenId: ROOK, mapId, x: 7 });
  await settled(stranger);
  expect(toStranger.filter((name) => name.startsWith('token'))).toEqual([]);
});

it('never says who sees the spirit plane of one map by the tokens of another', async () => {
  // The player's own token stands on the spirit plane of the next map alone.
  await holds(mapId, token(ROOK, { layer: 'spirit' }));
  await holds(otherMapId, token('shade', { layer: 'spirit', controlledBy: playerId }));
  const player = await joins(playerId);
  const seen: string[] = [];
  player.on('map.changed', ({ mapData }: { mapData: { tokens: Array<{ id: string }> } }) => seen.push(...mapData.tokens.map(({ id }) => id)));
  whenPagesAreRead(async (read) => {
    await tableIsOn(otherMapId);
    const answer = await read();
    await tableIsOn(mapId);
    return answer;
  }, 1);
  await broadcastMapData(server.io, campaignId, mapId);
  await settled(player);
  expect(seen).not.toContain(ROOK);
});

describe('one player on several devices', () => {
  const lit = () => prisma.map.update({ where: { id: mapId }, data: { lightingEnabled: true } });

  it('has what they see after a drop worked out once', async () => {
    await lit();
    const [gm, ...pages] = [await joins(gmId), await joins(playerId), await joins(playerId), await joins(playerId)];
    const sight = jest.spyOn(spiritLayer, 'tokensAndLightsSentTo');
    const told = Promise.all(pages.map((page) => waitForEvent(page, 'token.moved')));
    drop(gm);
    await told;
    // As they had it before the drop, and as they have it after.
    expect(sight).toHaveBeenCalledTimes(2);
  });

  it('has the map they are sent worked out once', async () => {
    await lit();
    const pages = [await joins(playerId), await joins(playerId), await joins(playerId)];
    const filtered = jest.spyOn(spiritLayer, 'filterMapData');
    const told = Promise.all(pages.map((page) => waitForEvent(page, 'map.changed')));
    await broadcastMapData(server.io, campaignId, mapId);
    await told;
    expect(filtered).toHaveBeenCalledTimes(1);
  });

  it('has who is sent the frames of a drag worked out once', async () => {
    await lit();
    const [gm, ...pages] = [await joins(gmId), await joins(playerId), await joins(playerId), await joins(playerId)];
    const sight = jest.spyOn(spiritLayer, 'tokenSight');
    const told = Promise.all(pages.map((page) => waitForEvent(page, 'token.move.start')));
    gm.emit('token.move.start', { tokenId: ROOK, mapId });
    await told;
    expect(sight).toHaveBeenCalledTimes(1);
  });
});

describe('while something has the map', () => {
  const until = async (is: () => boolean) => { for (let tries = 0; !is() && tries < 200; tries += 1) await new Promise((again) => { setTimeout(again, 10); }); };
  /** Has the map's turn until what it returns is called. */
  async function held(): Promise<() => Promise<void>> {
    let letGo!: () => void;
    const free = new Promise<void>((resolve) => { letGo = resolve; });
    let holding!: Promise<void>;
    await new Promise<void>((resolve) => { holding = tellInMapTurn(mapId, { campaignId, tell: () => { resolve(); return free; }, missed: () => undefined }); });
    return async () => { letGo(); await holding; };
  }

  it("puts a member's refused drops back as so many of their changes and no more, and the rest a little later", async () => {
    jest.replaceProperty(MAP_CHANGES_WAITING, 'each', 3);
    const rooks = [0, 1, 2, 3, 4, 5].map((n) => `rook ${n}`);
    await holds(mapId, ...rooks.map((id) => token(id)));
    const player = await joins(playerId);
    const [errors, back] = [[] as unknown[], new Set<string>()];
    player.on('error', (error: unknown) => errors.push(error));
    player.on('token.moved', ({ tokenId }: { tokenId: string }) => back.add(tokenId));
    const letGo = await held();
    for (const id of rooks) player.emit('token.move.end', { tokenId: id, mapId, x: 7, y: 2 });
    await until(() => errors.length === rooks.length && mapsWithUntoldNews().includes(mapId));
    expect(errors).toHaveLength(rooks.length);
    expect([writersWaitingFor(mapId), mapChangesWaiting.waiting(playerId)]).toEqual([3, 3]);
    expect(mapsWithUntoldNews()).toEqual([mapId]);
    const toldTheMap = waitForEvent(player, 'map.changed');
    await letGo();
    await toldTheMap;
    await until(() => !mapsWithUntoldNews().includes(mapId) && writersWaitingFor(mapId) === 0);
    expect([mapsWithUntoldNews(), mapChangesWaiting.waiting()]).toEqual([[], 0]);
  });

  it('counts the pick-ups that wait for the last drop of their token', async () => {
    jest.replaceProperty(MAP_CHANGES_WAITING, 'each', 3);
    const player = await joins(playerId);
    const letGo = await held();
    const refused = waitForEvent(player, 'error');
    drop(player);
    await refused;
    await until(() => writersWaitingFor(mapId) === 1);
    const tooMany = waitForEvent<{ message: string }>(player, 'error');
    for (let n = 0; n < 6; n += 1) player.emit('token.move.start', { tokenId: ROOK, mapId });
    expect((await tooMany).message).toBe(NOT_MADE.yours);
    expect(mapChangesWaiting.waiting(playerId)).toBe(3);
    await letGo();
    await until(() => mapChangesWaiting.waiting() === 0);
    expect(mapChangesWaiting.waiting()).toBe(0);
  });
});
