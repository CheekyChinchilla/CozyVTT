/**
 * What someone who does not run the campaign is answered when they delete a
 * picture of theirs that is in use. It says where the picture is used as far
 * as they may see, and nothing of the rest: the answer is the same, and takes
 * the same reads, whether or not a token they are not sent, a map the GM is
 * preparing or an entry of the GM's library uses the picture too. Who may
 * delete it is as before.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { Client } from 'pg';
import { foggedTable, square, token, type FoggedTable } from '../../__tests__/helpers/foggedTable';
import { prisma } from '../../__tests__/helpers/db';
import { toJson } from '../../utils/prisma-json';

jest.setTimeout(30000);

let table: FoggedTable;
const pictures: string[] = [];
beforeAll(async () => { table = await foggedTable('asset-use'); });
afterEach(async () => {
  await prisma.characterTemplate.deleteMany({ where: { createdById: { in: Object.values(table.ids) } } });
  await prisma.creatureTemplate.deleteMany({ where: { campaignId: table.campaignId } });
  await prisma.tokenTemplate.deleteMany({ where: { campaignId: table.campaignId } });
  await prisma.character.deleteMany({ where: { campaignId: table.campaignId } });
  await prisma.campaign.update({ where: { id: table.campaignId }, data: { vibeSettings: {} } });
  await prisma.map.deleteMany({ where: { campaignId: table.campaignId, id: { not: table.mapId } } });
});
afterAll(async () => {
  await prisma.asset.deleteMany({ where: { id: { in: pictures } } });
  await table?.close();
});

type Scope = 'USER' | 'CAMPAIGN';
/** A picture of the player's. */
async function pictureOfTheirs(scope: Scope): Promise<{ id: string; address: string }> {
  const { id } = await prisma.asset.create({
    data: {
      type: 'TOKEN', scope, campaignId: scope === 'CAMPAIGN' ? table.campaignId : null, uploadedById: table.ids.player,
      filename: `p-${pictures.length}.png`, originalName: 'p.png', mimeType: 'image/png', fileSize: 1, filePath: `tokens/none-${pictures.length}.png`, name: 'p',
    },
  });
  pictures.push(id);
  return { id, address: `/api/assets/tokens/${id}` };
}
const there = async (id: string) => (await prisma.asset.count({ where: { id } })) === 1;

const LIT = { fogEnabled: false, lightingEnabled: true, globalIllumination: true, wallSegments: [{ id: 'w', x1: 500, y1: 0, x2: 500, y2: 500, type: 'wall' }] };
type Setting = Omit<Parameters<FoggedTable['set']>[0], 'tokens'>;

/** Each way something the player is not sent can come to use the picture. */
const UNSENT: ReadonlyArray<[string, (address: string) => Promise<unknown>, Setting?]> = [
  ['a token under the fog', (imageUrl) => addToken({ imageUrl })],
  ['a token the GM hid', (imageUrl) => addToken({ imageUrl, visible: false }), { fogEnabled: false }],
  ['a token on the spirit plane', (imageUrl) => addToken({ imageUrl, layer: 'spirit' }), { fogEnabled: false }],
  ['a token out of their sight', (imageUrl) => addToken({ imageUrl }), LIT],
  ['a hidden token of their own', (imageUrl) => addToken({ imageUrl, visible: false, controlledBy: table.ids.player }), { fogEnabled: false }],
  ['a token on a map being prepared', (imageUrl) => table.anotherMap({ tokens: toJson([token('lurker', 4, 4, { imageUrl })]) as never })],
  ['a map being prepared', (address) => table.anotherMap({ imageUrl: address, baseLayerUrl: address })],
  ['a creature of the GM’s', (imageUrl) => prisma.creatureTemplate.create({ data: { name: 'Bog lurker', imageUrl, statBlock: {}, campaignId: table.campaignId, createdById: table.ids.gm } })],
  ['a token template of the GM’s', (imageUrl) => prisma.tokenTemplate.create({ data: { name: 'Bog lurker', imageUrl, campaignId: table.campaignId, createdById: table.ids.gm } })],
];
const addToken = async (over: Record<string, unknown>) => {
  const { tokens } = await prisma.map.findUniqueOrThrow({ where: { id: table.mapId }, select: { tokens: true } });
  await prisma.map.update({ where: { id: table.mapId }, data: { tokens: toJson([...(tokens as unknown[]), token('lurker', 15, 7, over)]) } });
};
const heroOf = (tokenImageUrl: string, userId = table.ids.player) => prisma.character.create({ data: { userId, campaignId: table.campaignId, name: 'Orla', tokenImageUrl, data: {} } });
const HERO = () => ({ kind: 'character', name: 'Orla', campaignId: table.campaignId, campaignName: expect.any(String), count: 1 });
const NAMELESS = { kind: null, name: null, campaignId: null, campaignName: null, count: null };

