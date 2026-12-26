/**
 * Who may fetch a token's picture by its address: the GM, and anyone else
 * while they are sent a token that has it, or may use the picture some other
 * way. One of a token they are not sent answers as an address that names
 * nothing, so asking for it does not tell that the token is there.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

const UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-token-pictures-'));
process.env.UPLOAD_DIR = UPLOAD_DIR;

import { foggedTable, square, token, type FoggedTable, type Sent, type StoredToken } from '../../__tests__/helpers/foggedTable';
import { prisma } from '../../__tests__/helpers/db';
import { prisma as appPrisma } from '../../config/database';
import { canReadAsset } from '../../services/permissions';
import { Client } from 'pg';
import { clearState } from '../initiativeState';

jest.setTimeout(30000);

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);
/** A wall from top to bottom of the map, between columns 9 and 10. */
const WALL = { id: 'wall-1', x1: 500, y1: 0, x2: 500, y2: 500, type: 'wall' };
const LIT = { fogEnabled: false, lightingEnabled: true, globalIllumination: true, wallSegments: [WALL] };
const GOBLIN = 'goblin';

let table: FoggedTable;
const made: string[] = [];
const makePicture = async (scope: 'USER' | 'CAMPAIGN' = 'USER') => {
  const filePath = path.join(UPLOAD_DIR, `picture-${made.length}.png`);
  fs.writeFileSync(filePath, PNG);
  const { id } = await prisma.asset.create({
    data: {
      type: 'TOKEN', scope, campaignId: scope === 'CAMPAIGN' ? table.campaignId : null, uploadedById: table.ids.gm,
      filename: 'picture.png', originalName: 'picture.png', mimeType: 'image/png', fileSize: PNG.length, filePath, name: 'picture',
    },
  });
  made.push(id);
  return id;
};
const address = (id: string) => `/api/assets/tokens/${id}`;

/** The GM's own picture, for the token each test puts down. */
let picture: string;
beforeAll(async () => { table = await foggedTable('token-pictures'); });
beforeEach(async () => { picture = await makePicture(); });
afterEach(() => clearState(table.campaignId));
afterAll(async () => {
  await prisma.asset.deleteMany({ where: { id: { in: made } } });
  await table?.close();
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
});

const goblin = (x: number, y: number, over: Record<string, unknown> = {}): StoredToken => token(GOBLIN, x, y, { imageUrl: address(picture), ...over });
/** The player's own token, on the left of the wall. */
const scout = () => token('scout', 3, 3, { controlledBy: table.ids.player });

/** Who is answered with the picture. */
const readers = async (id = picture) => {
  const who = ['gm', 'player', 'other', 'spectator'] as const;
  const answers = await Promise.all(who.map(async (name) => ({ name, status: (await table.rest[name].get(address(id))).status })));
  expect(answers.filter(({ status }) => status !== 200 && status !== 404)).toEqual([]);
  return answers.filter(({ status }) => status === 200).map(({ name }) => name);
};
const EVERYONE = ['gm', 'player', 'other', 'spectator'];
const at = (path = '') => `/api/campaigns/${table.campaignId}/maps/${table.mapId}/tokens${path}`;

