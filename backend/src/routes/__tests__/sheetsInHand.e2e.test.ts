/**
 * How many whole character sheets, and how much of a library, are in memory at
 * once, however many ask for them.
 *
 * A sheet may be a megabyte, and a handler kept the one it had read while it
 * waited for the database, so some hundred requests for one filled the
 * server's memory. A page of a hundred creatures or token templates was read
 * whole and made into one text.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { askedWhileHeld } from '../../__tests__/helpers/lockWaits';
import { largestAnswerDuring } from '../../__tests__/helpers/statements';
import { REQUEST_WAITS, TOO_MANY } from '../../middleware/oneAfterAnother';
import { NO_TURN } from '../../utils/refused';
import { WAITING_AT_MOST } from '../../utils/turnQueue';
import { inPlaceToRead, piecesWaiting, READING } from '../../utils/longWork';

jest.setTimeout(60000);

/** Text as large as most of what a large row holds here, in characters. */
const LARGE = 'x'.repeat(200_000);
/** More than the small fields asked for come to, and less than one large row. */
const SMALL = 20_000;

const app = createTestApp();
let agent: ReturnType<typeof request.agent>;
let userId: string;
let campaignId: string;
let characterId: string;
let templateId: string;

beforeAll(async () => {
  const user = await createTestUser({ displayName: 'Sheets in hand' });
  userId = user.id;
  agent = request.agent(app);
  await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD }).expect(200);
  campaignId = (await createTestCampaign(userId, { name: 'Sheets in hand' })).id;
  const data = { biography: LARGE };
  characterId = (await prisma.character.create({ data: { userId, campaignId, name: 'Large', data } })).id;
  await prisma.campaignMembership.create({ data: { userId, campaignId, role: 'GM', characterIds: [characterId] } });
  templateId = (await prisma.characterTemplate.create({ data: { createdById: userId, name: 'Large', data } })).id;
  const statBlock = { name: 'x', notes: 'x'.repeat(60_000) };
  // Made in another order than they are listed in.
  for (let i = 29; i >= 0; i -= 1) {
    const name = `Beast ${String(i).padStart(2, '0')}`;
    const creature = await prisma.creatureTemplate.create({ data: { name, campaignId, createdById: userId, statBlock: { ...statBlock, name } } });
    if (i % 2 === 0) await prisma.creatureFavorite.create({ data: { campaignId, userId, creatureId: creature.id } });
    await prisma.tokenTemplate.create({ data: { name, campaignId, createdById: userId, statBlock: { ...statBlock, name }, hp: { current: 1, max: 2 } } });
  }
});

