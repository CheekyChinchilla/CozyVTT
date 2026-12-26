/**
 * What players and spectators are told of a change to a token they are not
 * sent, whatever keeps it from them: the GM has hidden it, it is on the other
 * plane, or it is out of their sight on a lit map. Nothing at all, by any
 * event or by what they fetch, and not even that something changed. The fog's
 * own part is in foggedTokenEdits.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { foggedTable, square, token, type FoggedTable } from '../../__tests__/helpers/foggedTable';
import { failReadsOfTellings } from '../../__tests__/helpers/tellingReads';
import { mapsWithUntoldNews } from '../shared';

jest.setTimeout(30000);

let table: FoggedTable;
beforeAll(async () => { table = await foggedTable('unsent-edits'); });
afterAll(async () => { await table?.close(); });

const GOBLIN = 'goblin';
const SCOUT = 'scout';
/** A wall from top to bottom of the map, between columns 9 and 10. */
const WALL = { id: 'wall-1', x1: 500, y1: 0, x2: 500, y2: 500, type: 'wall' };

type Setting = Omit<Parameters<FoggedTable['set']>[0], 'tokens'>;
const PLAIN: Setting = { fogEnabled: false };
const LIT: Setting = { fogEnabled: false, lightingEnabled: true, globalIllumination: true, wallSegments: [WALL] };

const at = (path: string, mapId = table.mapId) => `/api/campaigns/${table.campaignId}/maps/${mapId}/tokens${path}`;
const goblin = (x: number, y: number, over: Record<string, unknown> = {}) => token(GOBLIN, x, y, over);
/** The player's own token, on the left of the wall. */
const scout = (over: Record<string, unknown> = {}) => token(SCOUT, 3, 3, { controlledBy: table.ids.player, ...over });

/** The map as they fetched it before the change. */
let fetched: unknown[];
const startWith = async (tokens: ReturnType<typeof token>[], setting: Setting) => {
  await table.set({ ...setting, tokens });
  for (const member of table.members()) member.clear();
  fetched = await table.fetched();
};
const expectNobodyTold = async () => {
  for (const member of table.members()) expect(member.events()).toEqual([]);
  expect(await table.fetched()).toEqual(fetched);
};

/** Each way the GM can change a token by its id. */
const CHANGES: ReadonlyArray<[string, () => Promise<unknown>]> = [
  ['its name', () => put({ name: 'Renamed' })],
  ['its place', () => put({ position: { x: 16, y: 2 } })],
  ['its hit points', () => put({ hp: { current: 1, max: 7, temp: 0 }, showHpBar: true })],
  ['its place by a drop', async () => { table.gm.client.emit('token.move.end', { mapId: table.mapId, tokenId: GOBLIN, x: 16, y: 2 }); }],
  ['the map it is on', async () => {
    const { id: elsewhere } = await table.anotherMap();
    expect((await table.rest.gm.post(at('/move')).send({ tokenIds: [GOBLIN], targetMapId: elsewhere })).status).toBe(200);
  }],
  ['its being there', async () => { expect((await table.rest.gm.delete(at(`/${GOBLIN}`))).status).toBe(200); }],
];
const put = async (body: Record<string, unknown>, tokenId = GOBLIN) => {
  expect((await table.rest.gm.put(at(`/${tokenId}`)).send(body)).status).toBe(200);
};

describe.each<[string, () => ReturnType<typeof token>[], Setting]>([
  ['a token the GM has hidden', () => [scout(), goblin(5, 5, { visible: false })], PLAIN],
  ['a token the GM has hidden, on a revealed square', () => [scout(), goblin(5, 5, { visible: false })], { revealed: [square(5, 5), square(16, 2)] }],
  ['a token on the spirit plane', () => [scout(), goblin(5, 5, { layer: 'spirit' })], PLAIN],
  ['a token out of everyone’s sight', () => [scout(), goblin(15, 5)], LIT],
])('%s', (_what, tokens, setting) => {
  it.each(CHANGES)('is changed in %s without a word to anyone but the GM', async (_change, change) => {
    await startWith(tokens(), setting);
    await table.told(change);
    expect(table.gm.events().length).toBeGreaterThan(0);
    await expectNobodyTold();
  });

  it('is added without a word to anyone but the GM', async () => {
    const [mine, theirs] = tokens();
    await startWith([mine], setting);
    const { visible, layer, position } = theirs;
    const res = await table.told(() => table.rest.gm.post(at('')).send({ name: 'Lurker', position, visible, layer }));
    expect(res.status).toBe(201);
    expect(table.gm.storyOf(res.body.token.id)).toEqual(['map']);
    await expectNobodyTold();
  });
});

