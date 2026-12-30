/**
 * A roll the GM makes from a token reaches the players who are sent that
 * token, live and in the dice history, and nobody else but the GM. The GM's
 * page says which token a roll is from; the server decides who has it.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { foggedTable, square, token, type FoggedTable, type Listener, type Sent, type StoredToken, type Who } from '../../__tests__/helpers/foggedTable';
import { prisma } from '../../__tests__/helpers/db';
import { ON_ITS_WAY_MS } from '../../__tests__/helpers/soon';
import { prisma as appPrisma } from '../../config/database';
import { clearState } from '../initiativeState';
import { applyRoleToLiveSockets } from '../utils';

jest.setTimeout(30000);

const GOBLIN = 'goblin';
const NAME = 'Bog lurker';
/** A wall from top to bottom of the map, between columns 9 and 10. */
const WALL = { id: 'wall-1', x1: 500, y1: 0, x2: 500, y2: 500, type: 'wall' };
const LIT = { fogEnabled: false, lightingEnabled: true, globalIllumination: true, wallSegments: [WALL] };

let table: FoggedTable;
beforeAll(async () => { table = await foggedTable('token-rolls'); });
afterEach(async () => {
  clearState(table.campaignId);
  await prisma.diceRoll.deleteMany({ where: { campaignId: table.campaignId } });
});
afterAll(async () => { await table?.close(); });

const goblin = (x: number, y: number, over: Record<string, unknown> = {}): StoredToken => token(GOBLIN, x, y, over);
/** The player's own token, on the left of the wall. */
const scout = (over: Record<string, unknown> = {}) => token('scout', 3, 3, { controlledBy: table.ids.player, ...over });

type Answer = { ok: true; id: string } | { ok: false; error: string };
const EVERYONE: Who[] = ['gm', 'player', 'other', 'spectator'];

const ask = (who: Who, over: Record<string, unknown> = {}): Promise<Answer> => (
  table[who].client.timeout(ON_ITS_WAY_MS).emitWithAck('dice.roll', { expression: '1d20+4', characterName: NAME, purpose: 'Bite', ...over }));
/** A roll that is made, told to the GM and to those `sent` names. */
const roll = (who: Who, over: Record<string, unknown>, sent: Sent) => table.told(() => ask(who, over), sent);
/** The GM's roll from the creature, as the page sends it from Roll... */
const bite = (over: Record<string, unknown> = {}, sent: Sent = {}) => roll('gm', { tokenId: GOBLIN, mapId: table.mapId, ...over }, sent);
/** The same, with a page that is no part of the table told of it too. */
const biteBeside = (page: Listener, over: Record<string, unknown> = {}) => table.told(async () => {
  await ask('gm', { tokenId: GOBLIN, mapId: table.mapId, ...over });
  await Promise.all([page.came(1, 'dice.rolled', 'dice.rolled.secret'), table.gm.came(1, 'dice.rolled')]);
});
/** Who was sent a roll as it was made. */
const heard = () => EVERYONE.filter((who) => (table[who] as Listener).events('dice.rolled', 'dice.rolled.secret').length > 0);
/** Whose dice history holds the creature's name. */
async function logged(): Promise<Who[]> {
  const bodies = await Promise.all(EVERYONE.map(async (who) => ({ who, res: await table.rest[who].get(`/api/campaigns/${table.campaignId}/dice-rolls`) })));
  expect(bodies.map(({ res }) => res.status)).toEqual([200, 200, 200, 200]);
  return bodies.filter(({ res }) => JSON.stringify(res.body).includes(NAME)).map(({ who }) => who);
}

type Setting = Parameters<FoggedTable['set']>[0];

