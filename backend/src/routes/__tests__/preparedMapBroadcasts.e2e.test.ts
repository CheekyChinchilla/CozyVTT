/**
 * A map the GM is preparing is theirs alone, and so are its live edits.
 *
 * Walls, lights, fog, pings, the explored-memory reset and the map's
 * settings were broadcast to the whole campaign for any map, so a player's
 * socket was sent the layout of a map it may not fetch. They now go to
 * everyone only for the map the campaign is showing, and to the GM's sockets
 * for any other, over the socket events and the REST routes alike.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import { atAStandstill } from '../../__tests__/helpers/atRest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma as appPrisma } from '../../config/database';
import { prisma, createTestUser, createTestCampaign, cleanupCampaigns, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { ARE_YOU_THERE, createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import type { Socket as ClientSocket } from 'socket.io-client';
import { applyRoleToLiveSockets } from '../../websocket/utils';
import * as mapTokens from '../../utils/mapTokens';

jest.setTimeout(30000);

const app = createTestApp();
let server: WsTestServer;
let gmId: string;
let playerId: string;
let campaignId: string;
let shownId: string;
let preparedId: string;
let rest: ReturnType<typeof request.agent>;
let gm: ClientSocket;
let player: ClientSocket;

beforeAll(async () => {
  const stamp = randomUUID().slice(0, 8);
  const gmUser = await createTestUser({ email: `pmb-dm-${stamp}@test.cozyvtt.local`, displayName: 'GM' });
  const playerUser = await createTestUser({ email: `pmb-player-${stamp}@test.cozyvtt.local`, displayName: 'Player' });
  gmId = gmUser.id;
  playerId = playerUser.id;
  campaignId = (await createTestCampaign(gmId, { name: `Prepared broadcasts ${stamp}` })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  // The player's own, where each test puts its light.
  const scout = { id: randomUUID(), name: 'Scout', imageUrl: '', position: { x: 0, y: 3 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: playerId };
  const base = {
    campaignId, imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x', width: 4, height: 4, gridSize: 50,
    tokens: [scout], annotations: [], fogEnabled: true, lightingEnabled: true, explorationEnabled: true,
  };
  shownId = (await prisma.map.create({ data: { ...base, name: 'Shown' } })).id;
  preparedId = (await prisma.map.create({ data: { ...base, name: 'Prepared' } })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: shownId } });
  rest = request.agent(app);
  expect((await rest.post('/api/auth/login').send({ email: gmUser.email, password: TEST_PASSWORD })).status).toBe(200);
  server = await createWsTestServer();
});

beforeEach(async () => {
  gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
  player = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
});

afterEach(() => {
  gm.disconnect();
  player.disconnect();
});

afterAll(async () => {
  await server.close();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

const wallFor = () => ({ id: randomUUID(), x1: 0, y1: 0, x2: 50, y2: 0, type: 'wall' });
const doorFor = () => ({ ...wallFor(), type: 'door-closed' });
const lightFor = () => ({ id: randomUUID(), x: 25, y: 25, brightRadius: 1, dimRadius: 2, color: '#ffcc88', enabled: true });
const maps = (mapId: string) => `/api/campaigns/${campaignId}/maps/${mapId}`;

/** A wall or a light already on the map, for the edits that change or remove one. */
async function withWall<T extends { id: string }>(mapId: string, segment: T): Promise<T> {
  await prisma.map.update({ where: { id: mapId }, data: { wallSegments: [segment] } });
  return segment;
}
async function withLight<T extends { id: string }>(mapId: string, light: T): Promise<T> {
  await prisma.map.update({ where: { id: mapId }, data: { lights: [light] } });
  return light;
}

