/**
 * A change of a map over REST is judged by the role its sender has when it is
 * made, as one over the socket is
 * (websocket/__tests__/demotedWhileWaiting.integration.test.ts): a GM who
 * handed the seat over while their request waited for the map still made it.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { backgroundWork } from '../../utils/backgroundWork';
import { WAITING_TRANSACTION } from '../../services/changeThatWaits';
import { NOT_MADE } from '../../utils/refused';
import { MAP_TURN_LIMITS, tellInMapTurn, writersWaitingFor } from '../../utils/mapTokens';
import { askedWhileHeld } from '../../__tests__/helpers/lockWaits';
import { NOT_SIGNED_IN, signedIn } from '../../__tests__/helpers/signedIn';
import { createWsTestServer, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { toJson } from '../../utils/prisma-json';
import { SIGN_IN_ASKED } from '../../services/signedIn';

jest.setTimeout(20000);

const app = createTestApp();
type Agent = ReturnType<typeof request.agent>;
/** A session step that is made is told to the table, which has to be there. */
let table: WsTestServer;
let sender: Agent;
let player: Agent;
let gmEmail: string;
let gmId: string;
let playerId: string;
let campaignId: string;
let mapId: string;
let otherMapId: string;

const WALL = { id: randomUUID(), x1: 100, y1: 100, x2: 200, y2: 100, type: 'wall' };
const LIGHT = { id: randomUUID(), x: 100, y: 100, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true };
const token = (controlledBy: string | null) => ({
  id: randomUUID(), name: 'Rook', position: { x: 2, y: 2 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy, notes: 'keeps a ledger',
});
let ROOK: ReturnType<typeof token>;
let HELD: ReturnType<typeof token>;

beforeAll(async () => {
  const stamp = Date.now();
  const [gm, member] = [
    await createTestUser({ email: `rest-demoted-gm-${stamp}@test.cozyvtt.local`, displayName: 'GM' }),
    await createTestUser({ email: `rest-demoted-player-${stamp}@test.cozyvtt.local`, displayName: 'Player' }),
  ];
  [gmEmail, gmId, playerId] = [gm.email, gm.id, member.id];
  campaignId = (await createTestCampaign(gmId, { name: `REST demoted ${stamp}` })).id;
  await prisma.campaignMembership.createMany({
    data: [{ userId: gmId, campaignId, role: 'GM', characterIds: [] }, { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] }],
  });
  [sender, player] = [(await signedIn(app, gm.email)).agent, (await signedIn(app, member.email)).agent];
  [ROOK, HELD] = [token(null), token(gmId)];
  table = await createWsTestServer();
});

beforeEach(async () => {
  const made = async (name: string, tokens: object[]) => (await prisma.map.create({
    data: {
      campaignId, name, imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: toJson(tokens), annotations: [],
      fogEnabled: true, wallSegments: toJson([WALL]), lights: toJson([LIGHT]),
    },
  })).id;
  [mapId, otherMapId] = [await made('Demoted', [ROOK, HELD]), await made('Other', [])];
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId, status: 'ACTIVE', name: 'REST demoted', vibeSettings: {} } });
});

afterEach(async () => {
  jest.restoreAllMocks();
  await backgroundWork.finished();
  await become('GM');
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId } });
});