describe('a roll from a creature no player is sent', () => {
  it.each<[string, () => Setting]>([
    ['under the fog', () => ({ tokens: [scout(), goblin(5, 5)] })],
    ['under the fog of a lit map', () => ({ tokens: [scout(), goblin(5, 5)], ...LIT, fogEnabled: true })],
    ['that is hidden', () => ({ tokens: [scout(), goblin(5, 5, { visible: false })], fogEnabled: false })],
    ['on the spirit plane', () => ({ tokens: [scout(), goblin(5, 5, { layer: 'spirit' })], fogEnabled: false })],
    ['out of everyone’s sight', () => ({ tokens: [scout(), goblin(15, 5)], ...LIT })],
    ['that has gone', () => ({ tokens: [scout()], fogEnabled: false })],
  ])('goes to the GM alone, for one %s', async (_what, setting) => {
    await table.set(setting());
    expect(await bite()).toMatchObject({ ok: true });
    expect(heard()).toEqual(['gm']);
    for (const member of table.members()) expect(member.events()).toEqual([]);
    expect(table.gm.events('dice.rolled')).toEqual([{ event: 'dice.rolled', data: expect.objectContaining({ characterName: NAME, secret: true }) }]);
    expect(table.gm.heardOf('heardBySome')).toBe(false);
    expect(await logged()).toEqual(['gm']);
  });

  it('goes to the GM alone, for one on a map being prepared', async () => {
    const { id } = await table.anotherMap({ fogEnabled: false, tokens: [goblin(5, 5)] as never });
    await table.set({ tokens: [scout()], fogEnabled: false });
    await bite({ mapId: id });
    expect(heard()).toEqual(['gm']);
    expect(await logged()).toEqual(['gm']);
  });

  it('stays the GM’s once the creature is revealed, and the next one is everyone’s', async () => {
    await table.set({ tokens: [scout(), goblin(5, 5)] });
    await bite();
    await table.told(() => table.gm.client.emit('fog:operation', { mapId: table.mapId, operation: { op: 'reveal_all' } }), { player: 2, other: 3, spectator: 3 });
    expect(table.player.holds(GOBLIN)).toBe(true);
    expect(await logged()).toEqual(['gm']);
    await bite({}, 1);
    expect(heard()).toEqual(EVERYONE);
    expect(await logged()).toEqual(EVERYONE);
    const { body } = await table.rest.player.get(`/api/campaigns/${table.campaignId}/dice-rolls`);
    expect(body).toMatchObject({ rolls: [{ secret: false }], pagination: { total: 1 } });
  });

  it('goes to another GM’s page as a secret roll', async () => {
    const seat = (role: 'GM' | 'PLAYER') => prisma.campaignMembership.update({ where: { userId_campaignId: { userId: table.ids.other, campaignId: table.campaignId } }, data: { role } });
    await table.set({ tokens: [scout(), goblin(5, 5)] });
    await seat('GM');
    try {
      const second = await table.connect('other');
      await biteBeside(second);
      expect(second.events('dice.rolled', 'dice.rolled.secret')).toEqual([
        { event: 'dice.rolled.secret', data: expect.objectContaining({ characterName: NAME, originalRoller: table.ids.gm }) },
      ]);
      second.client.disconnect();
    } finally {
      await seat('PLAYER');
    }
  });
});

describe('a secret roll of the GM’s, with a second page of theirs open', () => {
  it.each<[string, () => Setting, Record<string, unknown>]>([
    ['from a creature no player is sent', () => ({ tokens: [scout(), goblin(5, 5)] }), {}],
    ['from one some players are sent', () => ({ tokens: [scout(), goblin(5, 5)], ...LIT }), {}],
    ['they asked to be secret', () => ({ tokens: [scout(), goblin(5, 5)], fogEnabled: false }), { secret: true }],
  ])('is on it as it is made, for one %s', async (_what, setting, over) => {
    await table.set(setting());
    const second = await table.connect('gm');
    try {
      await biteBeside(second, over);
      const [mine] = table.gm.events('dice.rolled');
      // Told as a secret roll of theirs, once, and without the window the page it was made on opens.
      expect(second.events('dice.rolled', 'dice.rolled.secret')).toEqual([
        { event: 'dice.rolled.secret', data: { ...(mine.data as Record<string, unknown>), originalRoller: table.ids.gm, isAuditView: true } },
      ]);
      expect(table.gm.events('dice.rolled', 'dice.rolled.secret')).toHaveLength(1);
    } finally {
      second.client.disconnect();
    }
  });
});

