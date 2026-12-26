/**
 * What players and spectators are told of a token that is added, changed or
 * removed on a map with fog of war and no dynamic lighting: nothing at all
 * while it stands under the fog, before the change and after it, not even
 * that something changed, by an event or by what they fetch. Its controller
 * is told, as the GM is.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { prisma } from '../../__tests__/helpers/db';
import { toJson } from '../../utils/prisma-json';
import { foggedTable, square, token, type FoggedTable, type Sent } from '../../__tests__/helpers/foggedTable';

jest.setTimeout(30000);

let table: FoggedTable;
beforeAll(async () => { table = await foggedTable('fogged-edits'); });
afterAll(async () => { await table?.close(); });

const GOBLIN = 'goblin';
const SCOUT = 'scout';
/** The revealed squares: columns 2 to 6 of row 3. */
const CLEAR = [2, 3, 4, 5, 6].map((x) => square(x, 3));

const at = (path: string, mapId = table.mapId) => `/api/campaigns/${table.campaignId}/maps/${mapId}/tokens${path}`;
const goblin = (x: number, y: number, over: Record<string, unknown> = {}) => token(GOBLIN, x, y, over);
const put = (tokenId: string, body: Record<string, unknown>, sent: Sent = {}) => table.told(async () => {
  expect((await table.rest.gm.put(at(`/${tokenId}`)).send(body)).status).toBe(200);
}, sent);
const remove = (tokenId: string, sent: Sent = {}) => table.told(async () => {
  expect((await table.rest.gm.delete(at(`/${tokenId}`))).status).toBe(200);
}, sent);
/** Add a token, whose id is in the answer. */
const add = async (body: Record<string, unknown>, sent: Sent = {}) => {
  const res = await table.told(() => table.rest.gm.post(at('')).send(body), sent);
  expect(res.status).toBe(201);
  return res;
};
/** Hide a token or show it again, of which the GM is told besides being sent the map. */
const toggle = (tokenId: string, visible: boolean, others: { other?: number } = {}) =>
  table.told(() => table.gm.client.emit('spirit_layer.token.toggle', { mapId: table.mapId, tokenId, visible }), { gm: 2, ...others });
const drop = (x: number, y: number) => table.told(() => table.gm.client.emit('token.move.end', { mapId: table.mapId, tokenId: GOBLIN, x, y }));
/** The map as they fetched it before the change; startWith and startAgain take it. */
let fetched: unknown[];
const startAgain = async () => {
  for (const member of table.members()) member.clear();
  fetched = await table.fetched();
};
const startWith = async (...map: Parameters<FoggedTable['set']>) => {
  await table.set(...map);
  await startAgain();
};
const expectNobodyTold = async () => {
  for (const member of table.members()) expect(member.events()).toEqual([]);
  expect(await table.fetched()).toEqual(fetched);
};
const expectEach = (id: string, story: string[]) => { for (const member of table.members()) expect(member.storyOf(id)).toEqual(story); };