afterAll(async () => {
  await table.close();
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

const membership = () => ({ userId_campaignId: { userId: gmId, campaignId } });
async function become(role: 'GM' | 'PLAYER' | 'SPECTATOR' | null): Promise<void> {
  if (role === null) await prisma.campaignMembership.delete({ where: membership() });
  else await prisma.campaignMembership.upsert({ where: membership(), update: { role }, create: { userId: gmId, campaignId, role, characterIds: [] } });
}

type Request = [method: 'post' | 'put' | 'patch' | 'delete', path: string, body: () => object];
async function answerOf(agent: Agent, [method, path, body]: Request): Promise<{ status: number; body: unknown }> {
  const { status, body: answer } = await agent[method](`/api/campaigns/${campaignId}/maps/${mapId}${path}`).send(body()).timeout(8000);
  return { status, body: answer as unknown };
}

/** Send a request as the GM, and take the seat away while it waits for the map. */
const answerWhenDemoted = (asked: Request, role: 'PLAYER' | 'SPECTATOR' | null = 'PLAYER') => answerWhile(sender, asked, () => become(role));

/** Send a request, and make a change once it waits for the map. */
async function answerWhile(agent: Agent, asked: Request, meanwhile: () => Promise<unknown>) {
  let letGo!: () => void;
  const free = new Promise<void>((resolve) => { letGo = resolve; });
  let holding!: Promise<void>;
  await new Promise<void>((resolve) => { holding = tellInMapTurn(mapId, { campaignId, tell: () => { resolve(); return free; }, missed: () => undefined }); });
  try {
    const answer = answerOf(agent, asked);
    for (let tries = 0; writersWaitingFor(mapId) === 0; tries += 1) {
      if (tries > 300) throw new Error('the request never reached the line of its map');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await meanwhile();
    letGo();
    return await answer;
  } finally {
    letGo();
    await holding;
  }
}

const everything = async () => (await prisma.map.findMany({ where: { campaignId }, orderBy: [{ name: 'asc' }, { id: 'asc' }] }))
  .map(({ updatedAt: _updatedAt, ...map }) => map);

const GM_REQUESTS: Request[] = [
  ['put', '', () => ({ name: 'Renamed' })],
  ['post', '/tokens', () => ({ name: 'Pawn', position: { x: 1, y: 1 } })],
  ['post', '/tokens/move', () => ({ tokenIds: [ROOK.id], targetMapId: otherMapId })],
  ['put', '/walls', () => ({ segments: [] })],
  ['post', '/walls', () => ({ ...WALL, id: randomUUID() })],
  ['post', '/walls/batch', () => ({ segments: [{ ...WALL, id: randomUUID() }] })],
  ['patch', `/walls/${WALL.id}`, () => ({ type: 'door-open' })],
  ['delete', `/walls/${WALL.id}`, () => ({})],
  ['put', '/lights', () => ({ lights: [] })],
  ['post', '/lights', () => ({ ...LIGHT, id: randomUUID() })],
  ['patch', `/lights/${LIGHT.id}`, () => ({ enabled: false })],
  ['delete', `/lights/${LIGHT.id}`, () => ({})],
  ['post', '/fog/operation', () => ({ op: 'reveal_all' })],
  ['put', '/lighting', () => ({ enabled: true })],
];

it.each(GM_REQUESTS)('%s maps/:id%s ends as a player’s once its sender is no longer the GM', async (...asked) => {
  const before = await everything();
  const answer = await answerWhenDemoted(asked);
  expect(answer).toEqual(await answerOf(player, asked));
  expect(answer.status).toBe(403);
  await backgroundWork.finished();
  expect(await everything()).toEqual(before);
});

it('refuses the delete of a token, and one from someone who has left, as it refuses them any day', async () => {
  const [before, asked]: [unknown, Request] = [await everything(), ['delete', `/tokens/${ROOK.id}`, () => ({})]];
  expect(await answerWhenDemoted(asked)).toEqual(await answerOf(player, asked));
  await become('GM');
  expect(await answerWhenDemoted(asked, null)).toEqual(await answerOf(sender, asked));
  expect(await everything()).toEqual(before);
});

it.each<Request>([
  ...GM_REQUESTS,
  ['put', '/tokens/:rook', () => ({ name: 'Renamed' })],
  ['delete', '/tokens/:rook', () => ({})],
])('%s maps/:id%s says so, and changes nothing, where somebody has the map for as long as it may wait', async (method, path, body) => {
  const before = await everything();
  const limit = jest.replaceProperty(MAP_TURN_LIMITS, 'waitMs', 60);
  try {
    const { status, body: answer } = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Map" WHERE id = ${mapId} FOR UPDATE`;
      return answerOf(sender, [method, path.replace(':rook', ROOK.id), body]);
    }, { timeout: 10_000 });
    expect({ status, body: answer }).toEqual({ status: 503, body: { error: 'Service Unavailable', message: NOT_MADE.tooLong } });
  } finally {
    limit.restore();
  }
  await backgroundWork.finished();
  expect(await everything()).toEqual(before);
});

describe('an edit of a token', () => {
  const edit = (held: { id: string }, body: object): Request => ['put', `/tokens/${held.id}`, () => body];

  it.each<[string, () => Request, 'PLAYER' | 'SPECTATOR' | null, fogEnabled: boolean, status: number]>([
    ['of a field that is the GM’s', () => edit(HELD, { name: 'Renamed' }), 'PLAYER', false, 403],
    ['of a token that is not theirs', () => edit(ROOK, { position: { x: 5, y: 5 } }), 'PLAYER', false, 403],
    ['of their own, by one who only watches now', () => edit(HELD, { position: { x: 5, y: 5 } }), 'SPECTATOR', false, 403],
    ['by one who has left', () => edit(HELD, { position: { x: 5, y: 5 } }), null, false, 403],
    ['of a token under the fog, which a player is not sent,', () => edit(ROOK, { position: { x: 5, y: 5 } }), 'PLAYER', true, 404],
    ['of their own under it, by one who only watches now,', () => edit(HELD, { position: { x: 5, y: 5 } }), 'SPECTATOR', true, 404],
  ])('%s is refused', async (_what, asked, role, fogEnabled, status) => {
    await prisma.map.update({ where: { id: mapId }, data: { fogEnabled } });
    const before = await everything();
    const answer = await answerWhenDemoted(asked(), role);
    expect(answer).toEqual(await answerOf(sender, asked()));
    expect(answer.status).toBe(status);
    expect(await everything()).toEqual(before);
  });

  it('that a player may make is made, and answered as a player is', async () => {
    const answer = await answerWhenDemoted(edit(HELD, { position: { x: 5, y: 5 } }));
    expect(answer.status).toBe(200);
    expect(JSON.stringify(answer.body)).not.toContain('ledger');
    expect(JSON.stringify((await everything())[0].tokens)).toContain('"x":5');
  });

  const givenTo = (controlledBy: string, over: Prisma.MapUpdateInput = {}) => prisma.map.update({ where: { id: mapId }, data: { ...over, tokens: toJson([{ ...HELD, controlledBy }]) } });

  it.each<[string, () => Promise<unknown>, { status: number; message: string }]>([
    ['given to someone else', () => givenTo(gmId, { fogEnabled: false }), { status: 403, message: 'You can only update tokens you control' }],
    // Not theirs any more, it is one they are not sent, and is not said to be there.
    ['given to someone else under the fog', () => givenTo(gmId), { status: 404, message: 'Token not found on this map' }],
    ['of a session paused', () => prisma.campaign.update({ where: { id: campaignId }, data: { status: 'PAUSED' } }), { status: 403, message: 'paused' }],
    ['on a map the table has left', () => prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: otherMapId } }), { status: 404, message: 'Map not found' }],
  ])('%s while a player’s waited is refused', async (_what, meanwhile, { status, message }) => {
    await givenTo(playerId);
    const answer = await answerWhile(player, edit(HELD, { position: { x: 5, y: 5 } }), meanwhile);
    expect({ status: answer.status, says: JSON.stringify(answer.body) }).toEqual({ status, says: expect.stringContaining(message) as unknown });
    expect(JSON.stringify((await everything())[0].tokens)).not.toContain('"x":5');
  });

  it('waits for the session to go on again', async () => {
    await prisma.campaign.update({ where: { id: campaignId }, data: { status: 'PAUSED' } });
    const asked = edit(HELD, { position: { x: 5, y: 5 } });
    expect(await answerWhenDemoted(asked)).toEqual(await answerOf(sender, asked));
  });
});

