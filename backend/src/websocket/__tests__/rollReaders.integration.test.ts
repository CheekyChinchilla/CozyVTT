/**
 * Who has a roll the GM made for a creature only some members see, once the
 * page is loaded again: those who were told of it as it was made, and whoever
 * is the GM when the log is read. A creature shown later, a member who comes
 * later and a GM who has given up the seat change nothing for anyone else.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { foggedTable, token, type FoggedTable, type Listener, type Sent, type StoredToken, type Who } from '../../__tests__/helpers/foggedTable';
import { prisma } from '../../__tests__/helpers/db';
import { ON_ITS_WAY_MS } from '../../__tests__/helpers/soon';
import { clearState } from '../initiativeState';
import { applyRoleToLiveSockets } from '../utils';

jest.setTimeout(30000);

const GOBLIN = 'goblin';
const NAME = 'Bog lurker';
/** A wall from top to bottom of the map, between columns 9 and 10. */
const WALL = { id: 'wall-1', x1: 500, y1: 0, x2: 500, y2: 500, type: 'wall' };
const LIT = { fogEnabled: false, lightingEnabled: true, globalIllumination: true, wallSegments: [WALL] };
const ROLES = { gm: 'GM', player: 'PLAYER', other: 'PLAYER', spectator: 'SPECTATOR' } as const;

type Roll = Record<string, unknown> & { id: string; secret: boolean };
const EVERYONE: Who[] = ['gm', 'player', 'other', 'spectator'];

let table: FoggedTable;
beforeAll(async () => { table = await foggedTable('roll-readers'); });
afterEach(async () => {
  clearState(table.campaignId);
  await prisma.diceRoll.deleteMany({ where: { campaignId: table.campaignId } });
});
afterAll(async () => { await table?.close(); });

const goblin = (x: number, y: number, over: Record<string, unknown> = {}): StoredToken => token(GOBLIN, x, y, { name: NAME, ...over });
/** A token of a player's, on the left of the wall. */
const of = (who: Who, over: Record<string, unknown> = {}) => token(`${who}-token`, 3, 3, { controlledBy: table.ids[who], ...over });

/** The dice log as a member's page loads it. */
async function log(who: Who): Promise<Roll[]> {
  const res = await table.rest[who].get(`/api/campaigns/${table.campaignId}/dice-rolls`);
  expect(res.status).toBe(200);
  // No list of readers in any answer, and a count of what is in it alone.
  expect(JSON.stringify(res.body)).not.toContain('readerIds');
  expect(res.body.pagination.total).toBe(res.body.rolls.length);
  return res.body.rolls;
}
/** Whose log holds a roll that names the creature. */
async function logged(): Promise<Who[]> {
  const logs = await Promise.all(EVERYONE.map(async (who) => ({ who, rolls: await log(who) })));
  return logs.filter(({ rolls }) => JSON.stringify(rolls).includes(NAME)).map(({ who }) => who);
}
const heard = () => EVERYONE.filter((who) => table[who].events('dice.rolled', 'dice.rolled.secret').length > 0);

/** The GM's roll from the creature, told to them and to those `sent` names. */
async function roll(over: Record<string, unknown> = {}, sent: Sent = {}): Promise<void> {
  const answer = await table.told(() => table.gm.client.timeout(ON_ITS_WAY_MS).emitWithAck('dice.roll', { expression: '1d20+4', characterName: NAME, purpose: 'Bite', tokenId: GOBLIN, mapId: table.mapId, ...over }), sent);
  expect(answer).toMatchObject({ ok: true });
}
/** An initiative roll, told to the GM and to these others. The order it changes comes beside it. */
async function initiative(who: Who, tokenId: string, ...others: Listener[]): Promise<void> {
  const rolls = ['dice.rolled', 'dice.rolled.secret'];
  const before = table.gm.events(...rolls).length;
  table[who].client.emit('initiative.roll', { tokenId, mapId: table.mapId });
  await Promise.all([table.gm.came(before + 1, ...rolls), ...others.map((listener) => listener.came(1, ...rolls))]);
  await table.settled();
}
/** The lit map, the creature and the first player's token on one side of its wall. */
const seenByOne = () => table.set({ tokens: [of('player'), goblin(5, 5)], ...LIT });
/** The rolls whose list of readers is null: those `secret` alone decides. */
const withoutReaders = () => prisma.diceRoll.count({ where: { campaignId: table.campaignId, readerIds: { equals: null } } });