describe('a token the GM hides, shows or moves out of their sight', () => {
  const stories = (id = GOBLIN) => table.members().map((member) => member.storyOf(id));
  const toggle = (visible: boolean) => { table.gm.client.emit('spirit_layer.token.toggle', { mapId: table.mapId, tokenId: GOBLIN, visible }); };

  it('leaves their pages as it is hidden, and comes back as it is shown', async () => {
    await startWith([scout(), goblin(5, 5)], PLAIN);
    await table.told(() => toggle(false), 1);
    expect(stories()).toEqual([['map without'], ['map without'], ['map without']]);
    await table.told(() => toggle(true), 1);
    expect(stories()).toEqual([['map without', 'map'], ['map without', 'map'], ['map without', 'map']]);
  });

  it('is told to those whose sight it leaves, and to nobody who never had it', async () => {
    await startWith([scout(), goblin(5, 5)], LIT);
    await table.told(() => put({ position: { x: 15, y: 5 } }), { player: 1 });
    expect(stories()).toEqual([['map without'], [], []]);
    await table.told(() => put({ position: { x: 5, y: 5 } }), { player: 1 });
    expect(stories()).toEqual([['map without', 'map'], [], []]);
  });

  it('takes the map to them when a token they are sent changed with it', async () => {
    await startWith([scout(), goblin(5, 5, { visible: false }), token('ally', 4, 4)], PLAIN);
    await table.told(() => Promise.all([put({ name: 'Renamed' }), put({ name: 'Friend' }, 'ally')]), 1);
    for (const member of table.members()) {
      expect(member.storyOf('ally')).toEqual(['map']);
      expect(member.heardOf(GOBLIN)).toBe(false);
    }
  });
});

it('a token of theirs shown or hidden is told to the player whose it is', async () => {
  await startWith([scout(), goblin(5, 5)], LIT);
  await table.told(() => put({ visible: false }, SCOUT), { player: 1 });
  // The goblin goes with it: they have nothing left to see it by.
  expect(table.player.storyOf(SCOUT)).toEqual(['map without']);
  expect(table.player.storyOf(GOBLIN)).toEqual(['map without']);
  expect([table.other.events(), table.spectator.events()]).toEqual([[], []]);
  await table.told(() => put({ visible: true }, SCOUT), { player: 1 });
  expect(table.player.storyOf(SCOUT)).toEqual(['map without', 'map']);
  expect([table.other.events(), table.spectator.events()]).toEqual([[], []]);
});

describe('what the GM alone is sent of a token the others are sent', () => {
  const TEMPLATE = 'c0000000-0000-4000-8000-000000000001';
  it.each<[string, Record<string, unknown>]>([
    ['its notes', { notes: 'It is not what it seems' }],
    ['its hit points, with their bar off', { hp: { current: 1, max: 7, temp: 0 } }],
    ['how far it sees', { sightRadius: 3 }],
    ['nothing at all', { name: 'Name of goblin' }],
  ])('is changed in %s without a word to them', async (_what, body) => {
    for (const setting of [PLAIN, LIT]) {
      await startWith([scout(), goblin(5, 5)], setting);
      await table.told(() => put(body));
      expect(table.gm.storyOf(GOBLIN)).toEqual(['map']);
      await expectNobodyTold();
    }
  });

  it('is changed under a name they are not shown without a word to them', async () => {
    await startWith([scout(), goblin(5, 5, { obscured: true })], PLAIN);
    await table.told(() => put({ name: 'The Duke', disposition: 'friendly', creatureTemplateId: null, conditions: ['prone'] }));
    await expectNobodyTold();
  });

  it('is told to the player whose token it is, where it is theirs to know', async () => {
    await startWith([scout({ creatureTemplateId: TEMPLATE }), goblin(5, 5)], PLAIN);
    await table.told(() => put({ hp: { current: 2, max: 7, temp: 0 } }, SCOUT), { player: 1 });
    expect(table.player.storyOf(SCOUT)).toEqual(['map']);
    expect([table.other.events(), table.spectator.events()]).toEqual([[], []]);
    table.player.clear();
    await table.told(() => put({ notes: 'Cursed' }, SCOUT));
    expect(table.player.events()).toEqual([]);
  });

  it('is left alone by a toggle that changes nothing', async () => {
    await startWith([scout(), goblin(5, 5)], PLAIN);
    await table.told(() => table.gm.client.emit('spirit_layer.token.toggle', { mapId: table.mapId, tokenId: GOBLIN, visible: true }));
    await expectNobodyTold();
  });

  it('takes nothing from what is told of it beside', async () => {
    await startWith([scout(), goblin(5, 5)], PLAIN);
    await table.told(() => Promise.all([put({ notes: 'It is not what it seems' }), put({ name: 'Renamed' }), put({ notes: 'Or is it' })]), 1);
    for (const member of table.members()) {
      expect(member.storyOf(GOBLIN)).toEqual(['map']);
      expect(member.heardOf('Renamed')).toBe(true);
    }
  });
});