/**
 * A request of the player's, such as to delete it, with every statement the server sent
 * the database to answer. Reading documents stored long ago for the pictures
 * they name is left out: a request takes up a few of whatever is waiting on
 * the instance.
 */
const askedToDelete = (id: string) => asked(() => table.rest.player.delete(`/api/assets/${id}`));
async function asked(request: () => PromiseLike<{ status: number; body: unknown }>): Promise<{ status: number; body: unknown; statements: string[] }> {
  const statements: string[] = [];
  const real = Client.prototype.query;
  const spy = jest.spyOn(Client.prototype, 'query').mockImplementation(function (this: Client, ...args: unknown[]) {
    const [first] = args;
    statements.push(typeof first === 'string' ? first : first && typeof first === 'object' && 'text' in first ? String(first.text) : '');
    return (real as (...a: unknown[]) => unknown).apply(this, args);
  } as never);
  try {
    const { status, body } = await request();
    return { status, body, statements: statements.filter((sql) => !/picturesReadAt|DocumentPicture|^(BEGIN|COMMIT)/.test(sql)).sort() };
  } finally {
    spy.mockRestore();
  }
}

describe.each<[string, Scope]>([['personal', 'USER'], ['campaign', 'CAMPAIGN']])('a %s picture their own character uses', (_which, scope) => {
  it.each(UNSENT)('is answered the same once %s uses it too', async (_what, use, setting = {}) => {
    const { id, address } = await pictureOfTheirs(scope);
    await heroOf(address);
    await table.set({ ...setting, tokens: [token('scout', 3, 3, { controlledBy: table.ids.player })] });
    const before = await askedToDelete(id);
    expect(before).toMatchObject({ status: 409, body: { code: 'ASSET_IN_USE', usage: [HERO()], omitted: 0 } });
    await use(address);
    expect(await askedToDelete(id)).toEqual(before);
    expect(await there(id)).toBe(true);
  });
});

it('a picture a character template uses too is answered the same once a token they are not sent uses it', async () => {
  const { id, address } = await pictureOfTheirs('CAMPAIGN');
  await prisma.characterTemplate.create({ data: { name: 'Pip', tokenImageUrl: address, data: {}, createdById: table.ids.player } });
  await table.set({ tokens: [] });
  const before = await askedToDelete(id);
  expect(before).toMatchObject({ status: 403, body: { message: "A character template uses this asset, so only the campaign's GM can delete it" } });
  const move = () => asked(() => table.rest.player.patch(`/api/assets/${id}/scope`).send({ scope: 'USER' }));
  const moved = await move();
  await addToken({ imageUrl: address });
  expect(await askedToDelete(id)).toEqual(before);
  expect(await move()).toEqual(moved);
  expect(moved.body).toMatchObject({ message: "A character template uses this asset, so only the campaign's GM can move it out of the campaign" });
});

it('names the map their own shown tokens are on, and counts those alone', async () => {
  const { id, address } = await pictureOfTheirs('USER');
  const own = { controlledBy: table.ids.player, imageUrl: address };
  await table.set({
    tokens: [token('scout', 3, 3, own), token('wolf', 4, 3, own), token('hidden', 5, 3, { ...own, visible: false }), token('goblin', 6, 3, { imageUrl: address })],
    revealed: [square(6, 3)],
  });
  const res = await table.rest.player.delete(`/api/assets/${id}`);
  expect(res.status).toBe(409);
  expect(res.body.usage).toEqual([{ kind: 'token', name: 'Under fog', campaignId: table.campaignId, campaignName: expect.any(String), count: 2 }]);
});