describe('a roll from a creature every player is sent', () => {
  it.each<[string, () => Setting]>([
    ['in the open', () => ({ tokens: [scout(), goblin(5, 5)], fogEnabled: false })],
    ['on a revealed square', () => ({ tokens: [scout(), goblin(5, 5)], revealed: [square(5, 5)] })],
    ['that is obscured', () => ({ tokens: [scout(), goblin(5, 5, { obscured: true })], fogEnabled: false })],
  ])('goes to the whole table, for one %s', async (_what, setting) => {
    await table.set(setting());
    await bite({}, 1);
    expect(heard()).toEqual(EVERYONE);
    expect(table.player.events('dice.rolled')).toEqual([{ event: 'dice.rolled', data: expect.objectContaining({ secret: false }) }]);
    expect(await logged()).toEqual(EVERYONE);
  });

  it('goes to the whole table for one in the fight, which every order lists, out of their sight', async () => {
    await table.set({ tokens: [scout(), goblin(15, 5)], ...LIT });
    await table.told(() => table.gm.client.emit('initiative.add', { tokenId: GOBLIN, mapId: table.mapId }), 1);
    await bite({}, 1);
    expect(heard()).toEqual(EVERYONE);
    expect(await logged()).toEqual(EVERYONE);
  });

  it('stays secret where the GM’s page asks for it', async () => {
    await table.set({ tokens: [scout(), goblin(5, 5)], fogEnabled: false });
    await bite({ secret: true });
    expect(heard()).toEqual(['gm']);
    expect(await logged()).toEqual(['gm']);
  });
});

describe('a roll from a creature some players are sent', () => {
  it('goes to those who see it, and is kept for them and the GM', async () => {
    await table.set({ tokens: [scout(), goblin(5, 5)], ...LIT });
    await bite({}, { player: 1 });
    expect(heard()).toEqual(['gm', 'player']);
    expect(table.player.events('dice.rolled')).toEqual([{ event: 'dice.rolled', data: expect.objectContaining({ characterName: NAME, secret: false }) }]);
    // The GM is told that some heard it, and the players nothing of the others.
    expect(table.gm.events('dice.rolled')).toEqual([{ event: 'dice.rolled', data: expect.objectContaining({ secret: true, heardBySome: true }) }]);
    expect(table.player.heardOf('heardBySome')).toBe(false);
    expect(await logged()).toEqual(['gm', 'player']);
  });

  it('goes to those on the spirit plane, of a spirit', async () => {
    await table.set({ tokens: [scout({ layer: 'spirit' }), goblin(5, 5, { layer: 'spirit' })], fogEnabled: false });
    await bite({}, { player: 1 });
    expect(heard()).toEqual(['gm', 'player']);
    expect(await logged()).toEqual(['gm', 'player']);
  });
});

