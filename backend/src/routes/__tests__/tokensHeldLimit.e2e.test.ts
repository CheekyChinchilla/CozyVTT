/**
 * The tokens of one map hold only so much together (utils/tokensHeld.ts).
 *
 * A stat block is held to 64 KB and a map to 1,000 tokens, and a map with as
 * many as it may have, each with the longest, came to more than a hundred
 * megabytes that every write of a token, every drag and every fetch of the map
 * read whole. A map stored with more from before keeps it: it opens, and
 * whatever does not make it larger is still saved.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import { randomUUID } from 'crypto';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createWsTestServer, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { bytesOnceStored } from '../../utils/bytesHeld';
import { readTokens, toJson } from '../../utils/prisma-json';
import { MAX_TOKENS_BYTES, TOKENS_TOO_LARGE_MESSAGE, tokensThatFit } from '../../utils/tokensHeld';

const app = createTestApp();
let server: WsTestServer;
let gmId: string;
let campaignId: string;
let gm: ReturnType<typeof request.agent>;

/** The longest notes a token may have, which come to 10,000 bytes. */
const LONGEST_NOTES = 'w'.repeat(5000);
const abilities = { str: 10, dex: 14, con: 10, int: 10, wis: 14, cha: 10 };
/** A stat block of so many thousand characters. */
const statBlock = (thousands: number) => ({
  traits: Array.from({ length: thousands }, (_, i) => ({ name: `Rooted ${i}`, description: 'x'.repeat(1000) })), ac: 12, speed: '30 ft.', abilities,
});

/** A token as the routes store one, with notes of so many characters. */
const token = (i: number, over: Record<string, unknown> = {}) => ({
  id: randomUUID(), characterId: null, name: `Reed ${i}`, imageUrl: '', position: { x: i % 20, y: Math.floor(i / 20) % 20 },
  size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: 'npc', disposition: null, hp: { current: 7, max: 7, temp: 0 }, showHpBar: false, notes: LONGEST_NOTES, initiative: null, sightRadius: 0,
  displayMode: 'pog', statBlock: null as ReturnType<typeof statBlock> | null, creatureTemplateId: null, obscured: false, ...over,
});
type StoredToken = ReturnType<typeof token>;
const LIST = Array.from({ length: 460 }, (_, i) => token(i));
/** As many of these as a map can hold, and more than that. */
const full = () => LIST.slice(0, tokensThatFit(LIST));
const over = () => LIST;

async function mapWith(tokens: readonly StoredToken[]): Promise<string> {
  const { id } = await prisma.map.create({
    data: {
      campaignId, name: `Holds ${tokens.length}`, imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x',
      width: 20, height: 20, gridSize: 50, tokens: toJson(tokens), annotations: [],
    },
  });
  return id;
}
const stored = async (mapId: string) => (await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } })).tokens;
const countOf = async (mapId: string) => readTokens(await stored(mapId)).length;
const tokenOf = async (mapId: string, id: string) => readTokens(await stored(mapId)).find((t) => t.id === id);

const at = (mapId: string) => `/api/campaigns/${campaignId}/maps/${mapId}`;
const add = (mapId: string, body: Record<string, unknown> = {}) =>
  gm.post(`${at(mapId)}/tokens`).send({ name: 'Reed', position: { x: 1, y: 1 }, notes: LONGEST_NOTES, ...body });
const change = (mapId: string, id: string, body: Record<string, unknown>) => gm.put(`${at(mapId)}/tokens/${id}`).send(body);
const move = (from: string, to: string, ids: string[]) => gm.post(`${at(from)}/tokens/move`).send({ tokenIds: ids, targetMapId: to });

const REFUSED = { error: 'Limit Exceeded', message: TOKENS_TOO_LARGE_MESSAGE };