describe('the picture of a token on the table’s map is fetched', () => {
  it.each<[string, () => Parameters<FoggedTable['set']>[0]]>([
    ['under the fog', () => ({ tokens: [scout(), goblin(5, 5)] })],
    ['that is hidden', () => ({ tokens: [scout(), goblin(5, 5, { visible: false })], fogEnabled: false })],
    ['on the spirit plane', () => ({ tokens: [scout(), goblin(5, 5, { layer: 'spirit' })], fogEnabled: false })],
    ['out of everyone’s sight', () => ({ tokens: [scout(), goblin(15, 5)], ...LIT })],
    ['that is obscured', () => ({ tokens: [scout(), goblin(5, 5, { obscured: true })], fogEnabled: false })],
  ])('by the GM alone for one %s', async (_what, map) => {
    await table.set(map());
    expect(await readers()).toEqual(['gm']);
  });

  it('by everyone where it stands in the open', async () => {
    await table.set({ tokens: [scout(), goblin(5, 5)], fogEnabled: false });
    expect(await readers()).toEqual(EVERYONE);
    await table.set({ tokens: [scout(), goblin(5, 5)], revealed: [square(5, 5)] });
    expect(await readers()).toEqual(EVERYONE);
  });

  it('by the player whose it is, under the fog and in the dark', async () => {
    const theirs = () => goblin(5, 5, { controlledBy: table.ids.player });
    await table.set({ tokens: [theirs()] });
    expect(await readers()).toEqual(['gm', 'player']);
    await table.set({ tokens: [theirs()], ...LIT, globalIllumination: false });
    expect(await readers()).toEqual(['gm', 'player']);
  });

  it('by the players who see it on a lit map', async () => {
    await table.set({ tokens: [scout(), goblin(5, 5)], ...LIT });
    expect(await readers()).toEqual(['gm', 'player']);
  });

  it('by everyone where another token they are sent has it too', async () => {
    await table.set({ tokens: [scout(), goblin(5, 5), token('second', 8, 8, { imageUrl: address(picture) })], revealed: [square(8, 8)] });
    expect(await readers()).toEqual(EVERYONE);
  });

  it('as the GM reveals and covers it', async () => {
    await table.set({ tokens: [scout(), goblin(5, 5)] });
    // The fog, and each token that comes or goes with it.
    const operate = (operation: Record<string, unknown>) => (
      table.told(() => table.gm.client.emit('fog:operation', { mapId: table.mapId, operation }), { player: 2, other: 3, spectator: 3 }));
    await operate({ op: 'reveal_all' });
    expect(table.player.storyOf(GOBLIN)).toEqual([expect.stringContaining('appeared')]);
    expect(await readers()).toEqual(EVERYONE);
    await operate({ op: 'hide_all' });
    expect(await readers()).toEqual(['gm']);
  });
});

it('one a token they are not sent has is refused by the same reads as one nothing has', async () => {
  await table.set({ tokens: [scout(), goblin(5, 5)] });
  const unused = await makePicture();
  const readsFor = async (id: string) => {
    const spies = [jest.spyOn(appPrisma.map, 'findMany'), jest.spyOn(appPrisma.map, 'findUnique'), jest.spyOn(appPrisma, '$queryRaw')];
    const facts = { id, type: 'TOKEN' as const, scope: 'USER' as const, uploadedById: table.ids.gm, campaignId: null };
    expect(await canReadAsset(facts, table.ids.player, false)).toBe(false);
    const asked = JSON.stringify(spies.map((spy) => spy.mock.calls)).replaceAll(id, 'the picture');
    jest.restoreAllMocks();
    return asked;
  };
  expect(await readsFor(picture)).toBe(await readsFor(unused));
});