describe('a picture nothing they may see uses', () => {
  it.each(UNSENT)('is refused, saying no more than that, once %s uses it', async (_what, use, setting = {}) => {
    const { id, address } = await pictureOfTheirs('USER');
    await table.set({ ...setting, tokens: [] });
    await use(address);
    const res = await table.rest.player.delete(`/api/assets/${id}`);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'ASSET_IN_USE', usage: [NAMELESS], omitted: 0 });
    expect(await there(id)).toBe(true);
  });

  it('says the same however many things use it, and of whatever kind', async () => {
    const { id, address } = await pictureOfTheirs('USER');
    await table.set({ tokens: [token('one', 3, 3, { imageUrl: address }), token('two', 4, 4, { imageUrl: address })] });
    await prisma.creatureTemplate.create({ data: { name: 'Bog lurker', imageUrl: address, statBlock: {}, campaignId: table.campaignId, createdById: table.ids.gm } });
    expect((await table.rest.player.delete(`/api/assets/${id}`)).body.usage).toEqual([NAMELESS]);
  });

  it('is deleted when nothing uses it at all, or when they ask for it anyway', async () => {
    await table.set({ tokens: [] });
    const unused = await pictureOfTheirs('USER');
    expect((await table.rest.player.delete(`/api/assets/${unused.id}`)).status).toBe(200);
    const used = await pictureOfTheirs('USER');
    await addToken({ imageUrl: used.address });
    expect((await table.rest.player.delete(`/api/assets/${used.id}?force=true`)).status).toBe(200);
    expect(await there(used.id)).toBe(false);
  });
});

describe('a move of a campaign picture to where it already is', () => {
  const stay = (who: 'player' | 'other', id: string) => (
    asked(() => table.rest[who].patch(`/api/assets/${id}/scope`).send({ scope: 'CAMPAIGN', campaignId: table.campaignId })));

  it.each(UNSENT)('is answered the same once %s uses it', async (_what, use, setting = {}) => {
    const { id, address } = await pictureOfTheirs('CAMPAIGN');
    await table.set({ ...setting, tokens: [] });
    const before = await stay('player', id);
    expect(before).toMatchObject({ status: 200, body: { asset: { id, scope: 'CAMPAIGN', campaignId: table.campaignId, canChange: true } } });
    expect(JSON.stringify(before.body)).not.toContain('filePath');
    await use(address);
    const after = await stay('player', id);
    expect([after.status, after.body]).toEqual([before.status, before.body]);
    // Nor is what uses it looked for.
    expect(after.statements.filter((sql) => /tokens::text LIKE/.test(sql))).toEqual([]);
  });

  it('stays refused to someone it is not theirs to move', async () => {
    const { id } = await pictureOfTheirs('CAMPAIGN');
    expect((await stay('other', id)).status).toBe(403);
  });
});

describe('who may delete it is as before', () => {
  it('a campaign picture others use stays the GM’s to delete, whatever of theirs uses it', async () => {
    const { id, address } = await pictureOfTheirs('CAMPAIGN');
    await heroOf(address);
    await table.set({ tokens: [token('goblin', 6, 3, { imageUrl: address })] });
    const forced = await table.rest.player.delete(`/api/assets/${id}?force=true`);
    expect(forced.status).toBe(403);
    expect(forced.body.message).toBe("Others in the campaign use this asset, so only the campaign's GM can delete it");
    expect((await table.rest.player.patch(`/api/assets/${id}/scope`).send({ scope: 'USER' })).status).toBe(403);
    expect(await there(id)).toBe(true);
    const asked = await table.rest.gm.delete(`/api/assets/${id}`);
    expect(asked.status).toBe(409);
    expect(asked.body.usage).toEqual(expect.arrayContaining([HERO(), expect.objectContaining({ kind: 'token', name: 'Under fog', count: 1 })]));
    expect((await table.rest.gm.delete(`/api/assets/${id}?force=true`)).status).toBe(200);
  });

  it('and one only theirs use is theirs, once they ask for it anyway', async () => {
    const { id, address } = await pictureOfTheirs('CAMPAIGN');
    await heroOf(address);
    await table.set({ tokens: [] });
    expect((await table.rest.player.delete(`/api/assets/${id}`)).status).toBe(409);
    expect((await table.rest.player.delete(`/api/assets/${id}?force=true`)).status).toBe(200);
  });

  it('and someone else’s stays out of their hands, with nothing said of its uses', async () => {
    const { id, address } = await pictureOfTheirs('USER');
    await heroOf(address);
    const res = await table.rest.other.delete(`/api/assets/${id}`);
    expect([403, 404]).toContain(res.status);
    expect(res.body.usage).toBeUndefined();
  });
});