afterAll(async () => {
  await prisma.character.deleteMany({ where: { userId } });
  await prisma.characterTemplate.deleteMany({ where: { createdById: userId } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([userId]);
  await prisma.$disconnect();
});

/** Every place large rows are read in, or `howMany` of them, taken by others until it is let go of. */
async function takeAllPlaces(howMany = READING.inAll): Promise<() => Promise<void>> {
  const letGo: Array<() => void> = [];
  const held: Array<Promise<void>> = [];
  for (let i = 0; i < howMany; i += 1) {
    await new Promise<void>((taken) => {
      held.push(inPlaceToRead(`somebody ${i}`, () => new Promise<void>((done) => { letGo.push(done); taken(); })));
    });
  }
  return async () => {
    for (const done of letGo) done();
    await Promise.all(held);
  };
}

/** Until so many wait for a place. */
async function untilWaiting(howMany: number): Promise<void> {
  for (let i = 0; i < 500 && piecesWaiting() < howMany; i += 1) await new Promise((resolve) => { setTimeout(resolve, 10); });
  expect(piecesWaiting()).toBe(howMany);
}

const ofCharacter = () => `/api/characters/${characterId}`;
const ofTemplate = () => `/api/character-templates/${templateId}`;

describe('a request that has a whole sheet in hand', () => {
  const asks: Array<[string, () => request.Test, number]> = [
    ['a character', () => agent.get(ofCharacter()), 200],
    ['whether a character is as its system has it', () => agent.get(`${ofCharacter()}/validate`), 200],
    ['a character saved', () => agent.put(ofCharacter()).send({ name: 'Renamed' }), 200],
    ['a character taken out of its campaign', () => agent.post(`${ofCharacter()}/assign`).send({ campaignId: null }), 200],
    ['a character put in a campaign', () => agent.post(`${ofCharacter()}/assign`).send({ campaignId }), 200],
    ['a copy of a character', () => agent.post(`${ofCharacter()}/copy`), 201],
    ['a character template', () => agent.get(ofTemplate()), 200],
    ['a character template saved', () => agent.put(ofTemplate()).send({ name: 'Renamed' }), 200],
    ['the roster of a campaign', () => agent.get(`/api/campaigns/${campaignId}/characters`), 200],
  ];

  it.each(asks)('reads nothing large before there is a place for it: %s', async (_what, ask, status) => {
    const letGo = await takeAllPlaces();
    let answered: request.Response | undefined;
    const answer = ask().then((given) => { answered = given; });
    try {
      const { largest } = await largestAnswerDuring(() => untilWaiting(1));
      expect(largest).toBeLessThan(SMALL);
      expect(answered).toBeUndefined();
    } finally {
      await letGo();
    }
    await answer;
    expect(answered?.status).toBe(status);
  });

  it('is told to try again where none came free in time, and nothing is saved', async () => {
    const letGo = await takeAllPlaces();
    const before = REQUEST_WAITS.inAllMs;
    REQUEST_WAITS.inAllMs = 100;
    try {
      const answer = await agent.put(ofCharacter()).send({ name: 'Not saved' });
      expect(answer.status).toBe(NO_TURN.status);
      expect(answer.body).toEqual({ error: NO_TURN.error, message: NO_TURN.message });
    } finally {
      REQUEST_WAITS.inAllMs = before;
      await letGo();
    }
    expect((await prisma.character.findUniqueOrThrow({ where: { id: characterId }, select: { name: true } })).name).not.toBe('Not saved');
  });

  it('is one at a time of one person\'s, and too many at once are refused', async () => {
    const letGo = await takeAllPlaces();
    const answers = Array.from({ length: WAITING_AT_MOST + 5 }, () => agent.get(ofCharacter()).then(({ status, body }) => ({ status, body })));
    try {
      const refused = await Promise.race(answers);
      expect(refused).toMatchObject({ status: 429, body: { message: TOO_MANY.read } });
      await untilWaiting(1);
    } finally {
      await letGo();
    }
    const statuses = (await Promise.all(answers)).map(({ status }) => status).sort();
    expect(statuses).toEqual([...Array(WAITING_AT_MOST + 1).fill(200), ...Array(4).fill(429)]);
  });

  it('has no place while its change waits for a row somebody has, and one again as it is made', async () => {
    const letTwoGo = await takeAllPlaces(READING.inAll - 1);
    let tookLast!: (letGo: () => Promise<void>) => void;
    const last = new Promise<() => Promise<void>>((resolve) => { tookLast = resolve; });
    const saved = askedWhileHeld(prisma, {
      lock: (tx) => tx.$queryRaw`SELECT id FROM "Character" WHERE id = ${characterId} FOR UPDATE`,
      ask: () => agent.put(ofCharacter()).send({ name: 'Saved after a wait' }).then(({ status }) => status),
      meanwhile: async () => { tookLast(await takeAllPlaces(1)); },
    });
    const letLastGo = await last;
    try {
      await untilWaiting(1);
      expect((await prisma.character.findUniqueOrThrow({ where: { id: characterId }, select: { name: true } })).name).not.toBe('Saved after a wait');
    } finally {
      await letLastGo();
      await letTwoGo();
    }
    expect(await saved).toBe(200);
    expect((await prisma.character.findUniqueOrThrow({ where: { id: characterId }, select: { name: true } })).name).toBe('Saved after a wait');
  });

  it('is not held up by a map the same person is loading', async () => {
    const letGo = await takeAllPlaces();
    const map = await prisma.map.create({ data: { campaignId, name: 'Slow', imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: [], annotations: [] } });
    const mapAnswer = agent.get(`/api/campaigns/${campaignId}/maps/${map.id}`).then(({ status }) => status);
    const sheetAnswer = agent.get(ofCharacter()).then(({ status }) => status);
    try {
      // Each for its own place, neither for the other.
      await untilWaiting(2);
    } finally {
      await letGo();
    }
    expect(await sheetAnswer).toBe(200);
    expect(await mapAnswer).toBe(200);
  });
});

describe('a list of creatures or templates', () => {
  /** Less than ten of them, of the thirty there are. */
  const SOME = 600_000;
  const asJson = (rows: unknown): unknown => JSON.parse(JSON.stringify(rows));

  it.each([
    ['creatures', 'creatures', () => prisma.creatureTemplate.findMany({ where: { campaignId }, orderBy: { name: 'asc' }, skip: 3, take: 25 })],
    ['token templates', 'token-templates', () => prisma.tokenTemplate.findMany({ where: { campaignId }, orderBy: { name: 'asc' }, skip: 3, take: 25 })],
  ] as const)('is read some at a time, and is the whole page of %s in order', async (_what, path, stored) => {
    const { result, largest } = await largestAnswerDuring(() => agent.get(`/api/campaigns/${campaignId}/${path}`).query({ limit: 25, offset: 3, search: 'Beast' }).expect(200));
    expect(largest).toBeLessThan(SOME);
    expect(result.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(result.body).toEqual({ [path === 'creatures' ? 'creatures' : 'templates']: asJson(await stored()), total: 30, limit: 25, offset: 3 });
    expect(result.text.startsWith(path === 'creatures' ? '{"creatures":[{"id":' : '{"templates":[{"id":')).toBe(true);
  });

  it('is the same for favourites', async () => {
    const { result, largest } = await largestAnswerDuring(() => agent.get(`/api/campaigns/${campaignId}/creatures/favorites/list`).expect(200));
    expect(largest).toBeLessThan(SOME);
    const names = (result.body.creatures as Array<{ name: string }>).map(({ name }) => name);
    expect(names).toEqual(Array.from({ length: 15 }, (_, i) => `Beast ${String(2 * i).padStart(2, '0')}`));
    expect(result.body.favoriteIds).toEqual((result.body.creatures as Array<{ id: string }>).map(({ id }) => id));
    expect(Object.keys(result.body as object)).toEqual(['favoriteIds', 'creatures']);
  });

  it('is an empty list where there are none', async () => {
    const creatures = await agent.get(`/api/campaigns/${campaignId}/creatures`).query({ search: 'no such beast' }).expect(200);
    expect(creatures.body).toEqual({ creatures: [], total: 0, limit: 50, offset: 0 });
    const templates = await agent.get(`/api/campaigns/${campaignId}/token-templates`).query({ search: 'no such beast' }).expect(200);
    expect(templates.body).toEqual({ templates: [], total: 0, limit: 50, offset: 0 });
  });

  it('is told to try again where no place came free in time', async () => {
    const letGo = await takeAllPlaces();
    const before = REQUEST_WAITS.inAllMs;
    REQUEST_WAITS.inAllMs = 100;
    try {
      await agent.get(`/api/campaigns/${campaignId}/creatures`).expect(NO_TURN.status);
    } finally {
      REQUEST_WAITS.inAllMs = before;
      await letGo();
    }
  });
});
