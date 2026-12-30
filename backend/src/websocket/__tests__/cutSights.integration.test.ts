/**
 * What becomes known of a token that sees nothing, or a light that lights
 * nothing, because casting its rays was given up on: the GM's pages and the
 * log are told which, once until it changes, and no player or spectator hears
 * a word of it.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import type { Socket } from 'socket.io-client';
import { prisma } from '../../config/database';
import { toJson } from '../../utils/prisma-json';
import { LOOKED_AT_MOST } from '../../utils/spirit-layer';
import { createTestUser } from '../../__tests__/helpers/db';
import { captureLogs } from '../../__tests__/helpers/logCapture';
import { createWsTestServer, waitForEvent, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { CUT_SIGHT_WAITS, mapsWithCutSights } from '../cutSights';
import type { LightSource, WallSegment } from '../../types/walls';

jest.setTimeout(20000);

interface Told { mapId: string; tokens: Array<{ id: string; name: string }>; lights: Array<{ id: string; x: number; y: number }> }

const runId = randomUUID().slice(0, 8);
const ids: Record<'gm' | 'player' | 'spectator', string> = { gm: '', player: '', spectator: '' };
let server: WsTestServer;
let campaignId: string;
let mapId: string;

const WALL: WallSegment = { id: randomUUID(), x1: 0, y1: 900, x2: 500, y2: 900, type: 'wall' };
const lamp = (over: Partial<LightSource> = {}): LightSource => ({ id: randomUUID(), x: 300, y: 300, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true, ...over });
const [LAMP, SHUTTERED] = [lamp(), lamp({ x: 600, enabled: false })];
const token = (name: string, over: object = {}) => ({
  id: randomUUID(), name, imageUrl: '', position: { x: 4, y: 12 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: null, ...over,
});
const scout = () => ({ ...SCOUT, controlledBy: ids.player });
const [SCOUT, RAT] = [token('Scout'), token('Rat', { position: { x: 5, y: 12 } })];

beforeAll(async () => {
  for (const name of ['gm', 'player', 'spectator'] as const) ids[name] = (await createTestUser({ displayName: `Cut ${name}` })).id;
  campaignId = (await prisma.campaign.create({ data: { name: `Cut ${runId}`, ownerId: ids.gm, vibeSettings: {} } })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: ids.gm, campaignId, role: 'GM', characterIds: [] },
      { userId: ids.player, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: ids.spectator, campaignId, role: 'SPECTATOR', characterIds: [] },
    ],
  });
  Object.assign(CUT_SIGHT_WAITS, { firstMs: 30, againMs: 60 });
});

/** A lit map with the scout and the lamp on it, which the table moves to. */
async function onAnotherMap(): Promise<void> {
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Cut', imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x',
      width: 20, height: 20, gridSize: 50, tokens: toJson([scout(), RAT]), annotations: [], lightingEnabled: true, globalIllumination: false, fogEnabled: false,
      wallSegments: toJson([WALL]), lights: toJson([LAMP, SHUTTERED]),
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
}

beforeEach(async () => {
  // A map of its own for each, so that nothing is kept of the one before.
  await onAnotherMap();
  server = await createWsTestServer();
});

afterEach(async () => {
  jest.restoreAllMocks();
  await server.close();
});

afterAll(async () => {
  await prisma.campaign.updateMany({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId } });
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.user.deleteMany({ where: { id: { in: Object.values(ids) } } });
  await prisma.$disconnect();
});

/** A cast may cost no more than `most`, a token's and a light's alike. */
const castsMayCost = (most: number) => {
  jest.replaceProperty(LOOKED_AT_MOST, 'testsOfToken', most);
  jest.replaceProperty(LOOKED_AT_MOST, 'testsOfLight', most);
};

const open = async (who: keyof typeof ids): Promise<Socket> => server.connectAndAuth(await server.loginAs(ids[who]), campaignId);
/** What a page is told from now on of sight that was given up on. */
function toldTo(page: Socket): Told[] {
  const told: Told[] = [];
  page.on('sight:limited', (data: Told) => told.push(data));
  return told;
}
/** Has the player's sight worked out, as each of their requests and every change of the map does, and waits for what follows. */
async function look(player: Socket): Promise<void> {
  const answered = waitForEvent(player, 'lights:replaced');
  player.emit('lights:request', { mapId });
  await answered;
  await new Promise((resolve) => setTimeout(resolve, 250));
}