describe('under the fog', () => {
  it('a token added is the GM’s to hear of', async () => {
    await startWith({ tokens: [], revealed: CLEAR });
    const res = await add({ name: 'Lurker', position: { x: 13, y: 7 } });
    expect(table.gm.storyOf(res.body.token.id)).toEqual(['map']);
    await expectNobodyTold();
  });

  it.each([
    ['its name', { name: 'Renamed' }], ['its hit points', { hp: { current: 1, max: 7, temp: 0 }, showHpBar: true }], ['its place, for another under the fog', { position: { x: 14, y: 2 } }],
    ['its size', { size: { width: 2, height: 2 } }], ['whether it is hidden', { visible: false }], ['its plane', { layer: 'spirit' }],
  ])('a token’s change of %s is the GM’s to hear of', async (_what, body) => {
    await startWith({ tokens: [goblin(13, 7)], revealed: CLEAR });
    await put(GOBLIN, body);
    expect(table.gm.storyOf(GOBLIN)).toEqual(['map']);
    await expectNobodyTold();
  });

  it('a token deleted is the GM’s to hear of', async () => {
    await startWith({ tokens: [goblin(13, 7)], revealed: CLEAR });
    await remove(GOBLIN);
    expect(table.gm.storyOf(GOBLIN)).toEqual(['map without']);
    await expectNobodyTold();
  });

  it('a token hidden and shown again by the GM is theirs to hear of', async () => {
    await startWith({ tokens: [goblin(13, 7)], revealed: CLEAR });
    for (const visible of [false, true]) await toggle(GOBLIN, visible);
    expect(table.gm.events('spirit_layer.token.toggled')).toHaveLength(2);
    await expectNobodyTold();
  });

  it('a token sent there from another map, and away again, is the GM’s to hear of', async () => {
    await startWith({ tokens: [], revealed: CLEAR });
    const { id: elsewhere } = await table.anotherMap({ tokens: toJson([goblin(13, 7)]) });
    for (const [from, to] of [[elsewhere, table.mapId], [table.mapId, elsewhere]]) {
      expect((await table.told(() => table.rest.gm.post(at('/move', from)).send({ tokenIds: [GOBLIN], targetMapId: to }), { gm: 2 })).status).toBe(200);
    }
    expect(table.gm.storyOf(GOBLIN)).toEqual(expect.arrayContaining(['map', 'map without']));
    await expectNobodyTold();
  });

  it('a token dragged from one place there to another is the GM’s to hear of', async () => {
    await startWith({ tokens: [goblin(13, 7)], revealed: CLEAR });
    await drop(14, 2);
    expect((await table.stored(GOBLIN))?.position).toEqual({ x: 14, y: 2 });
    await expectNobodyTold();
  });

  it('a token that had no place on the map is put down there without a word', async () => {
    await startWith({ tokens: [{ ...goblin(0, 0), position: { x: 'lost', y: 1 } as never }], revealed: CLEAR });
    await drop(13, 7);
    expect(table.gm.storyOf(GOBLIN)).toContain('moved 13,7');
    await expectNobodyTold();
  });

  describe('while a fight goes on', () => {
    /** The table with these tokens and an ally in the clear, who is in the order. */
    const fighting = async (tokens: ReturnType<typeof token>[], ally: Record<string, unknown> = {}, map: Partial<Parameters<FoggedTable['set']>[0]> = {}) => {
      await table.set({ ...map, tokens: [...tokens, token('ally', 3, 3, ally)], revealed: CLEAR });
      await table.told(() => table.gm.client.emit('initiative.add', { mapId: table.mapId, tokenId: 'ally' }), 1);
      await startAgain();
    };
    afterEach(async () => { await table.told(() => table.gm.client.emit('initiative.end')); });

    it('a token that is not in it is no more given away', async () => {
      await fighting([goblin(13, 7)]);
      const res = await add({ name: 'Lurker', position: { x: 12, y: 7 } });
      await put(GOBLIN, { visible: false });
      await toggle(GOBLIN, true);
      await remove(res.body.token.id);
      await expectNobodyTold();
    });

    it('nor is one a player controls, to anyone but that player', async () => {
      await fighting([token(SCOUT, 12, 7, { controlledBy: table.ids.other })]);
      const { id: elsewhere } = await table.anotherMap();
      const res = await add({ name: 'Companion', position: { x: 12, y: 7 }, controlledBy: table.ids.other }, { other: 1 });
      await put(SCOUT, { visible: false }, { other: 1 });
      await toggle(SCOUT, true, { other: 1 });
      await put(SCOUT, { controlledBy: null }, { other: 1 });
      await put(SCOUT, { controlledBy: table.ids.other }, { other: 1 });
      await table.told(async () => {
        expect((await table.rest.gm.post(at('/move')).send({ tokenIds: [SCOUT], targetMapId: elsewhere })).status).toBe(200);
        expect((await table.rest.gm.delete(at(`/${res.body.token.id}`))).status).toBe(200);
      }, { gm: 3, other: 2 });
      expect(table.other.storyOf(SCOUT)).toEqual(['map', 'map without', 'map', 'map without', 'map', 'map without', 'map without']);
      for (const member of [table.player, table.spectator]) expect(member.events()).toEqual([]);
    });

    it('and on a lit map a player given a token’s sight is sent the order as they now see it', async () => {
      const { id: characterId } = await prisma.character.create({ data: { name: 'Orla', userId: table.ids.other, campaignId: table.campaignId, data: {} } });
      try {
        await fighting([token(SCOUT, 12, 3)], { characterId }, { lightingEnabled: true, globalIllumination: true });
        await put(SCOUT, { controlledBy: table.ids.player }, { player: 2 });
        const characters = table.player.events('initiative.state').map(({ data }) => (data as { combatants: { characterId: string | null }[] }).combatants[0].characterId);
        expect(characters).toEqual([characterId]);
      } finally {
        await prisma.character.delete({ where: { id: characterId } });
      }
    });

    it('but a player whose token crosses to the spirit plane, or comes back, is sent the order as it is for them there', async () => {
      await fighting([token(SCOUT, 12, 7, { controlledBy: table.ids.other })]);
      const inOrder = () => table.other.events('initiative.state').map(({ data }) => (data as { combatants: unknown[] }).combatants.length);
      // The map and the order each time.
      await put(SCOUT, { layer: 'spirit' }, { other: 2 });
      expect(inOrder()).toEqual([0]);
      await toggle(SCOUT, false, { other: 2 });
      expect(inOrder()).toEqual([0, 1]);
      await toggle(SCOUT, true, { other: 2 });
      expect(inOrder()).toEqual([0, 1, 0]);
      await remove(SCOUT, { other: 2 });
      expect(inOrder()).toEqual([0, 1, 0, 1]);
    });
  });

  it('a token’s controller is told of it, and nobody else', async () => {
    await table.set({ tokens: [goblin(13, 7)], revealed: CLEAR });
    await put(GOBLIN, { controlledBy: table.ids.player }, { player: 1 });
    await put(GOBLIN, { name: 'Orla' }, { player: 1 });
    await put(GOBLIN, { controlledBy: null }, { player: 1 });
    expect(table.player.storyOf(GOBLIN)).toEqual(['map', 'map', 'map without']);
    for (const member of [table.other, table.spectator]) expect(member.events()).toEqual([]);
  });

  it('and a controller’s own change of it reaches them and the GM', async () => {
    await table.set({ tokens: [token(SCOUT, 12, 3, { controlledBy: table.ids.player })], revealed: CLEAR });
    const res = await table.told(() => table.rest.player.put(at(`/${SCOUT}`)).send({ position: { x: 13, y: 3 } }), { player: 1 });
    expect(res.status).toBe(200);
    expect(res.body.token).toMatchObject({ id: SCOUT, position: { x: 13, y: 3 } });
    expect([table.gm.storyOf(SCOUT), table.player.storyOf(SCOUT)]).toEqual([['map'], ['map']]);
    for (const member of [table.other, table.spectator]) expect(member.events()).toEqual([]);
  });
});

