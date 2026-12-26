/**
 * A player who names a token they are not sent, in anything they may send,
 * is answered as they are for an id that names nothing: the answer does not
 * say the token is there. It holds under fog of war, for a token the GM
 * hid, and for one out of their sight on a lit map.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { tokenMoveLimiter } from '../shared';
import { foggedTable, soon, square, token, type FoggedTable } from '../../__tests__/helpers/foggedTable';

jest.setTimeout(30000);

let table: FoggedTable;
beforeAll(async () => { table = await foggedTable('fogged-requests'); });
afterAll(async () => { await table?.close(); });

const NOBODY = 'no-such-token';
const LURKER = 'lurker';
const AMBUSHER = 'ambusher';
const ALLY = 'ally';

const tokens = () => [
  token(LURKER, 13, 7), token(AMBUSHER, 3, 3, { visible: false }), token(ALLY, 4, 3, { controlledBy: table.ids.other }),
];
const fogged = () => table.set({ tokens: tokens(), revealed: [3, 4, 5].map((x) => square(x, 3)) });
/** Dark but where the asking player's scout stands, so they see nothing else. */
const lit = () => table.set({ tokens: [...tokens(), token('scout', 0, 0, { controlledBy: table.ids.player })], fogEnabled: false, lightingEnabled: true });

/** Everything a member is answered to one event about a token. A frame of a drag is not answered at all. */
async function answers(who: 'player' | 'spectator', event: string, tokenId: string, body: Record<string, unknown> = {}): Promise<unknown[]> {
  const asker = table[who];
  asker.clear();
  asker.client.emit(event, { mapId: table.mapId, tokenId, ...body });
  if (event !== 'token.move') await asker.came(1);
  await table.received(who);
  const said = asker.events();
  asker.clear();
  return said;
}
const update = async (tokenId: string, body: Record<string, unknown>) => {
  const { status, body: answer } = await table.rest.player.put(`/api/campaigns/${table.campaignId}/maps/${table.mapId}/tokens/${tokenId}`).send(body);
  return { status, answer };
};

describe.each([['under fog', fogged], ['on a lit map', lit]] as const)('a token a player is not sent, %s', (_where, setUp) => {
  it.each([
    ['token.move.start', {}], ['token.move.end', { x: 5, y: 5 }], ['token.move.end', { x: 500, y: 5 }], ['token.move', { x: 5, y: 5 }], ['initiative.roll', {}],
  ])('is no token to %s %j', async (event, body) => {
    await setUp();
    const unknown = await answers('player', event, NOBODY, body);
    expect(unknown).toEqual(event === 'token.move' ? [] : [{ event: 'error', data: { message: 'Token not found' } }]);
    for (const id of [LURKER, AMBUSHER]) expect(await answers('player', event, id, body)).toEqual(unknown);
    expect((await table.stored(LURKER))?.position).toEqual({ x: 13, y: 7 });
    for (const member of [table.gm, table.other]) expect(member.heardOf(LURKER)).toBe(false);
  });

  it.each([[{ position: { x: 5, y: 5 } }], [{ name: 'Mine' }], [{}]])('is no token to the update route with %j', async (body) => {
    await setUp();
    const unknown = await update(NOBODY, body);
    expect(unknown).toEqual({ status: 404, answer: { error: 'Not Found', message: 'Token not found on this map' } });
    for (const id of [LURKER, AMBUSHER]) expect(await update(id, body)).toEqual(unknown);
  });
});

it('a frame off the map says no more of a token under the fog than of none, sent while its pick-ups wait their turn', async () => {
  await fogged();
  const said = async (tokenId: string) => {
    table.player.clear();
    const carry = { mapId: table.mapId, tokenId };
    for (let i = 0; i < 20; i += 1) table.player.client.emit('token.move.start', carry);
    table.player.client.emit('token.move', { ...carry, x: 5, y: 5 });
    for (let i = 0; i < 4; i += 1) {
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      table.player.client.emit('token.move', { ...carry, x: 500, y: 5 });
    }
    // Each pick-up is answered, and no frame is.
    await table.player.came(20, 'error');
    await table.received('player');
    return table.player.events();
  };
  const unknown = await said(NOBODY);
  await new Promise((resolve) => { setTimeout(resolve, 1000); });
  expect(await said(LURKER)).toEqual(unknown);
});

