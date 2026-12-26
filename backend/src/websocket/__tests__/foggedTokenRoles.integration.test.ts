/**
 * What a member is sent of the tokens under the fog follows the role they
 * have, from the moment it changes: on a map with fog of war and no dynamic
 * lighting, a player made a spectator loses their own token there and hears
 * no more of it, though it still names them, a spectator made a player is
 * given theirs, and a GM who hands over the seat loses every token the fog
 * hides.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { foggedTable, square, token, type FoggedTable, type Listener, type Sent } from '../../__tests__/helpers/foggedTable';

jest.setTimeout(30000);

let table: FoggedTable;
beforeAll(async () => { table = await foggedTable('fogged-roles'); });
afterAll(async () => { await table?.close(); });

const SCOUT = 'scout';
const LURKER = 'lurker';
const ALLY = 'ally';

/** The player's scout and a lurker under the fog, and an ally in the clear. */
const tokens = () => [token(SCOUT, 12, 3, { controlledBy: table.ids.player }), token(LURKER, 13, 7), token(ALLY, 3, 3)];
const setUp = () => table.set({ tokens: tokens(), revealed: [3, 4].map((x) => square(x, 3)) });
const campaign = () => `/api/campaigns/${table.campaignId}`;

/** The tokens a map just sent holds. */
const sentMap = (listener: Listener) => {
  const maps = listener.events('map.changed').map(({ data }) => (data as { mapData: { tokens: { id: string }[] } }).mapData.tokens.map((t) => t.id).sort());
  return maps.at(-1);
};
const fetchedMap = async (who: 'gm' | 'player' | 'other') => {
  const res = await table.rest[who].get(`${campaign()}/maps/${table.mapId}`);
  expect(res.status).toBe(200);
  return (res.body.map.tokens as { id: string }[]).map((t) => t.id).sort();
};
const makePlayer = (role: 'PLAYER' | 'SPECTATOR') => table.told(async () => {
  expect((await table.rest.gm.put(`${campaign()}/members/${table.ids.player}/role`).send({ role })).status).toBe(200);
}, { gm: 4, player: 4 });
/** Give the GM's seat to another. As with a role, they are told of the change, the members, the map as they now see it and its drawings. */
const seat = (from: 'gm' | 'other', to: 'gm' | 'other') => table.told(async () => {
  expect((await table.rest[from].put(`${campaign()}/gm`).send({ userId: table.ids[to] })).status).toBe(200);
}, { gm: 5, other: 5 });
/** Everything that can happen to a token under the fog, done by whoever is the GM: dragged, dropped, edited, hidden and shown, and its place revealed and covered. */
const stir = async (gm: 'gm' | 'other', tokenId: string) => {
  const at = { mapId: table.mapId, tokenId };
  const { client } = table[gm];
  /** The GM is told of each of these, whoever they are. */
  const told = (count: number): Sent => (gm === 'gm' ? { gm: count } : { gm: 0, [gm]: count });
  client.emit('token.move.start', at);
  await new Promise((resolve) => { setTimeout(resolve, 60); });
  client.emit('token.move', { ...at, x: 14, y: 7 });
  await new Promise((resolve) => { setTimeout(resolve, 60); });
  await table.told(() => client.emit('token.move.end', { ...at, x: 15, y: 7 }), told(1));
  expect((await table.told(() => table.rest[gm].put(`${campaign()}/maps/${table.mapId}/tokens/${tokenId}`).send({ name: 'Stirred' }), told(1))).status).toBe(200);
  await table.told(() => { for (const visible of [false, true]) client.emit('spirit_layer.token.toggle', { ...at, visible }); }, told(4));
};

it('a player made a spectator loses their token under the fog, and is given it back as a player', async () => {
  await setUp();
  expect(await fetchedMap('player')).toEqual([ALLY, SCOUT]);

  await makePlayer('SPECTATOR');
  expect(sentMap(table.player)).toEqual([ALLY]);
  expect(await fetchedMap('player')).toEqual([ALLY]);
  table.player.clear();
  await stir('gm', SCOUT);
  expect(table.player.events()).toEqual([]);
  // Theirs is no more theirs to move than one that is not there.
  await table.told(() => {
    for (const tokenId of [SCOUT, 'no-such-token']) table.player.client.emit('token.move.start', { mapId: table.mapId, tokenId });
  }, { gm: 0, player: 2 });
  expect(table.player.events()).toEqual([1, 2].map(() => ({ event: 'error', data: { message: 'Token not found' } })));

  table.player.clear();
  await makePlayer('PLAYER');
  expect(sentMap(table.player)).toEqual([ALLY, SCOUT]);
  expect(await fetchedMap('player')).toEqual([ALLY, SCOUT]);
  table.player.clear();
  await stir('gm', SCOUT);
  await table.player.came(2, 'token.moved');
  expect(table.player.holds(SCOUT, true)).toBe(true);
  expect(table.player.storyOf(SCOUT)).toContain('moved 15,7');
  for (const member of table.members()) expect(member.heardOf(LURKER)).toBe(false);
});

it('a GM who hands over the seat loses the tokens the fog hides, and the new one is given them', async () => {
  await setUp();
  expect(await fetchedMap('gm')).toEqual([ALLY, LURKER, SCOUT]);
  await seat('gm', 'other');
  try {
    expect([sentMap(table.gm), sentMap(table.other)]).toEqual([[ALLY], [ALLY, LURKER, SCOUT]]);
    expect([await fetchedMap('gm'), await fetchedMap('other')]).toEqual([[ALLY], [ALLY, LURKER, SCOUT]]);
    for (const listener of [table.gm, table.other]) listener.clear();
    await stir('other', LURKER);
    expect(table.gm.events()).toEqual([]);
    expect(table.other.storyOf(LURKER)).toContain('map');
    await table.told(() => table.gm.client.emit('fog:operation', { mapId: table.mapId, operation: { op: 'reveal_all' } }));
    expect(table.gm.events()).toEqual([{ event: 'error', data: { message: 'Only GMs can modify fog of war' } }]);
  } finally {
    await seat('other', 'gm');
  }
  expect(sentMap(table.gm)).toEqual([ALLY, LURKER, SCOUT]);
  expect(sentMap(table.other)).toEqual([ALLY]);
});