describe('a token under the fog that names a member who is not sent it', () => {
  const change = async () => {
    await put(GOBLIN, { name: 'Renamed' });
    await table.told(() => {
      for (const visible of [false, true]) table.gm.client.emit('spirit_layer.token.toggle', { mapId: table.mapId, tokenId: GOBLIN, visible });
    }, { gm: 4 });
    await remove(GOBLIN);
    expect(table.gm.storyOf(GOBLIN).at(-1)).toBe('map without');
  };

  it('is the GM’s to hear of where that is a spectator, who had it as a player', async () => {
    await startWith({ tokens: [goblin(13, 7, { controlledBy: table.ids.spectator })], revealed: CLEAR });
    await change();
    await expectNobodyTold();
  });

  it('is the GM’s to hear of where they hid it from its player', async () => {
    await startWith({ tokens: [goblin(13, 7, { controlledBy: table.ids.player, visible: false })], revealed: CLEAR });
    await put(GOBLIN, { name: 'Renamed' });
    await put(GOBLIN, { position: { x: 14, y: 2 } });
    await table.told(async () => {
      table.gm.client.emit('token.move.end', { mapId: table.mapId, tokenId: GOBLIN, x: 12, y: 7 });
      expect((await table.rest.gm.delete(at(`/${GOBLIN}`))).status).toBe(200);
    }, { gm: 2 });
    await expectNobodyTold();
  });

  it('but that player hears of it going as it is hidden, and coming back', async () => {
    await table.set({ tokens: [goblin(13, 7, { controlledBy: table.ids.player })], revealed: CLEAR });
    await put(GOBLIN, { visible: false }, { player: 1 });
    await put(GOBLIN, { visible: true }, { player: 1 });
    expect(table.player.storyOf(GOBLIN)).toEqual(['map without', 'map']);
    for (const member of [table.other, table.spectator]) expect(member.events()).toEqual([]);
  });

  it('is the GM’s to hear of while its player is on the spirit plane and it is not', async () => {
    await startWith({ tokens: [goblin(13, 7, { controlledBy: table.ids.player }), token(SCOUT, 12, 3, { controlledBy: table.ids.player, layer: 'spirit' })], revealed: CLEAR });
    await put(GOBLIN, { name: 'Renamed' });
    await expectNobodyTold();
    // Their token there gone, they are back on the plane the goblin is on.
    await remove(SCOUT, { player: 1 });
    expect(table.player.storyOf(GOBLIN)).toEqual(['map']);
    expect(table.player.storyOf(SCOUT)).toEqual(['map without']);
    for (const member of [table.other, table.spectator]) expect(member.events()).toEqual([]);
  });
});

describe('across the edge of the fog', () => {
  it('a token whose new size brings its centre out appears, and goes when it shrinks back', async () => {
    await table.set({ tokens: [goblin(1, 2)], revealed: CLEAR });
    await put(GOBLIN, { size: { width: 3, height: 3 } }, 1);
    expectEach(GOBLIN, ['map']);
    await put(GOBLIN, { size: { width: 1, height: 1 } }, 1);
    expectEach(GOBLIN, ['map', 'map without']);
  });

  it('a token moved by a script goes under it, and comes out', async () => {
    await table.set({ tokens: [goblin(3, 3)], revealed: CLEAR });
    await put(GOBLIN, { position: { x: 13, y: 7 } }, 1);
    await put(GOBLIN, { position: { x: 4, y: 3 } }, 1);
    expectEach(GOBLIN, ['map without', 'map']);
    for (const member of table.members()) expect(JSON.stringify(member.events())).not.toContain('"x":13');
  });

  it('a token added or removed in the clear is told to everyone, though another changes under the fog just before', async () => {
    await table.set({ tokens: [goblin(13, 7)], revealed: CLEAR });
    const [, added] = await table.told(() => Promise.all([
      table.rest.gm.put(at(`/${GOBLIN}`)).send({ name: 'Renamed' }),
      table.rest.gm.post(at('')).send({ name: 'Ally', position: { x: 3, y: 3 } }),
    ]), 1);
    expectEach(added.body.token.id, ['map']);
    for (const member of table.members()) expect(member.heardOf(GOBLIN)).toBe(false);
    await remove(added.body.token.id, 1);
    expectEach(added.body.token.id, ['map', 'map without']);
  });
});