/** Each source of a map's live edit: what the GM does, and what it sends. */
const SOURCES: Array<[string, string, string, (mapId: string) => Promise<unknown> | void]> = [
  ['wall:add', 'wall:added', 'GM', (mapId) => { gm.emit('wall:add', { mapId, segment: wallFor() }); }],
  ['light:add', 'light:added', 'GM', (mapId) => { gm.emit('light:add', { mapId, light: lightFor() }); }],
  ['fog:operation', 'fog:cells', 'fog:updated', (mapId) => { gm.emit('fog:operation', { mapId, operation: { op: 'reveal', cells: [0] } }); }],
  ['map.ping', 'map.pinged', 'GM', (mapId) => { gm.emit('map.ping', { mapId, x: 10, y: 10 }); }],
  ['exploration:reset', 'exploration:state', 'GM', (mapId) => { gm.emit('exploration:reset', { mapId }); }],
  ['POST lights', 'light:added', 'GM', (mapId) => rest.post(`/api/campaigns/${campaignId}/maps/${mapId}/lights`).send(lightFor())],
  ['PUT map settings', 'map:settings:updated', 'GM', (mapId) => rest.put(`/api/campaigns/${campaignId}/maps/${mapId}`).send({ fogEnabled: true, globalIllumination: false })],
  ['wall:remove', 'wall:removed', 'GM', async (mapId) => {
    const wall = await withWall(mapId, wallFor());
    gm.emit('wall:remove', { mapId, segmentId: wall.id });
  }],
  ['wall:split', 'walls:replaced', 'GM', async (mapId) => {
    const wall = await withWall(mapId, wallFor());
    gm.emit('wall:split', { mapId, segmentId: wall.id, segments: [wallFor(), wallFor()] });
  }],
  ["wall:update, the GM's door", 'wall:updated', 'GM', async (mapId) => {
    const door = await withWall(mapId, doorFor());
    gm.emit('wall:update', { mapId, segment: { ...door, type: 'door-open' } });
  }],
  ['walls:replace', 'walls:replaced', 'GM', (mapId) => { gm.emit('walls:replace', { mapId, segments: [wallFor()] }); }],
  ['light:update', 'light:updated', 'GM', async (mapId) => {
    const light = await withLight(mapId, lightFor());
    gm.emit('light:update', { mapId, light: { ...light, brightRadius: 2, dimRadius: 3 } });
  }],
  ['light:remove', 'light:removed', 'GM', async (mapId) => {
    const light = await withLight(mapId, lightFor());
    gm.emit('light:remove', { mapId, lightId: light.id });
  }],
  ['lights:replace', 'lights:replaced', 'GM', (mapId) => { gm.emit('lights:replace', { mapId, lights: [lightFor(), lightFor()] }); }],
  ['PUT walls', 'walls:replaced', 'GM', (mapId) => rest.put(`${maps(mapId)}/walls`).send({ segments: [wallFor()] })],
  ['POST walls', 'wall:added', 'GM', (mapId) => rest.post(`${maps(mapId)}/walls`).send(wallFor())],
  ['POST walls/batch', 'walls:replaced', 'GM', (mapId) => rest.post(`${maps(mapId)}/walls/batch`).send({ segments: [wallFor()] })],
  ['PATCH walls', 'wall:updated', 'GM', async (mapId) => {
    const door = await withWall(mapId, doorFor());
    return rest.patch(`${maps(mapId)}/walls/${door.id}`).send({ type: 'door-open' });
  }],
  ['DELETE walls', 'wall:removed', 'GM', async (mapId) => {
    const wall = await withWall(mapId, wallFor());
    return rest.delete(`${maps(mapId)}/walls/${wall.id}`);
  }],
  ['PUT lighting', 'map:settings:updated', 'GM', (mapId) => rest.put(`${maps(mapId)}/lighting`).send({ enabled: true })],
];

describe.each(SOURCES)('%s', (_source, event, gmEvent, act) => {
  const gmHears = gmEvent === 'GM' ? event : gmEvent;

  it('reaches no player for a prepared map, and reaches the GM', async () => {
    const quiet = server.silent(player, event);
    const heard = waitForEvent<{ mapId: string }>(gm, gmHears);
    await act(preparedId);
    expect((await heard).mapId).toBe(preparedId);
    await quiet();
  });

  it('reaches a player for the map the campaign is showing', async () => {
    const heard = waitForEvent<{ mapId: string }>(player, event);
    await act(shownId);
    expect((await heard).mapId).toBe(shownId);
  });
});