/** Hold the rows `lock` takes, send a request as the GM, and take the seat away while the request waits for them. */
async function answerWhenDemotedAtRow(asked: () => request.Test, lock: (tx: Prisma.TransactionClient) => Promise<unknown>, role: 'PLAYER' | null = 'PLAYER') {
  const { status, body } = await askedWhileHeld(prisma, { lock, ask: () => asked().timeout(12_000), meanwhile: () => become(role) });
  return { status, body: body as unknown };
}

describe('a change that waits for the campaign', () => {
  const campaignHeld = (tx: Prisma.TransactionClient) => tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${campaignId} FOR UPDATE`;
  const at = (path: string) => `/api/campaigns/${campaignId}${path}`;
  let sessionId: string;
  let imageId: string;

  beforeEach(async () => {
    sessionId = (await prisma.session.create({ data: { campaignId, sessionNumber: 1 } })).id;
    imageId = (await prisma.asset.create({
      data: { type: 'MAP', scope: 'CAMPAIGN', campaignId, uploadedById: gmId, filename: 'm.png', originalName: 'm.png', mimeType: 'image/png', fileSize: 1, filePath: 'uploads/none.png', name: 'Picture', tags: [] },
    })).id;
  });
  afterEach(async () => {
    await prisma.session.deleteMany({ where: { campaignId } });
    await prisma.asset.deleteMany({ where: { campaignId } });
    await prisma.message.deleteMany({ where: { campaignId } });
  });

  const stored = async () => {
    const { updatedAt: _updatedAt, ...campaign } = await prisma.campaign.findUniqueOrThrow({
      where: { id: campaignId },
      include: {
        sessions: { orderBy: { id: 'asc' } }, messages: { orderBy: { id: 'asc' } },
        assets: { select: { id: true }, orderBy: { id: 'asc' } }, maps: { select: { id: true, name: true }, orderBy: { id: 'asc' } },
      },
    });
    return campaign;
  };

  const UVTT = Buffer.from(JSON.stringify({
    format: 0.3, resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 1, y: 1 }, pixels_per_grid: 70 }, line_of_sight: [], portals: [], lights: [],
    image: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  }));

  const CHANGES: [what: string, asked: (agent: Agent) => request.Test, status?: 'PAUSED' | 'INACTIVE'][] = [
    ['switching the table to a map', (agent) => agent.put(at(`/maps/${otherMapId}/set-current`)).send({})],
    ['deleting a map', (agent) => agent.delete(at(`/maps/${otherMapId}`))],
    ['making a map', (agent) => agent.post(at('/maps')).send({ name: 'Made', imageUrl: imageId, width: 10, height: 10 })],
    ['importing a map', (agent) => agent.post(at('/maps/import-uvtt')).attach('file', UVTT, 'imported.uvtt')],
    ['naming the campaign', (agent) => agent.put(at('')).send({ name: 'Renamed' })],
    ['setting its status', (agent) => agent.put(at('')).send({ status: 'COMPLETED' }), 'PAUSED'],
    ['its vibe periods', (agent) => agent.put(at('/vibe')).send({ vibeSettings: { enabled: true, periods: [{ name: 'dusk', hue: '#AA5500', filter: 'brightness(0.9)', audio: null }] } })],
    ['starting a session', (agent) => agent.post(at('/sessions')).send({}), 'INACTIVE'],
    ['pausing a session', (agent) => agent.put(at(`/sessions/${sessionId}/pause`)).send({})],
    ['ending a session', (agent) => agent.put(at(`/sessions/${sessionId}/end`)).send({})],
    ['resuming a session', (agent) => agent.put(at('/resume')).send({}), 'PAUSED'],
  ];

  /** The campaign as the change needs it: a status is set, and a session started, with none open. */
  async function madeReady(what: string, status: 'PAUSED' | 'INACTIVE' | undefined): Promise<void> {
    if (what === 'setting its status' || status === 'INACTIVE') await prisma.session.update({ where: { id: sessionId }, data: { endedAt: new Date() } });
    if (status) await prisma.campaign.update({ where: { id: campaignId }, data: { status } });
  }

  it.each(CHANGES)('%s ends as a player’s once its sender is no longer the GM', async (...[what, asked, status]) => {
    await madeReady(what, status);
    const before = await stored();
    const answer = await answerWhenDemotedAtRow(() => asked(sender), campaignHeld);
    const { status: playersStatus, body } = await asked(player);
    expect(answer).toEqual({ status: playersStatus, body: body as unknown });
    expect(answer.status).toBe(403);
    expect(await stored()).toEqual(before);
  });

  it.each(CHANGES)('%s says so, and changes nothing, where somebody has the campaign for as long as it may wait', async (...[what, asked, status]) => {
    await madeReady(what, status);
    const before = await stored();
    const limit = jest.replaceProperty(WAITING_TRANSACTION, 'timeout', 60);
    try {
      const { status: answered, body } = await prisma.$transaction(async (tx) => {
        await campaignHeld(tx);
        return asked(sender).timeout(8_000);
      }, { timeout: 10_000 });
      expect({ status: answered, body: body as unknown }).toEqual({ status: 503, body: { error: 'Service Unavailable', message: NOT_MADE.tooLong } });
    } finally {
      limit.restore();
    }
    expect(await stored()).toEqual(before);
  });

  const recap = (tx: Prisma.TransactionClient) => tx.$queryRaw`SELECT id FROM "Session" WHERE id = ${sessionId} FOR UPDATE`;
  const WAITED: [what: string, asked: (agent: Agent) => request.Test, status: 'PAUSED' | 'INACTIVE' | undefined, lock: typeof recap][] = [
    ...CHANGES.map(([what, asked, status]): (typeof WAITED)[number] => [what, asked, status, campaignHeld]),
    ['a session’s recap', (agent) => agent.put(at(`/sessions/${sessionId}/notes`)).send({ notes: 'The mill burnt down.' }), undefined, recap],
  ];

  it.each(WAITED)('%s is not done for one who signed out while it waited', async (what, asked, status, lock) => {
    jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0);
    await madeReady(what, status);
    const { agent, signOut } = await signedIn(app, gmEmail);
    const before = await stored();
    const answer = await askedWhileHeld(prisma, { lock, ask: () => asked(agent).timeout(12_000), meanwhile: signOut });
    expect({ status: answer.status, body: answer.body as unknown }).toEqual(NOT_SIGNED_IN);
    expect(await stored()).toEqual(before);
  });

  it.each(WAITED)('%s is done for one who is signed in still', async (what, asked, status, lock) => {
    jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0);
    await madeReady(what, status);
    const before = await stored();
    const answer = await askedWhileHeld(prisma, { lock, ask: () => asked(sender).timeout(12_000), meanwhile: async () => undefined });
    expect({ what, status: answer.status }).toEqual({ what, status: [200, 201].includes(answer.status) ? answer.status : 'done' });
    expect(await stored()).not.toEqual(before);
  });
  it('is refused to a GM who has been taken out as it is to anyone outside', async () => {
    const asked = (agent: Agent) => agent.put(at('')).send({ name: 'Renamed' });
    const answer = await answerWhenDemotedAtRow(() => asked(sender), campaignHeld, null);
    const { status, body } = await asked(sender);
    expect(answer).toEqual({ status, body: body as unknown });
  });

  it('ends the same way for a session’s recap, which waits for the session', async () => {
    const answer = await answerWhenDemotedAtRow(
      () => sender.put(at(`/sessions/${sessionId}/notes`)).send({ notes: 'The mill burnt down.' }),
      recap,
    );
    expect(answer.status).toBe(403);
    expect((await stored()).sessions[0].notes).toBeNull();
  });

  it('writes the recap of a GM who is one still, however long the session was held', async () => {
    // Longer than the five seconds a transaction is given by default: the change was a single statement once, which waited.
    const { status } = await askedWhileHeld(prisma, {
      lock: recap,
      ask: () => sender.put(at(`/sessions/${sessionId}/notes`)).send({ notes: 'The mill burnt down.' }).timeout(12_000),
      meanwhile: () => new Promise((resolve) => { setTimeout(resolve, 5_500); }),
    });
    expect(status).toBe(200);
    expect((await stored()).sessions[0].notes).toBe('The mill burnt down.');
  });

  it('ends the same way for the deletion of a map, which waits for a change of it', async () => {
    const answer = await answerWhenDemotedAtRow(() => sender.delete(at(`/maps/${otherMapId}`)), (tx) => tx.$queryRaw`SELECT id FROM "Map" WHERE id = ${otherMapId} FOR UPDATE`);
    expect(answer.status).toBe(403);
    expect(await prisma.map.count({ where: { id: otherMapId } })).toBe(1);
  });
});