beforeAll(async () => {
  const stamp = Date.now();
  const user = await createTestUser({ email: `tokensheld-${stamp}@test.cozyvtt.local` });
  gmId = user.id;
  campaignId = (await createTestCampaign(gmId, { name: `Tokens held ${stamp}` })).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
  gm = request.agent(app);
  expect((await gm.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  server = await createWsTestServer();
});

afterEach(() => prisma.map.deleteMany({ where: { campaignId } }));

afterAll(async () => {
  await server.close();
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
});

describe('a map whose tokens hold as much as they may together', () => {
  it('takes no more of them, however far from a thousand it is', async () => {
    const mapId = await mapWith(full());

    const res = await add(mapId);

    expect([res.status, res.body]).toEqual([400, REFUSED]);
    expect(await countOf(mapId)).toBe(full().length);
  });

  it('takes one of two added at once where there is room for one', async () => {
    const mapId = await mapWith(full().slice(0, -1));

    const answers = await Promise.all([add(mapId), add(mapId)]);

    expect(answers.map(({ status }) => status).sort()).toEqual([201, 400]);
    expect(bytesOnceStored(await stored(mapId))).toBeLessThanOrEqual(MAX_TOKENS_BYTES);
  });

  it('takes no longer stat block for one of them, and a change that adds nothing', async () => {
    const tokens = full();
    const mapId = await mapWith(tokens);
    const [{ id }] = tokens;

    const res = await change(mapId, id, { statBlock: statBlock(10) });

    expect([res.status, res.body]).toEqual([400, REFUSED]);
    expect((await tokenOf(mapId, id))?.statBlock).toBeNull();
    expect((await change(mapId, id, { hp: { current: 3, max: 7, temp: 0 }, rotation: 47.5, visible: false })).status).toBe(200);
  });

  it('takes none from another map, which keeps them', async () => {
    const tokens = [token(1), token(2)];
    const source = await mapWith(tokens);
    const target = await mapWith(full());

    const res = await move(source, target, tokens.map(({ id }) => id));

    expect([res.status, res.body]).toEqual([400, REFUSED]);
    expect([await countOf(source), await countOf(target)]).toEqual([2, full().length]);
  });
});

describe('a map stored with more than its tokens may hold together', () => {
  it('opens with all of them', async () => {
    const mapId = await mapWith(over());

    const res = await gm.get(at(mapId));

    expect(res.status).toBe(200);
    expect(res.body.map.tokens).toHaveLength(over().length);
  });

  it('takes what makes it no larger', async () => {
    const [plain, long] = [over()[0], { ...over()[1], statBlock: statBlock(10) }];
    const mapId = await mapWith([plain, long, ...over().slice(2)]);

    expect((await change(mapId, plain.id, { position: { x: 4, y: 9 }, rotation: 12.5, hp: { current: 2, max: 7, temp: 1 }, initiative: 14 })).status).toBe(200);
    expect((await change(mapId, plain.id, { notes: 'Gone to seed' })).status).toBe(200);
    // Shorter, and with its keys in another order than the database keeps them in.
    const { traits, ...rest } = statBlock(9);
    expect((await change(mapId, long.id, { statBlock: { ...rest, traits } })).status).toBe(200);
    expect((await gm.delete(`${at(mapId)}/tokens/${over()[2].id}`)).status).toBe(200);

    expect(await tokenOf(mapId, plain.id)).toMatchObject({ position: { x: 4, y: 9 }, rotation: 12.5, notes: 'Gone to seed', initiative: 14 });
    expect(await countOf(mapId)).toBe(over().length - 1);
  });

  it('takes nothing that makes it larger', async () => {
    const mapId = await mapWith([token(0, { notes: '' }), ...over().slice(1)]);
    const [{ id }] = readTokens(await stored(mapId));

    expect((await add(mapId, { notes: '' })).body).toEqual(REFUSED);
    expect((await change(mapId, id, { notes: 'A word' })).body).toEqual(REFUSED);
    expect((await tokenOf(mapId, id))?.notes).toBe('');
  });

  it('gives its tokens to another map', async () => {
    const source = await mapWith(over());
    const target = await mapWith([]);
    const ids = over().slice(0, 100).map(({ id }) => id);

    expect((await move(source, target, ids)).status).toBe(200);
    expect([await countOf(source), await countOf(target)]).toEqual([over().length - 100, 100]);
  });
});