describe('a roll some members were told of', () => {
  it('is in their log and the GM’s as it was told, and in nobody else’s', async () => {
    await seenByOne();
    await roll({}, { player: 1 });
    expect(heard()).toEqual(['gm', 'player']);
    expect(await logged()).toEqual(['gm', 'player']);
    // As it was told, field for field, each to their own.
    const [[toPlayer]] = [table.player.events('dice.rolled')];
    expect(await log('player')).toEqual([toPlayer.data]);
    expect(toPlayer.data).toMatchObject({ secret: false });
    expect(await log('gm')).toEqual([table.gm.events('dice.rolled')[0].data]);
    expect(await log('gm')).toMatchObject([{ secret: true, heardBySome: true }]);
  });

  it('is in every player’s log who saw the creature, with a spectator there who did not', async () => {
    await table.set({ tokens: [of('player'), of('other', { position: { x: 4, y: 6 } }), goblin(5, 5)], ...LIT });
    await roll({}, { player: 1, other: 1 });
    expect(heard()).toEqual(['gm', 'player', 'other']);
    expect(await logged()).toEqual(['gm', 'player', 'other']);
    expect(await log('spectator')).toEqual([]);
  });

  it('stays out of everyone else’s log once the creature is shown to them', async () => {
    await seenByOne();
    await roll();
    expect((await table.told(() => table.rest.gm.put(`/api/campaigns/${table.campaignId}/maps/${table.mapId}`).send({ lightingEnabled: false }), 2)).status).toBe(200);
    expect(table.other.holds(GOBLIN)).toBe(true);
    expect(await logged()).toEqual(['gm', 'player']);
    await roll({ purpose: 'Claw' });
    expect((await log('other')).map((r) => r.purpose)).toEqual(['Claw']);
  });

  it('stays in the log of one who no longer sees the creature', async () => {
    await seenByOne();
    await roll();
    await table.set({ tokens: [of('player'), goblin(15, 5)], ...LIT });
    expect(await logged()).toEqual(['gm', 'player']);
  });

  it('is not read by one who comes to the table later', async () => {
    const seat = { userId: table.ids.other, campaignId: table.campaignId };
    await prisma.campaignMembership.delete({ where: { userId_campaignId: seat } });
    try {
      // Nobody but the first player and a spectator was there.
      await seenByOne();
      await roll();
    } finally {
      await prisma.campaignMembership.create({ data: { ...seat, role: 'PLAYER', characterIds: [] } });
    }
    expect(await logged()).toEqual(['gm', 'player']);
  });

  it('is not read by one who has been removed from the campaign', async () => {
    const seat = { userId: table.ids.player, campaignId: table.campaignId };
    await seenByOne();
    await roll();
    await prisma.campaignMembership.delete({ where: { userId_campaignId: seat } });
    try {
      const { status, body } = await table.rest.player.get(`/api/campaigns/${table.campaignId}/dice-rolls`);
      expect([403, 404]).toContain(status);
      expect(JSON.stringify(body)).not.toContain(NAME);
    } finally {
      await prisma.campaignMembership.create({ data: { ...seat, role: 'PLAYER', characterIds: [] } });
    }
  });

  it('is read again by one who was told of it, removed and then added back', async () => {
    const seat = { userId: table.ids.player, campaignId: table.campaignId };
    await seenByOne();
    await roll();
    const before = await log('player');
    expect(before).toMatchObject([{ secret: false }]);
    await prisma.campaignMembership.delete({ where: { userId_campaignId: seat } });
    await prisma.campaignMembership.create({ data: { ...seat, role: 'PLAYER', characterIds: [] } });
    expect(await log('player')).toEqual(before);
    expect(await logged()).toEqual(['gm', 'player']);
  });

  it('stays in the log of a player who was told of it and is a spectator now', async () => {
    const seat = { userId_campaignId: { userId: table.ids.player, campaignId: table.campaignId } };
    await seenByOne();
    await roll();
    const before = await log('player');
    await prisma.campaignMembership.update({ where: seat, data: { role: 'SPECTATOR' } });
    try {
      expect(await log('player')).toEqual(before);
      expect(await logged()).toEqual(['gm', 'player']);
    } finally {
      await prisma.campaignMembership.update({ where: seat, data: { role: 'PLAYER' } });
    }
  });

  it('keeps to the GM and its roller on 1.9.0, which does not read who else may', async () => {
    await seenByOne();
    await roll();
    const in190 = (userId: string) => prisma.diceRoll.count({ where: { campaignId: table.campaignId, OR: [{ secret: false }, { secret: true, userId }] } });
    expect(await Promise.all(EVERYONE.map((who) => in190(table.ids[who])))).toEqual([1, 0, 0, 0]);
  });
});