const bothCut = (): Told => ({ mapId, tokens: [{ id: SCOUT.id, name: 'Scout' }], lights: [{ id: LAMP.id, x: 300, y: 300 }] });

it('tells the GM which token and light it was, once until it changes, and nobody else', async () => {
  const [gm, player, spectator] = [await open('gm'), await open('player'), await open('spectator')];
  const [toGm, ...toOthers] = [gm, player, spectator].map(toldTo);
  castsMayCost(1);
  for (let i = 0; i < 4; i += 1) await look(player);
  expect(toGm).toEqual([bothCut()]);

  // Moved, and it sees no more from there.
  const moved = waitForEvent(player, 'token.moved');
  player.emit('token.move.end', { tokenId: SCOUT.id, mapId, x: 7, y: 12 });
  await moved;
  await look(player);
  expect(toGm).toHaveLength(1);

  castsMayCost(1e9);
  await look(player);
  expect(toGm.slice(1)).toEqual([{ mapId, tokens: [], lights: [] }]);
  expect(mapsWithCutSights()).toEqual([]);
  await look(player);
  expect(toGm).toHaveLength(2);
  expect(toOthers).toEqual([[], []]);
});

it('tells the GM which tokens of a player with too many of them are not looked through', async () => {
  const [gm, player] = [await open('gm'), await open('player')];
  const [toGm, toPlayer] = [gm, player].map(toldTo);
  const OWL = token('Owl', { position: { x: 9, y: 4 }, controlledBy: ids.player });
  await prisma.map.update({ where: { id: mapId }, data: { tokens: toJson([scout(), RAT, OWL]) } });
  jest.replaceProperty(LOOKED_AT_MOST, 'cornersOfMember', 1);
  await look(player);
  await look(player);
  expect(toGm).toEqual([{ mapId, tokens: [{ id: OWL.id, name: 'Owl' }], lights: [] }]);
  await prisma.map.update({ where: { id: mapId }, data: { tokens: toJson([scout(), RAT]) } });
  await look(player);
  expect(toGm.slice(1)).toEqual([{ mapId, tokens: [], lights: [] }]);
  expect(toPlayer).toEqual([]);
});

it('tells a GM who opens the campaign later', async () => {
  const player = await open('player');
  castsMayCost(1);
  await look(player);
  const gm = await open('gm');
  expect(await waitForEvent<Told>(gm, 'sight:limited')).toEqual(bothCut());
});

it('tells nobody of a map where every cast comes to its end', async () => {
  const [gm, player] = [await open('gm'), await open('player')];
  const toGm = toldTo(gm);
  await look(player);
  expect(toGm).toEqual([]);
  expect(mapsWithCutSights()).toEqual([]);
});

it('tells them again of a map the table comes back to, since a page keeps what it was told of the last one alone', async () => {
  const [gm, player] = [await open('gm'), await open('player')];
  const toGm = toldTo(gm);
  castsMayCost(1);
  await look(player);
  const [first, ofFirst] = [mapId, bothCut()];
  await onAnotherMap();
  await look(player);
  const ofSecond = bothCut();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: first } });
  mapId = first;
  await look(player);
  await look(player);
  expect(toGm).toEqual([ofFirst, ofSecond, ofFirst]);
});

it('says so in the log once, by the map and what is on it alone', async () => {
  const player = await open('player');
  castsMayCost(1);
  const log = captureLogs();
  await look(player);
  await look(player);
  const said = (await log.stop()).filter((line) => line.level === 'warn');
  expect(said).toEqual([expect.objectContaining({ mapId, tokenIds: [SCOUT.id], lightIds: [LAMP.id] })]);
  expect(JSON.stringify(said)).not.toContain('Scout');
});

it('lets go of a map the table has left', async () => {
  const [gm, player] = [await open('gm'), await open('player')];
  const toGm = toldTo(gm);
  castsMayCost(1);
  await look(player);
  expect(mapsWithCutSights()).toEqual([mapId]);
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  const again = await open('gm');
  const toAgain = toldTo(again);
  await new Promise((resolve) => setTimeout(resolve, 250));
  expect(mapsWithCutSights()).toEqual([]);
  expect(toGm).toEqual([bothCut(), { mapId, tokens: [], lights: [] }]);
  expect(toAgain).toEqual([]);
});