describe('at every address a picture is served from', () => {
  const ADDRESSES: Array<[string, (id: string) => string]> = [
    ['the picture', address],
    ['its thumbnail', (id) => `${address(id)}/thumbnail`],
    ['its details', (id) => `/api/assets/${id}`],
    ['its download', (id) => `/api/assets/${id}/download`],
  ];
  /** An answer, with every statement the server sent the database for it. */
  const asked = async (url: string, headers: Record<string, string> = {}) => {
    const statements: string[] = [];
    const real = Client.prototype.query;
    const spy = jest.spyOn(Client.prototype, 'query').mockImplementation(function (this: Client, ...args: unknown[]) {
      const [first] = args;
      statements.push(typeof first === 'string' ? first : first && typeof first === 'object' && 'text' in first ? String(first.text) : '');
      return (real as (...a: unknown[]) => unknown).apply(this, args);
    } as never);
    try {
      const { status, body, headers: sent } = await table.rest.player.get(url).set(headers);
      return {
        status, body, etag: sent.etag, cache: sent['cache-control'], length: sent['content-length'],
        statements: statements.filter((sql) => !/picturesReadAt|DocumentPicture|SKIP LOCKED|^(BEGIN|COMMIT)/.test(sql)).sort(),
      };
    } finally {
      spy.mockRestore();
    }
  };

  it.each(ADDRESSES)('%s of a token they are not sent is answered as one nothing has, and as one that is not there', async (_what, at) => {
    await table.set({ tokens: [scout(), goblin(5, 5)] });
    const unused = await makePicture();
    const theirs = await asked(at(picture));
    expect(theirs.status).toBe(404);
    expect(theirs.statements.length).toBeGreaterThan(3);
    expect(await asked(at(unused))).toEqual(theirs);
    const { status, body, length } = await asked(at('00000000-0000-4000-8000-000000000000'));
    expect({ status, body, length }).toEqual({ status: theirs.status, body: theirs.body, length: theirs.length });

    await table.set({ tokens: [scout(), goblin(5, 5)], revealed: [square(5, 5)] });
    expect((await asked(at(picture))).status).toBe(200);
  });

  it.each(ADDRESSES.slice(0, 2))('%s kept from before is not confirmed once the fog covers the token', async (_what, at) => {
    await table.set({ tokens: [scout(), goblin(5, 5)], revealed: [square(5, 5)] });
    const { etag } = await asked(at(picture));
    expect(etag).toEqual(expect.any(String));
    const kept = { 'If-None-Match': etag };
    expect((await asked(at(picture), kept)).status).toBe(304);
    await table.set({ tokens: [scout(), goblin(5, 5)] });
    expect(await asked(at(picture), kept)).toMatchObject({ status: 404, etag: expect.not.stringContaining(picture) });
  });
});

describe('many pictures asked for at once', () => {
  /** How often the tokens of a map were read for these requests. */
  const readsOf = async (requests: () => Promise<number[]>) => {
    const reads = jest.spyOn(appPrisma.map, 'findMany');
    const statuses = await requests();
    const count = reads.mock.calls.filter(([query]) => query?.select?.tokens).length;
    reads.mockRestore();
    return { count, statuses: [...new Set(statuses)] };
  };
  const all = (ids: string[]) => () => Promise.all(ids.map(async (id) => (await table.rest.player.get(address(id))).status));

  it('read the table’s map a few times, whether they are sent or refused', async () => {
    const ids = await Promise.all(Array.from({ length: 24 }, () => makePicture()));
    const crowd = ids.map((id, i) => token(`crowd-${i}`, i % 12, 5, { imageUrl: address(id) }));
    await table.set({ tokens: [scout(), ...crowd] });
    const refused = await readsOf(all(ids));
    expect(refused.statuses).toEqual([404]);
    expect(refused.count).toBeLessThan(ids.length / 2);
    await table.set({ tokens: [scout(), ...crowd], fogEnabled: false });
    const sent = await readsOf(all(ids));
    expect(sent.statuses).toEqual([200]);
    expect(sent.count).toBeLessThan(ids.length / 2);
  });
});