describe('when the GM’s seat goes to another member', () => {
  const seat = (userId: string) => table.rest.gm.put(`/api/campaigns/${table.campaignId}/gm`).send({ userId });
  afterEach(async () => {
    for (const who of EVERYONE) {
      await prisma.campaignMembership.update({ where: { userId_campaignId: { userId: table.ids[who], campaignId: table.campaignId } }, data: { role: ROLES[who] } });
      await applyRoleToLiveSockets(table.ids[who], table.campaignId, ROLES[who]);
    }
  });

  it.each<[string, () => Promise<void>, Who[]]>([
    ['a creature no player saw', () => table.set({ tokens: [of('player'), goblin(5, 5)] }), ['other']],
    ['one some of them saw', () => seenByOne(), ['player', 'other']],
  ])('a roll for %s is the new GM’s, and no longer the one’s who made it', async (_what, set, readers) => {
    await set();
    await roll();
    expect((await seat(table.ids.other)).status).toBe(200);
    expect(await logged()).toEqual(readers);
    expect(await log('gm')).toEqual([]);
    expect(await log('other')).toMatchObject([{ secret: true }]);
  });

  it('a roll they asked to be secret stays theirs, as any secret roll does', async () => {
    await table.set({ tokens: [of('player'), goblin(5, 5)], fogEnabled: false });
    await roll({ secret: true });
    expect((await seat(table.ids.other)).status).toBe(200);
    expect(await logged()).toEqual(['gm', 'other']);
  });
});

describe('with nobody but the GM in the campaign yet', () => {
  const others = () => ({ campaignId: table.campaignId, userId: { not: table.ids.gm } });
  const alone = async (map: Parameters<FoggedTable['set']>[0]) => {
    await table.set(map);
    await prisma.campaignMembership.deleteMany({ where: others() });
  };
  const back = () => prisma.campaignMembership.createMany({
    data: (['player', 'other', 'spectator'] as const).map((who) => ({ userId: table.ids[who], campaignId: table.campaignId, role: ROLES[who], characterIds: [] })), skipDuplicates: true,
  });
  afterEach(async () => { await back(); });
  const kinds: Array<[string, () => Promise<void>]> = [['a roll', () => roll()], ['an initiative roll', () => initiative('gm', GOBLIN)]];

  it.each(kinds)('%s for a creature in the clear is an open one, which those who come later read', async (_what, make) => {
    await alone({ tokens: [goblin(5, 5)], fogEnabled: false });
    await make();
    expect(table.gm.events('dice.rolled')).toMatchObject([{ data: { secret: false } }]);
    await back();
    expect(await logged()).toEqual(EVERYONE);
    expect(await withoutReaders()).toBe(1);
  });

  it.each(kinds.flatMap(([what, make]) => ([
    [what, 'under the fog', make, { tokens: [goblin(5, 5)] }],
    [what, 'the GM has hidden', make, { tokens: [goblin(5, 5, { visible: false })], fogEnabled: false }],
    [what, 'on the spirit plane', make, { tokens: [goblin(5, 5, { layer: 'spirit' })], fogEnabled: false }],
  ] as Array<[string, string, () => Promise<void>, Parameters<FoggedTable['set']>[0]]>)))('%s for one %s stays the GM’s', async (_what, _where, make, map) => {
    await alone(map);
    await make();
    expect(table.gm.events('dice.rolled')).toMatchObject([{ data: { secret: true } }]);
    await back();
    expect(await logged()).toEqual(['gm']);
  });

  it('a roll in the dark of a lit map stays the GM’s, and one for a creature in the order is open', async () => {
    await alone({ tokens: [goblin(5, 5)], ...LIT });
    await roll();
    await initiative('gm', GOBLIN);
    await roll({ purpose: 'Claw' });
    await back();
    expect((await log('other')).map((r) => r.purpose)).toEqual(['Claw', `${NAME} Initiative`]);
  });
});

