/**
 * A drop that is not made leaves the token where it stands on every screen,
 * the mover's own included, which has drawn it where it was dropped: whatever
 * it was refused for, and whether or not its pick-up was let in.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { foggedTable, soon, token, type FoggedTable, type Listener } from '../../__tests__/helpers/foggedTable';
import { NOT_MADE } from '../../services/changeThatWaits';
import { MAP_TURN_LIMITS, withMapsLocked } from '../../utils/mapTokens';
import * as spiritLayer from '../../utils/spirit-layer';
import { WAITING_AT_MOST } from '../../utils/turnQueue';
import { DRAGGED_AT_MOST } from '../handlers/tokens';
import { TOO_MANY_WAITING } from '../mapAccess';

jest.setTimeout(30000);

let table: FoggedTable;
beforeAll(async () => { table = await foggedTable('drops-not-made'); });
afterAll(async () => { await table?.close(); });
afterEach(() => { jest.restoreAllMocks(); });

const RAT = 'rat';
const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
const errorsOf = (listener: Listener) => listener.events('error').map(({ data }) => (data as { message: string }).message);
const everyone = () => [table.gm, ...table.members()];

/** The rat, picked up by the GM and carried from 3,3 to 4,3 on everybody's screen. */
async function carried(): Promise<void> {
  await table.set({ tokens: [token(RAT, 3, 3)], fogEnabled: false });
  table.gm.client.emit('token.move.start', { mapId: table.mapId, tokenId: RAT });
  await pause(80);
  table.gm.client.emit('token.move', { mapId: table.mapId, tokenId: RAT, x: 4, y: 3 });
  for (const member of table.members()) expect(await member.toldOf(RAT, 2)).toEqual(['start', 'moved 4,3']);
}

it.each<[string, Record<string, unknown>]>([
  ['no map', {}], ['nothing for its map', { mapId: null }], ['an empty map', { mapId: '' }], ['a number for its map', { mapId: 7 }],
])('one that names %s is put back from where it was carried', async (_what, named) => {
  await carried();
  table.gm.client.emit('token.move.end', { tokenId: RAT, x: 6, y: 3, ...named });
  for (const member of everyone()) await soon(() => member.storyOf(RAT).at(-1) === 'moved 3,3');
  expect(everyone().map((member) => member.storyOf(RAT).at(-1))).toEqual(everyone().map(() => 'moved 3,3'));
  expect(errorsOf(table.gm)).toEqual(['Invalid token move data']);
  expect((await table.stored(RAT))?.position).toEqual({ x: 3, y: 3 });
});

it('one is put back on the mover’s screen where its pick-up was refused as well, and both refusals are told', async () => {
  await table.set({ tokens: [token(RAT, 3, 3)], fogEnabled: false });
  const second = await table.connect('gm');
  let found = () => { /* set below */ };
  const named = jest.spyOn(spiritLayer, 'tokenNamed').mockReturnValueOnce(new Promise((resolve) => { found = () => { resolve(undefined); }; }));
  for (let i = 0; i <= WAITING_AT_MOST; i += 1) second.client.emit('token.move.start', { mapId: table.mapId, tokenId: `none-${i}` });
  await soon(() => named.mock.calls.length > 0);
  second.client.emit('ping');
  await second.came(1, 'pong');
  await pause(100);
  table.gm.client.emit('token.move.start', { mapId: table.mapId, tokenId: RAT });
  table.gm.client.emit('token.move.end', { mapId: table.mapId, tokenId: RAT, x: 6, y: 3 });
  expect(await table.gm.toldOf(RAT, 1)).toEqual(['moved 3,3']);
  expect(errorsOf(table.gm)).toEqual([TOO_MANY_WAITING.refused, TOO_MANY_WAITING.refused]);
  found();
  await second.came(WAITING_AT_MOST + 1, 'error');
  second.client.disconnect();
  for (const member of table.members()) expect(member.storyOf(RAT)).toEqual([]);
});

it('one whose turn on the map never came is put back once the map can be told of', async () => {
  await carried();
  let letGo = () => { /* set below */ };
  const held = new Promise<void>((resolve) => { letGo = resolve; });
  const holding = withMapsLocked([table.mapId], async () => { await held; });
  await pause(50);
  jest.replaceProperty(MAP_TURN_LIMITS, 'waitMs', 200);
  table.gm.client.emit('token.move.end', { mapId: table.mapId, tokenId: RAT, x: 6, y: 3 });
  await table.gm.came(1, 'error');
  expect(errorsOf(table.gm)).toEqual([NOT_MADE.tooLong]);
  await pause(300);
  letGo();
  await holding;
  // By the map, or by itself: their screens have it where it stands.
  for (const member of everyone()) {
    await soon(() => ['map', 'moved 3,3'].includes(member.storyOf(RAT).at(-1) ?? ''));
    expect(['map', 'moved 3,3']).toContain(member.storyOf(RAT).at(-1));
  }
  expect((await table.stored(RAT))?.position).toEqual({ x: 3, y: 3 });
});

it('the first of more than a page may carry goes back, and the rest are carried on', async () => {
  const ids = Array.from({ length: DRAGGED_AT_MOST + 1 }, (_, i) => `rat-${i}`);
  await table.set({ tokens: ids.map((id, i) => token(id, i % 20, 1 + Math.floor(i / 20))), fogEnabled: false });
  table.gm.client.emit('token.move.start', { mapId: table.mapId, tokenId: ids[0] });
  await pause(80);
  table.gm.client.emit('token.move', { mapId: table.mapId, tokenId: ids[0], x: 5, y: 5 });
  expect(await table.player.toldOf(ids[0], 2)).toEqual(['start', 'moved 5,5']);
  for (const id of ids.slice(1)) table.gm.client.emit('token.move.start', { mapId: table.mapId, tokenId: id });
  expect(await table.player.toldOf(ids[0], 3)).toEqual(['start', 'moved 5,5', 'moved 0,1']);
  await table.player.toldOf(ids[DRAGGED_AT_MOST], 1);
  table.gm.client.emit('token.move', { mapId: table.mapId, tokenId: ids[0], x: 6, y: 6 });
  await pause(80);
  table.gm.client.emit('token.move', { mapId: table.mapId, tokenId: ids[1], x: 7, y: 7 });
  expect((await table.player.toldOf(ids[1], 2)).at(-1)).toBe('moved 7,7');
  expect(table.player.storyOf(ids[0])).toHaveLength(3);
});