// A GM's other tab showing a map being prepared was told nothing when the
// map was deleted, and every edit made there failed until a reload.
describe('deleting a map the table is not on', () => {
  it("tells the GM's sockets which map went, and no player", async () => {
    const doomed = (await prisma.map.create({
      data: {
        campaignId, name: 'Doomed', imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x',
        width: 4, height: 4, gridSize: 50, tokens: [], annotations: [],
      },
    })).id;
    const quiet = server.silent(player, 'map.deleted');
    const heard = waitForEvent<{ mapId: string }>(gm, 'map.deleted');
    expect((await rest.delete(`/api/campaigns/${campaignId}/maps/${doomed}`)).status).toBe(200);
    expect((await heard).mapId).toBe(doomed);
    await quiet();
  });
});

// The GM may have a prepared map open on another page, whose tokens and size
// stood as they were loaded while a script or another tab changed them. Those
// pages are told, and nobody else is: the map is not the players' to read.
describe('a change made over REST to a map the table is not on', () => {
  type Sent = [string, unknown][];
  /** Every event the server sends a socket until it is stopped, by name. */
  function everythingSentTo(socket: ClientSocket): () => Sent {
    const sent: Sent = [];
    const keep = (event: string, data: unknown) => { if (event !== ARE_YOU_THERE) sent.push([event, data]); };
    socket.onAny(keep);
    return () => { socket.offAny(keep); return sent; };
  }
  /** What the GM's page and a player's are sent while `act` runs, and by all it sets off. */
  async function sentWhile(act: () => Promise<void>): Promise<{ toGm: Sent; toPlayer: Sent }> {
    const [ofGm, ofPlayer] = [gm, player].map(everythingSentTo);
    await act();
    await server.quiet();
    return { toGm: ofGm(), toPlayer: ofPlayer() };
  }
  const ok = (answer: request.Response, status = 200) => { expect([answer.status, answer.body]).toEqual([status, answer.body]); return answer; };
  const tokenOf = (id: string, name = id) => ({
    id, name, imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token', visible: true,
    controlledBy: playerId, rotation: 0, conditions: [], metadata: {}, notes: 'for the GM alone',
  });
  const holds = (mapId: string, ...tokens: Array<ReturnType<typeof tokenOf>>) => prisma.map.update({ where: { id: mapId }, data: { tokens } });
  let otherId: string;

  beforeAll(async () => {
    const row = await prisma.map.findUniqueOrThrow({
      where: { id: preparedId },
      select: { campaignId: true, imageUrl: true, baseLayerUrl: true, width: true, height: true, gridSize: true },
    });
    otherId = (await prisma.map.create({ data: { ...row, name: 'Prepared too', tokens: [], annotations: [] } })).id;
  });

  beforeEach(async () => {
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: shownId } });
    await holds(shownId);
    await holds(preparedId);
    await holds(otherId);
  });

  it("sends the GM's pages a token added there, whole, and players nothing", async () => {
    let added: unknown;
    const { toGm, toPlayer } = await sentWhile(async () => {
      added = ok(await rest.post(`${maps(preparedId)}/tokens`).send({ name: 'Ash', position: { x: 2, y: 3 }, notes: 'waits' }), 201).body.token;
    });
    expect(toGm).toEqual([['token:appeared', { token: added, mapId: preparedId }]]);
    expect(toPlayer).toEqual([]);
  });

  it("sends the GM's pages a token changed there, as it is stored, and players nothing, its controller included", async () => {
    await holds(preparedId, tokenOf('ash'), tokenOf('birch'));
    let changed: unknown;
    const { toGm, toPlayer } = await sentWhile(async () => {
      changed = ok(await rest.put(`${maps(preparedId)}/tokens/ash`).send({ name: 'Ash the Tall', hp: { current: 3, max: 9, temp: 0 }, size: { width: 2, height: 2 } })).body.token;
    });
    expect(changed).toMatchObject({ id: 'ash', name: 'Ash the Tall', notes: 'for the GM alone', size: { width: 2, height: 2 } });
    expect(toGm).toEqual([['token:appeared', { token: changed, mapId: preparedId }]]);
    expect(toPlayer).toEqual([]);
  });

  it("tells the GM's pages of a token deleted there, and players nothing", async () => {
    await holds(preparedId, tokenOf('ash'), tokenOf('birch'));
    const { toGm, toPlayer } = await sentWhile(async () => {
      ok(await rest.delete(`${maps(preparedId)}/tokens/ash`));
    });
    expect(toGm).toEqual([['token:disappeared', { tokenId: 'ash', mapId: preparedId }]]);
    expect(toPlayer).toEqual([]);
  });

  it('sends a burst of changes once, each token as it stands at the end', async () => {
    await holds(preparedId, tokenOf('ash'), tokenOf('birch'));
    const { toGm } = await sentWhile(async () => {
      await Promise.all([
        rest.put(`${maps(preparedId)}/tokens/ash`).send({ rotation: 45 }).then(() => rest.put(`${maps(preparedId)}/tokens/ash`).send({ rotation: 90 })).then(ok),
        rest.delete(`${maps(preparedId)}/tokens/birch`).then(ok),
      ]);
    });
    const last = new Map(toGm.map(([event, data]) => {
      const { token, tokenId } = data as { token?: { id: string; rotation: number }; tokenId?: string };
      return [token?.id ?? tokenId, [event, token?.rotation]];
    }));
    expect(last).toEqual(new Map([['ash', ['token:appeared', 90]], ['birch', ['token:disappeared', undefined]]]));
  });

  it("tells the GM's pages of tokens sent from one prepared map to another, and players nothing", async () => {
    await holds(preparedId, tokenOf('ash'), tokenOf('birch'));
    const { toGm, toPlayer } = await sentWhile(async () => {
      ok(await rest.post(`${maps(preparedId)}/tokens/move`).send({ tokenIds: ['ash'], targetMapId: otherId }));
    });
    expect(toGm).toHaveLength(2);
    expect(toGm).toEqual(expect.arrayContaining([
      ['token:disappeared', { tokenId: 'ash', mapId: preparedId }],
      ['token:appeared', { token: tokenOf('ash'), mapId: otherId }],
    ]));
    expect(toPlayer).toEqual([]);
  });

  it('moves a token whose id is sent several times once, and tells of it once', async () => {
    await holds(preparedId, tokenOf('ash'), tokenOf('birch'));
    const { toGm } = await sentWhile(async () => {
      const { moved, message } = ok(await rest.post(`${maps(preparedId)}/tokens/move`).send({ tokenIds: ['ash', 'ash', 'ash'], targetMapId: otherId })).body;
      expect([moved, message]).toEqual([[tokenOf('ash')], '1 token(s) moved']);
    });
    expect(toGm.map(([event]) => event).sort()).toEqual(['token:appeared', 'token:disappeared']);
  });

  it('reads each map once, in its turn, to say which tokens stand there and which have gone', async () => {
    await holds(preparedId, tokenOf('ash'), tokenOf('birch'));
    const locked = jest.spyOn(mapTokens, 'withMapsLocked');
    const inTurn = jest.spyOn(mapTokens, 'tellInMapTurn');
    try {
      const { toGm } = await sentWhile(async () => {
        ok(await rest.post(`${maps(preparedId)}/tokens/move`).send({ tokenIds: ['ash', 'birch'], targetMapId: otherId }));
      });
      expect(toGm).toHaveLength(4);
      // The move's own lock on both, then a turn for each map's announcement.
      expect(locked.mock.calls.map(([ids]) => ids.length)).toEqual([2]);
      expect(inTurn).toHaveBeenCalledTimes(2);
      expect(new Set(inTurn.mock.calls.map(([id]) => id))).toEqual(new Set([preparedId, otherId]));
    } finally {
      locked.mockRestore();
      inTurn.mockRestore();
    }
  });

  describe('with other GMs about', () => {
    let secondId: string;
    let elsewhereId: string;
    let second: ClientSocket;
    let elsewhere: ClientSocket;

    beforeAll(async () => {
      const stamp = randomUUID().slice(0, 8);
      secondId = (await createTestUser({ email: `pmb-second-${stamp}@test.cozyvtt.local`, displayName: 'Second GM' })).id;
      elsewhereId = (await createTestCampaign(secondId, { name: `Elsewhere ${stamp}` })).id;
      await prisma.campaignMembership.createMany({
        data: [elsewhereId, campaignId].map((id) => ({ userId: secondId, campaignId: id, role: 'GM' as const, characterIds: [] })),
      });
    });
    beforeEach(async () => {
      await prisma.campaignMembership.update({ where: { userId_campaignId: { userId: secondId, campaignId } }, data: { role: 'GM' } });
      const cookie = await server.loginAs(secondId);
      second = await server.connectAndAuth(cookie, campaignId);
      elsewhere = await server.connectAndAuth(cookie, elsewhereId);
    });
    afterEach(() => {
      second.disconnect();
      elsewhere.disconnect();
    });
    afterAll(async () => {
      await cleanupCampaigns([elsewhereId]);
      await cleanupUsers([secondId]);
    });

    it("tells every GM of the campaign, and none of another campaign's connections, the same person's included", async () => {
      await holds(preparedId, tokenOf('ash'));
      const [ofSecond, ofElsewhere] = [second, elsewhere].map(everythingSentTo);
      const { toGm } = await sentWhile(async () => {
        ok(await rest.put(`${maps(preparedId)}/tokens/ash`).send({ name: 'Ash the Tall' }));
        ok(await rest.put(maps(preparedId)).send({ name: `Prepared ${randomUUID().slice(0, 4)}` }));
      });
      expect(toGm.map(([event]) => event).sort()).toEqual(['map:settings:updated', 'token:appeared']);
      expect(ofSecond()).toEqual(toGm);
      expect(ofElsewhere()).toEqual([]);
    });

    it('tells a GM nothing who was made a player after the change was saved and before it was announced', async () => {
      await holds(preparedId, tokenOf('ash'));
      const ofSecond = everythingSentTo(second);
      const { toGm } = await sentWhile(async () => {
        ok(await rest.put(`${maps(preparedId)}/tokens/ash`).send({ name: 'Ash the Tall' }));
        expect(await applyRoleToLiveSockets(secondId, campaignId, 'PLAYER')).toBe(1);
      });
      expect(toGm.map(([event]) => event)).toEqual(['token:appeared']);
      expect(ofSecond()).toEqual([]);
    });
  });

  it.each([
    ['to the table', () => [preparedId, shownId], 'token:disappeared'],
    ['from the table', () => [shownId, preparedId], 'token:appeared'],
  ] as const)("tells the GM's pages what a token sent %s changed on the prepared map, and players only of the table's", async (_what, ends, event) => {
    const [from, to] = ends();
    await holds(from, tokenOf('ash'));
    const { toGm, toPlayer } = await sentWhile(async () => {
      ok(await rest.post(`${maps(from)}/tokens/move`).send({ tokenIds: ['ash'], targetMapId: to }));
    });
    const data = event === 'token:appeared' ? { token: tokenOf('ash'), mapId: preparedId } : { tokenId: 'ash', mapId: preparedId };
    expect(toGm.filter(([name]) => name !== 'map.changed')).toEqual([[event, data]]);
    expect(toPlayer.map(([name]) => name)).toEqual(['map.changed']);
  });

  it.each([
    ['its size', { width: 7, height: 5, gridSize: 60 }],
    ['its type', { gridType: 'none' }],
    ['its picture and how that lies under the grid', { imageUrl: `/api/assets/maps/${randomUUID()}`, imageCellSize: 70.4, imageOffsetX: 26, imageOffsetY: 10.5 }],
    ['its scale', { distancePerCell: 1.5, distanceUnit: 'm' }],
    ['its name', { name: 'Prepared, renamed' }],
  ])("sends the GM's pages a change of %s, with everything the map is drawn from, and players nothing", async (_what, body) => {
    const { toGm, toPlayer } = await sentWhile(async () => { ok(await rest.put(maps(preparedId)).send(body)); });
    const row = await prisma.map.findUniqueOrThrow({ where: { id: preparedId } });
    expect(row).toMatchObject(body);
    const { name, imageUrl, baseLayerUrl, spiritLayerUrl, width, height, gridSize, gridType, distanceUnit, distancePerCell, feetPerSquare, diagonalRule } = row;
    const { imageCellSize, imageOffsetX, imageOffsetY } = row;
    const { lightingEnabled, fogEnabled, globalIllumination, explorationEnabled } = row;
    expect(toGm.filter(([event]) => event === 'map:settings:updated')).toEqual([['map:settings:updated', {
      mapId: preparedId, lightingEnabled, fogEnabled, globalIllumination, explorationEnabled,
      name, imageUrl, baseLayerUrl, spiritLayerUrl, width, height, gridSize, imageCellSize, imageOffsetX, imageOffsetY,
      gridType, distanceUnit, distancePerCell, feetPerSquare, diagonalRule, updatedAt: row.updatedAt.toISOString(),
    }]]);
    expect(toGm.map(([event]) => event)).not.toContain('map.changed');
    expect(toPlayer).toEqual([]);
  });

  it('sends nothing for an edit that changes nothing', async () => {
    const { name, width } = await prisma.map.findUniqueOrThrow({ where: { id: preparedId } });
    const { toGm, toPlayer } = await sentWhile(async () => { ok(await rest.put(maps(preparedId)).send({ name, width })); });
    expect([toGm, toPlayer]).toEqual([[], []]);
  });

  it("sends the four flags, the time of the change to the GM, and no more for the map the table is on, whose map.changed carries the rest", async () => {
    const { toGm, toPlayer } = await sentWhile(async () => { ok(await rest.put(maps(shownId)).send({ fogEnabled: true, name: 'Shown, renamed' })); });
    for (const [sent, when] of [[toGm, ['updatedAt']], [toPlayer, []]] as const) {
      const flags = sent.filter(([event]) => event === 'map:settings:updated').map(([, data]) => Object.keys(data as object).sort());
      expect(flags).toEqual([['explorationEnabled', 'fogEnabled', 'globalIllumination', 'lightingEnabled', 'mapId', ...when]]);
      expect(sent.map(([event]) => event)).toContain('map.changed');
    }
  });

  // A change is announced a moment after it is saved. One made meanwhile may
  // be announced first, and its news must be the last a page is sent.
  describe('announced after a later change of the same thing', () => {
    /** Hold the next news of a map at the read of what it sends, which it makes in the map's turn. */
    function holdNextMapAnnouncement(): { there: Promise<void>; letGo: () => void } {
      const read = appPrisma.map.findUnique.bind(appPrisma.map);
      let reached!: () => void;
      const there = new Promise<void>((resolve) => { reached = resolve; });
      let letGo!: () => void;
      const until = new Promise<void>((resolve) => { letGo = resolve; });
      let held = false;
      jest.spyOn(appPrisma.map, 'findUnique').mockImplementation(((args: Parameters<typeof read>[0]) => {
        if (held || !args.include?.campaign) return read(args);
        held = true;
        reached();
        return until.then(() => read(args));
      }) as never);
      return { there, letGo };
    }
    afterEach(() => { jest.restoreAllMocks(); });

    it("leaves the GM's pages with a token as the later change has it", async () => {
      await holds(preparedId, tokenOf('ash'));
      const { toGm } = await sentWhile(async () => {
        ok(await rest.put(`${maps(preparedId)}/tokens/ash`).send({ name: 'First' }));
        const held = holdNextMapAnnouncement();
        await held.there;
        const later = rest.put(`${maps(preparedId)}/tokens/ash`).send({ name: 'Second' }).then(ok);
        await atAStandstill();
        held.letGo();
        await later;
      });
      const names = toGm.map(([, data]) => (data as { token: { name: string } }).token.name);
      expect(names.length).toBeGreaterThan(0);
      expect(names[names.length - 1]).toBe('Second');
    });

    it("leaves the GM's pages without a token the later change deleted", async () => {
      await holds(preparedId, tokenOf('ash'));
      const { toGm } = await sentWhile(async () => {
        ok(await rest.put(`${maps(preparedId)}/tokens/ash`).send({ name: 'First' }));
        const held = holdNextMapAnnouncement();
        await held.there;
        const later = rest.delete(`${maps(preparedId)}/tokens/ash`).then(ok);
        await atAStandstill();
        held.letGo();
        await later;
      });
      expect(toGm[toGm.length - 1]).toEqual(['token:disappeared', { tokenId: 'ash', mapId: preparedId }]);
    });

    it("leaves the GM's pages with a token where it was moved after the map was made smaller", async () => {
      await prisma.map.update({ where: { id: otherId }, data: { width: 9, height: 9 } });
      await holds(otherId, { ...tokenOf('ash'), position: { x: 8, y: 8 } });
      const { toGm } = await sentWhile(async () => {
        const held = holdNextMapAnnouncement();
        const smaller = rest.put(maps(otherId)).send({ width: 4, height: 4 }).then(ok);
        await held.there;
        const moved = rest.put(`${maps(otherId)}/tokens/ash`).send({ position: { x: 0, y: 1 } }).then(ok);
        await atAStandstill();
        held.letGo();
        await Promise.all([smaller, moved]);
      });
      const places = toGm.flatMap(([event, data]) => {
        if (event === 'token.moved') { const { x, y } = data as { x: number; y: number }; return [{ x, y }]; }
        return event === 'token:appeared' ? [(data as { token: { position: { x: number; y: number } } }).token.position] : [];
      });
      expect(places[places.length - 1]).toEqual({ x: 0, y: 1 });
    });

    it("leaves the GM's pages with the settings the later change saved", async () => {
      const { toGm } = await sentWhile(async () => {
        const held = holdNextMapAnnouncement();
        const first = rest.put(maps(preparedId)).send({ name: 'Named first' }).then(ok);
        await held.there;
        const second = rest.put(maps(preparedId)).send({ name: 'Named second' }).then(ok);
        await atAStandstill();
        held.letGo();
        await Promise.all([first, second]);
      });
      const names = toGm.filter(([event]) => event === 'map:settings:updated').map(([, data]) => (data as { name: string }).name);
      expect(names[names.length - 1]).toBe('Named second');
    });
  });

  // The change is announced a moment after it is saved, and the table may
  // come to the map in that moment.
  it('sends players the map alone when the table comes to it before the change is announced', async () => {
    await holds(preparedId, tokenOf('ash'), { ...tokenOf('birch'), visible: false });
    const { toPlayer } = await sentWhile(async () => {
      await Promise.all([
        rest.put(`${maps(preparedId)}/tokens/birch`).send({ name: 'Birch, waiting' }).then(ok),
        rest.put(maps(preparedId)).send({ gridSize: 70 }).then(ok),
        rest.put(`${maps(preparedId)}/set-current`).then(ok),
      ]);
    });
    const names = toPlayer.map(([event]) => event);
    expect(names).toContain('map.changed');
    for (const event of ['token:appeared', 'token:disappeared', 'token.moved', 'map:settings:updated']) expect(names).not.toContain(event);
    expect(JSON.stringify(toPlayer)).not.toContain('Birch');
  });
});