describe('an initiative roll', () => {
  const spirits = (): Promise<void> => table.set({ tokens: [of('player', { layer: 'spirit' }), goblin(5, 5, { layer: 'spirit' })], fogEnabled: false });

  it('the GM makes for a creature some orders list is told to those, and kept for them', async () => {
    await spirits();
    await initiative('gm', GOBLIN, table.player);
    expect(heard()).toEqual(['gm', 'player']);
    expect(table.player.events('dice.rolled')).toEqual([{ event: 'dice.rolled', data: expect.objectContaining({ characterName: NAME, secret: false }) }]);
    expect(table.player.heardOf('heardBySome')).toBe(false);
    expect(table.gm.events('dice.rolled')).toEqual([{ event: 'dice.rolled', data: expect.objectContaining({ secret: true, heardBySome: true }) }]);
    expect(await logged()).toEqual(['gm', 'player']);
    expect(await log('player')).toEqual([table.player.events('dice.rolled')[0].data]);
  });

  it.each<[string, () => Promise<void>]>([
    ['no order lists', () => table.set({ tokens: [of('player'), goblin(5, 5)] })],
    ['some orders list', spirits],
  ])('the GM makes for one %s is listed on their other pages, without the window the page it was made on opens', async (_what, set) => {
    const second = await table.connect('gm');
    try {
      await set();
      second.clear();
      await initiative('gm', GOBLIN, second);
      const [mine] = table.gm.events('dice.rolled', 'dice.rolled.secret');
      expect(mine).toMatchObject({ event: 'dice.rolled', data: { characterName: NAME, secret: true } });
      expect(second.events('dice.rolled', 'dice.rolled.secret')).toEqual([
        { event: 'dice.rolled.secret', data: { ...(mine.data as Record<string, unknown>), originalRoller: table.ids.gm, isAuditView: true } },
      ]);
      expect(table.gm.events('dice.rolled', 'dice.rolled.secret')).toHaveLength(1);
    } finally {
      second.client.disconnect();
    }
  });

  it('the GM makes that everyone is told of is an open one on each of their pages', async () => {
    const second = await table.connect('gm');
    try {
      await table.set({ tokens: [of('player'), goblin(5, 5)], fogEnabled: false });
      second.clear();
      await initiative('gm', GOBLIN, second);
      expect(second.events('dice.rolled', 'dice.rolled.secret')).toEqual(table.gm.events('dice.rolled', 'dice.rolled.secret'));
      expect(second.events('dice.rolled')).toHaveLength(1);
    } finally {
      second.client.disconnect();
    }
  });

  it('the GM makes for one no order lists is the GM’s alone', async () => {
    await table.set({ tokens: [of('player'), goblin(5, 5)] });
    await initiative('gm', GOBLIN);
    expect(heard()).toEqual(['gm']);
    expect(table.gm.heardOf('heardBySome')).toBe(false);
    expect(await logged()).toEqual(['gm']);
    expect(await withoutReaders()).toBe(0);
  });

  it('names an obscured creature to nobody but the GM who rolls it', async () => {
    await table.set({ tokens: [of('player', { layer: 'spirit' }), goblin(5, 5, { layer: 'spirit', obscured: true })], fogEnabled: false });
    await initiative('gm', GOBLIN, table.player);
    expect(heard()).toEqual(['gm', 'player']);
    expect(table.player.heardOf(NAME)).toBe(false);
    expect(await log('player')).toMatchObject([{ characterName: 'Unknown creature' }]);
  });

  it('a player makes for their own under the fog is theirs and the GM’s, as before', async () => {
    await table.set({ tokens: [of('player', { name: NAME }), goblin(5, 5)] });
    await table.told(() => table.gm.client.emit('initiative.add', { tokenId: 'player-token', mapId: table.mapId }));
    await initiative('player', 'player-token', table.player);
    expect(heard()).toEqual(['gm', 'player']);
    expect(table.player.events('dice.rolled')).toEqual([{ event: 'dice.rolled', data: expect.objectContaining({ secret: true }) }]);
    expect(await logged()).toEqual(['gm', 'player']);
    expect(await log('player')).toMatchObject([{ secret: true }]);
    expect(await withoutReaders()).toBe(1);
  });
});

it('a roll everyone is told of, one asked to be secret and a player’s are stored without readers', async () => {
  await table.set({ tokens: [of('player'), goblin(5, 5)], fogEnabled: false });
  await roll();
  await roll({ secret: true });
  await table.player.client.timeout(ON_ITS_WAY_MS).emitWithAck('dice.roll', { expression: '1d4', secret: true });
  await table.player.client.timeout(ON_ITS_WAY_MS).emitWithAck('dice.roll', { expression: '1d4' });
  expect(await withoutReaders()).toBe(4);
});