describe('a token carried into sight', () => {
  /** Carry it over these places, and wait for what each is sent of it: of its coming and its place, where it comes into their sight. */
  const carry = async (frames: Array<[number, number]>, sent: Exclude<Sent, number> = {}) => {
    await table.told(async () => {
      table.gm.client.emit('token.move.start', { mapId: table.mapId, tokenId: GOBLIN });
      for (const [x, y] of frames) {
        table.gm.client.emit('token.move', { mapId: table.mapId, tokenId: GOBLIN, x, y });
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
      await table.received('gm');
    }, { gm: 0, ...sent });
  };

  it('has its picture fetched before it is put down, by those it was shown to', async () => {
    await table.set({ tokens: [scout(), goblin(15, 5)], ...LIT });
    await carry([[14, 5], [5, 5]], { player: 2 });
    expect(table.player.storyOf(GOBLIN)[0]).toBe('appeared 5,5');
    expect(table.other.heardOf(GOBLIN)).toBe(false);
    expect(await readers()).toEqual(['gm', 'player']);
    await table.told(() => table.gm.client.emit('token.move.end', { mapId: table.mapId, tokenId: GOBLIN, x: 5, y: 5 }));
    expect(await readers()).toEqual(['gm', 'player']);
  });

  it('has it kept from them while it is carried under the fog', async () => {
    await table.set({ tokens: [scout(), goblin(15, 5)], revealed: [square(5, 5)] });
    await carry([[14, 5], [13, 5]]);
    expect(await readers()).toEqual(['gm']);
    await carry([[5, 5]], { player: 2, other: 2, spectator: 2 });
    expect(await readers()).toEqual(EVERYONE);
  });

  it('has it kept from them where it is obscured', async () => {
    await table.set({ tokens: [scout(), goblin(15, 5, { obscured: true })], revealed: [square(5, 5)] });
    await carry([[5, 5]], { player: 2 });
    expect(table.player.holds(GOBLIN)).toBe(true);
    expect(await readers()).toEqual(['gm']);
  });
});

describe('a combatant’s picture is fetched', () => {
  const join = (sent: Sent = {}) => table.told(() => table.gm.client.emit('initiative.add', { tokenId: GOBLIN, mapId: table.mapId }), sent);

  it('by everyone whose order lists it, out of their sight on a lit map too', async () => {
    await table.set({ tokens: [scout(), goblin(15, 5)], ...LIT });
    expect(await readers()).toEqual(['gm']);
    await join(1);
    for (const member of table.members()) expect(member.heardOf(address(picture))).toBe(true);
    expect(await readers()).toEqual(EVERYONE);
  });

  it('by the GM alone while the fog covers it', async () => {
    await table.set({ tokens: [scout(), goblin(5, 5)] });
    await join();
    expect(await readers()).toEqual(['gm']);
  });
});

it('a picture in the GM’s libraries alone is not a player’s to fetch', async () => {
  await table.set({ tokens: [scout()] });
  const creature = await prisma.creatureTemplate.create({
    data: { campaignId: table.campaignId, name: 'Lurker', imageUrl: address(picture), gameSystem: 'FIFTH_EDITION', statBlock: {} },
  });
  expect(await readers()).toEqual(['gm']);
  await prisma.creatureTemplate.delete({ where: { id: creature.id } });
  const template = await prisma.tokenTemplate.create({ data: { campaignId: table.campaignId, name: 'Lurker', imageUrl: address(picture) } });
  expect(await readers()).toEqual(['gm']);
  await prisma.tokenTemplate.delete({ where: { id: template.id } });
});

it('a character’s picture, and one in the campaign’s own library, are every member’s to fetch', async () => {
  await table.set({ tokens: [scout(), goblin(5, 5)] });
  const { id } = await prisma.character.create({
    data: { userId: table.ids.player, campaignId: table.campaignId, name: 'Raven', data: {}, tokenImageUrl: address(picture) },
  });
  expect(await readers()).toEqual(EVERYONE);
  await prisma.character.delete({ where: { id } });
  expect(await readers()).toEqual(['gm']);
  expect(await readers(await makePicture('CAMPAIGN'))).toEqual(EVERYONE);
});

it('a player cannot give their character the picture of a token they are not sent', async () => {
  const { id } = await prisma.character.create({ data: { userId: table.ids.player, campaignId: table.campaignId, name: 'Raven', data: {} } });
  const take = async () => (await table.rest.player.put(`/api/characters/${id}`).send({ tokenImageUrl: address(picture) })).status;
  await table.set({ tokens: [scout(), goblin(5, 5)] });
  expect(await take()).toBe(403);
  expect((await table.rest.gm.put(at(`/${GOBLIN}`)).send({ name: 'Renamed' })).status).toBe(200);
  expect(await take()).toBe(403);
  await table.set({ tokens: [scout(), goblin(5, 5)], revealed: [square(5, 5)] });
  expect(await take()).toBe(200);
  await prisma.character.delete({ where: { id } });
});