describe('a roll whose GM hands the seat over while it waits', () => {
  const seat = (userId: string) => table.rest.gm.put(`/api/campaigns/${table.campaignId}/gm`).send({ userId });
  afterEach(async () => {
    jest.restoreAllMocks();
    await prisma.campaignMembership.updateMany({ where: { campaignId: table.campaignId, role: 'GM' }, data: { role: 'PLAYER' } });
    await prisma.campaignMembership.update({ where: { userId_campaignId: { userId: table.ids.gm, campaignId: table.campaignId } }, data: { role: 'GM' } });
    for (const who of EVERYONE) await applyRoleToLiveSockets(table.ids[who], table.campaignId, who === 'gm' ? 'GM' : who === 'spectator' ? 'SPECTATOR' : 'PLAYER');
  });

  /** The GM's roll, whose next read of `from` answers once `newGm` has the seat. It is told to them and to `others`. */
  async function biteAsTheSeatGoesTo(newGm: Who, from: 'user' | 'map', ...others: Who[]): Promise<void> {
    const model: { findUnique: (...args: never[]) => unknown } = appPrisma[from];
    const read = model.findUnique.bind(model);
    jest.spyOn(model, 'findUnique').mockImplementationOnce(async (...args) => {
      const answer = await read(...args);
      expect((await seat(table.ids[newGm])).status).toBe(200);
      return answer;
    });
    const rolled = async () => {
      const answer = await ask('gm', { tokenId: GOBLIN, mapId: table.mapId });
      await Promise.all((['gm', newGm, ...others] as const).map((who) => table[who].came(1, 'dice.rolled', 'dice.rolled.secret')));
      return answer;
    };
    expect(await table.told(rolled)).toMatchObject({ ok: true });
  }

  /** The events of the roll one page had. */
  const rolls = (who: Who) => table[who].events('dice.rolled', 'dice.rolled.secret').map(({ event }) => event);

  it.each(['user', 'map'] as const)('stays with them and the new GM, for a creature no player is sent (at the read of the %s)', async (from) => {
    await table.set({ tokens: [scout(), goblin(5, 5)] });
    await biteAsTheSeatGoesTo('other', from);
    expect(heard()).toEqual(['gm', 'other']);
    expect(rolls('gm')).toEqual(['dice.rolled']);
    expect(rolls('other')).toEqual(['dice.rolled.secret']);
    for (const who of ['player', 'spectator'] as const) expect(table[who].heardOf(NAME)).toBe(false);
    // It is on the page it was made on until that is loaded again: the log is the GM's by now.
    expect(await logged()).toEqual(['other']);
  });

  it.each(['user', 'map'] as const)('goes to the players who see the creature, for one some of them are sent (at the read of the %s)', async (from) => {
    // The old GM has a token of their own there, which sees it too.
    await table.set({ tokens: [scout(), token('guide', 3, 5, { controlledBy: table.ids.gm }), goblin(5, 5)], ...LIT });
    await biteAsTheSeatGoesTo('other', from, 'player');
    expect(heard()).toEqual(['gm', 'player', 'other']);
    expect(rolls('gm')).toEqual(['dice.rolled']);
    expect(rolls('player')).toEqual(['dice.rolled']);
    expect(rolls('other')).toEqual(['dice.rolled.secret']);
    expect(table.spectator.heardOf(NAME)).toBe(false);
    // The old GM's token sees the creature: they read it as a player once they are one when it is decided.
    expect(await logged()).toEqual(from === 'user' ? ['gm', 'player', 'other'] : ['player', 'other']);
  });

  it('is a secret roll to a player who has the seat by then, though they were sent the creature', async () => {
    await table.set({ tokens: [scout(), goblin(5, 5)], ...LIT });
    await biteAsTheSeatGoesTo('player', 'map');
    expect(heard()).toEqual(['gm', 'player']);
    expect(rolls('player')).toEqual(['dice.rolled.secret']);
    expect(await logged()).toEqual(['player']);
  });
});

describe('a player’s roll', () => {
  it('is as they send it, wherever their token stands', async () => {
    await table.set({ tokens: [scout()] });
    await roll('player', { tokenId: 'scout', mapId: table.mapId }, 1);
    expect(heard()).toEqual(EVERYONE);
    expect(await logged()).toEqual(EVERYONE);
  });

  it('is told the same whatever token it names', async () => {
    await table.set({ tokens: [scout(), goblin(5, 5)] });
    const shape = async (tokenId: string) => {
      table.player.clear();
      const { ok } = await roll('player', { expression: '4', tokenId, mapId: table.mapId }, 1);
      expect(heard()).toEqual(EVERYONE);
      return JSON.stringify([ok, table.player.events()]).replace(/"(id|timestamp)":"[^"]*"/g, '"$1"');
    };
    expect(await shape(GOBLIN)).toBe(await shape('no-such-token'));
  });
});

it.each<[string, Record<string, unknown>]>([
  ['no map', { tokenId: GOBLIN }],
  ['no token', { mapId: 'a-map' }],
  ['a token that is no text', { tokenId: 7, mapId: 'a-map' }],
])('a roll naming %s is refused and stored nowhere', async (_what, from) => {
  expect(await ask('gm', from)).toMatchObject({ ok: false, error: expect.stringMatching(/tokenId|mapId/) });
  await table.settled();
  expect(await prisma.diceRoll.count({ where: { campaignId: table.campaignId } })).toBe(0);
});