it('frames sent while their pick-ups wait their turn end the drag at the first read, for a token under the fog as for none', async () => {
  await fogged();
  await new Promise((resolve) => { setTimeout(resolve, 1000); });
  // What each frame that is looked at takes from the sender's allowance.
  const allowance = jest.spyOn(tokenMoveLimiter, 'check');
  const lookedAt = async (tokenId: string) => {
    allowance.mockClear();
    const carry = { mapId: table.mapId, tokenId };
    for (let i = 0; i < 20; i += 1) table.player.client.emit('token.move.start', carry);
    for (let i = 0; i < 6; i += 1) {
      table.player.client.emit('token.move', { ...carry, x: 5 + i, y: 5 });
      await new Promise((resolve) => { setTimeout(resolve, 20); });
    }
    await soon(() => allowance.mock.calls.length > 0);
    await table.received('player');
    await new Promise((resolve) => { setTimeout(resolve, 1000); });
    return allowance.mock.calls.length;
  };
  try {
    // One, or on a busy machine the next as well, sent before the first had been read. Not each of the six.
    for (const id of [NOBODY, LURKER, AMBUSHER]) {
      const looks = await lookedAt(id);
      expect(looks).toBeGreaterThan(0);
      expect(looks).toBeLessThan(4);
    }
  } finally {
    allowance.mockRestore();
  }
});

describe('a token a player was sent as they tried to pick it up, and is not any more', () => {
  /** What the player hears of frames sent after a refused pick-up, once the GM has hidden the token and done `then`: `answered` things, and whatever comes after them. */
  const heardAfter = async (then: () => PromiseLike<unknown>, frames: Array<{ x: number; y: number }>, answered: number) => {
    await fogged();
    await new Promise((resolve) => { setTimeout(resolve, 1000); });
    expect(await answers('player', 'token.move.start', ALLY)).toEqual([{ event: 'error', data: { message: 'You do not have permission to move this token' } }]);
    const at = `/api/campaigns/${table.campaignId}/maps/${table.mapId}/tokens/${ALLY}`;
    await table.told(async () => {
      await table.rest.gm.put(at).send({ visible: false, controlledBy: null });
      await then();
    }, { player: 1 });
    table.player.clear();
    for (const { x, y } of frames) {
      table.player.client.emit('token.move', { mapId: table.mapId, tokenId: ALLY, x, y });
      await new Promise((resolve) => { setTimeout(resolve, 60); });
    }
    await table.player.came(answered);
    await table.received('player');
    return table.player.events();
  };
  const at = (id: string) => `/api/campaigns/${table.campaignId}/maps/${table.mapId}/tokens/${id}`;

  it.each([
    ['on the map, then off it', [{ x: 0, y: 0 }, { x: -1, y: 0 }, { x: -1, y: 0 }], 0],
    ['off the map, then on it, then off it', [{ x: -1, y: 0 }, { x: 0, y: 0 }, { x: -1, y: 0 }], 1],
  ])('answers frames %s as one that was deleted does', async (_what, frames, errors) => {
    const there = await heardAfter(() => Promise.resolve(), frames, errors);
    const deleted = await heardAfter(() => table.rest.gm.delete(at(ALLY)).then((res) => { expect(res.status).toBe(200); }), frames, errors);
    expect(there).toEqual(deleted);
    expect(there).toHaveLength(errors);
  });
});

it('a token a player is sent but does not control is refused as theirs to leave', async () => {
  await fogged();
  expect(await answers('player', 'token.move.start', ALLY)).toEqual([{ event: 'error', data: { message: 'You do not have permission to move this token' } }]);
  expect(await answers('player', 'initiative.roll', ALLY)).toEqual([{ event: 'error', data: { message: 'You can only roll initiative for your own token' } }]);
  expect((await update(ALLY, { position: { x: 5, y: 3 } })).status).toBe(403);
});

it('a spectator is answered the same for a token under the fog as for none', async () => {
  await fogged();
  const unknown = await answers('spectator', 'token.move.start', NOBODY);
  expect(await answers('spectator', 'token.move.start', LURKER)).toEqual(unknown);
});

it('the control a player loses while carrying a token under the fog leaves the others in step', async () => {
  await table.set({ tokens: [token('scout', 12, 3, { controlledBy: table.ids.player })], revealed: [square(5, 3)] });
  const carry = { mapId: table.mapId, tokenId: 'scout' };
  table.player.client.emit('token.move.start', carry);
  await new Promise((resolve) => { setTimeout(resolve, 80); });
  await table.told(() => table.player.client.emit('token.move', { ...carry, x: 5, y: 3 }), { other: 2, spectator: 2 });
  expect(table.other.holds('scout')).toBe(true);
  await table.told(() => table.rest.gm.put(`/api/campaigns/${table.campaignId}/maps/${table.mapId}/tokens/scout`).send({ controlledBy: null }), { player: 1 });
  await table.told(() => table.player.client.emit('token.move.end', { ...carry, x: 5, y: 3 }), 1);
  expect(table.player.events('error').map(({ data }) => data)).toEqual([{ message: 'Token not found' }]);
  for (const member of table.members()) expect(member.holds('scout')).toBe(false);
});