it('a change of their own reaches them as long after it as ever, whatever the GM changed a moment before', async () => {
  await startWith([scout(), goblin(5, 5, { visible: false })], PLAIN);
  const told = new Promise<number>((resolve) => { table.player.client.once('map.changed', () => resolve(performance.now())); });
  await put({ name: 'Renamed' });
  await new Promise((resolve) => setTimeout(resolve, 60));
  const asked = performance.now();
  expect((await table.rest.player.put(at(`/${SCOUT}`)).send({ rotation: 90 })).status).toBe(200);
  expect((await told) - asked).toBeGreaterThanOrEqual(99);
  await Promise.all([table.gm.came(2), table.other.came(1)]);
  await table.settled();
  expect(table.player.storyOf(SCOUT)).toEqual(['map']);
  // The GM has each of the two, and the others the one they are sent.
  expect(table.gm.storyOf(SCOUT)).toEqual(['map', 'map']);
  expect(table.other.storyOf(SCOUT)).toEqual(['map']);
});

describe('told later', () => {
  afterEach(() => jest.restoreAllMocks());
  const toldLater = async () => {
    for (let tries = 0; mapsWithUntoldNews().includes(table.mapId); tries += 1) {
      if (tries > 80) throw new Error('never told');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await table.settled();
  };

  it('a change of a hidden token is still the GM’s alone', async () => {
    await startWith([scout(), goblin(5, 5, { visible: false })], PLAIN);
    table.gm.clear();
    const failing = failReadsOfTellings(1);
    await table.told(() => put({ name: 'Renamed' }));
    expect(failing.calls).toBe(1);
    await toldLater();
    expect(table.gm.storyOf(GOBLIN)).toEqual(['map']);
    await expectNobodyTold();
  });

  it('a refused drop of a hidden token is still the GM’s alone', async () => {
    await startWith([scout(), goblin(5, 5, { visible: false })], PLAIN);
    table.gm.client.emit('token.move.start', { mapId: table.mapId, tokenId: GOBLIN });
    table.gm.client.emit('token.move', { mapId: table.mapId, tokenId: GOBLIN, x: 6, y: 5 });
    await table.received('gm');
    const failing = failReadsOfTellings(1);
    await table.told(() => table.gm.client.emit('token.move.end', { mapId: table.mapId, tokenId: GOBLIN, x: 900, y: 5 }), { gm: 2 });
    expect(failing.calls).toBe(1);
    await toldLater();
    await expectNobodyTold();
  });
});

it('a token with no place is put down as they may have it, or without a word', async () => {
  const lost = (over: Record<string, unknown> = {}) => ({ ...goblin(0, 0, over), position: { x: 'lost', y: 1 } as never });
  const drop = async (sent: number) => {
    await table.told(() => table.gm.client.emit('token.move.end', { mapId: table.mapId, tokenId: GOBLIN, x: 5, y: 5 }), sent);
    expect(table.gm.storyOf(GOBLIN)).toEqual(['moved 5,5']);
  };
  await startWith([scout(), lost({ visible: false })], PLAIN);
  await drop(0);
  await expectNobodyTold();
  await startWith([scout(), lost()], PLAIN);
  await drop(2);
  for (const member of table.members()) expect(member.storyOf(GOBLIN)).toEqual(['moved 5,5', 'map']);
});
