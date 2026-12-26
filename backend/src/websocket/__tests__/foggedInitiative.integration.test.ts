/**
 * The initiative order on a map with fog of war: a combatant under the fog is
 * left off the order players and spectators are sent, with its roll, until
 * the GM reveals the square it stands on, and nothing they are sent says that
 * there is one. The GM's order has every combatant.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { prisma } from '../../__tests__/helpers/db';
import { foggedTable, square, token, type FoggedTable, type Listener } from '../../__tests__/helpers/foggedTable';
import { statementsDuring } from '../../__tests__/helpers/statements';
import type { CombatState } from '../initiativeState';
import { toJson } from '../../utils/prisma-json';
import * as spiritLayer from '../../utils/spirit-layer';

jest.setTimeout(30000);

let table: FoggedTable;
beforeAll(async () => { table = await foggedTable('fogged-order'); });
afterAll(async () => { await table?.close(); });
afterEach(async () => {
  table.gm.client.emit('initiative.end');
  await table.settled();
});

const GOBLIN = 'goblin';
const LURKER = 'lurker';
const ALLY = 'ally';
const SCOUT = 'scout';
/** The revealed squares: columns 2 to 6 of row 3. */
const CLEAR = [2, 3, 4, 5, 6].map((x) => square(x, 3));

type Setting = Omit<Parameters<FoggedTable['set']>[0], 'tokens'>;
const send = (event: string, data: Record<string, unknown> = {}) => table.told(() => table.gm.client.emit(event, { mapId: table.mapId, ...data }));
/** A part of a drag, which the page that sends it is not told of. */
const drag = async (event: 'token.move.start' | 'token.move', data: Record<string, unknown>) => {
  table.gm.client.emit(event, { mapId: table.mapId, ...data });
  await table.settled();
};
const fog = (operation: Record<string, unknown>) => send('fog:operation', { operation });
const put = (tokenId: string, body: Record<string, unknown>) => table.told(async () => {
  expect((await table.rest.gm.put(`/api/campaigns/${table.campaignId}/maps/${table.mapId}/tokens/${tokenId}`).send(body)).status).toBe(200);
});
const editMap = (body: Record<string, unknown>) => table.told(async () => {
  expect((await table.rest.gm.put(`/api/campaigns/${table.campaignId}/maps/${table.mapId}`).send(body)).status).toBe(200);
});

const orders = (listener: Listener) => listener.events('initiative.state').map(({ data }) => data as CombatState);
/** Who each order a member was sent listed, one after another. */
const listed = (listener: Listener) => orders(listener).map(({ combatants }) => combatants.map((c) => c.tokenId));
/** The order a member asking for it is answered with. */
const asked = async (listener: Listener): Promise<CombatState> => {
  const before = orders(listener).length;
  listener.client.emit('initiative.request_state');
  await table.settled();
  const answered = orders(listener).slice(before);
  expect(answered).toHaveLength(1);
  return answered[0];
};
/** The player rolls for the scout, and it has reached them and the GM. */
const rollOfTheirs = async () => {
  table.player.client.emit('initiative.roll', { mapId: table.mapId, tokenId: SCOUT });
  await Promise.all([table.player.came(1, 'dice.rolled'), table.gm.came(1, 'dice.rolled.secret')]);
  await table.settled();
};
const nothingSent = () => { for (const member of table.members()) expect(member.events()).toEqual([]); };

/**
 * A fight on the map: a goblin under the fog who goes first, an ally in the
 * clear, a scout of the player's under the fog, and a lurker under it who goes
 * last. Everything before it is forgotten.
 */
const fight = async (over: { goblin?: Record<string, unknown>; at?: [number, number]; setting?: Setting } = {}) => {
  const [x, y] = over.at ?? [13, 7];
  await table.set({
    revealed: CLEAR, ...over.setting,
    tokens: [token(GOBLIN, x, y, over.goblin), token(ALLY, 3, 3), token(SCOUT, 12, 7, { controlledBy: table.ids.player }), token(LURKER, 15, 1)],
  });
  for (const [tokenId, value] of [[GOBLIN, 20], [ALLY, 15], [SCOUT, 10], [LURKER, 5]] as const) {
    table.gm.client.emit('initiative.add', { mapId: table.mapId, tokenId });
    await send('initiative.set', { tokenId, value });
  }
  await table.settled();
};
const forget = () => { for (const listener of [table.gm, ...table.members()]) listener.clear(); };

describe('while a combatant is under the fog', () => {
  it('nobody but the GM hears of it, and a player has their own', async () => {
    await fight();
    expect(listed(table.gm).at(-1)).toEqual([GOBLIN, ALLY, SCOUT, LURKER]);
    expect(listed(table.player).at(-1)).toEqual([ALLY, SCOUT]);
    expect(listed(table.other).at(-1)).toEqual([ALLY]);
    expect(listed(table.spectator).at(-1)).toEqual([ALLY]);
    for (const member of table.members()) {
      expect([GOBLIN, LURKER].filter((id) => member.heardOf(id))).toEqual([]);
      expect((await asked(member)).combatants.map((c) => c.tokenId)).toEqual(listed(member).at(-1));
    }
    expect([table.other, table.spectator].filter((member) => member.heardOf(SCOUT))).toEqual([]);
  });

  it('a player who joins then is sent the order without it', async () => {
    await fight();
    const page = await table.connect('other');
    try {
      expect((await asked(page)).combatants.map((c) => c.tokenId)).toEqual([ALLY]);
      expect([GOBLIN, LURKER, SCOUT].filter((id) => page.heardOf(id))).toEqual([]);
    } finally {
      page.client.disconnect();
    }
  });

  it('what the GM does with it reaches nobody else, not even as the same order again', async () => {
    await fight();
    forget();
    await send('initiative.set', { tokenId: GOBLIN, value: 18 });
    await put(GOBLIN, { name: 'Renamed', hp: { current: 1, max: 7, temp: 0 }, showHpBar: true });
    await send('initiative.remove', { tokenId: LURKER });
    await send('initiative.add', { tokenId: LURKER });
    await send('initiative.reorder', { orderedTokenIds: [ALLY, GOBLIN, SCOUT, LURKER] });
    expect(orders(table.gm)).toHaveLength(5);
    nothingSent();
  });

  it('a roll for it is the GM’s, in their dice log and in nobody else’s', async () => {
    await fight();
    forget();
    await send('initiative.roll', { tokenId: GOBLIN });
    expect(table.gm.events('dice.rolled')).toHaveLength(1);
    nothingSent();
    const stored = await prisma.diceRoll.findFirstOrThrow({ where: { campaignId: table.campaignId }, orderBy: { rolledAt: 'desc' } });
    expect(stored).toMatchObject({ characterName: `Name of ${GOBLIN}`, secret: true });
  });

  it('a player’s roll for their own there is theirs and the GM’s', async () => {
    await fight();
    forget();
    await rollOfTheirs();
    expect(table.player.events('dice.rolled')).toHaveLength(1);
    expect(table.gm.events('dice.rolled.secret')).toHaveLength(1);
    expect([table.other.events(), table.spectator.events()]).toEqual([[], []]);
  });

  it('a roll for one in the clear is everyone’s', async () => {
    await fight();
    forget();
    await send('initiative.roll', { tokenId: ALLY });
    for (const listener of [table.gm, ...table.members()]) expect(listener.events('dice.rolled')).toHaveLength(1);
  });
});

describe('as the fog comes off it and goes over it', () => {
  const [WITH, WITHOUT] = [[GOBLIN, ALLY], [ALLY]];

  it('it takes its place in the order when its square is revealed, and leaves it when it is hidden', async () => {
    await fight();
    forget();
    const changes = [{ op: 'reveal', cells: [square(13, 7)] }, { op: 'hide', cells: [square(13, 7)] }, { op: 'reveal_all' }, { op: 'hide_all' }];
    for (const [n, change] of changes.entries()) {
      await fog(change);
      await Promise.all(table.members().map((member) => member.came(n + 1, 'initiative.state')));
    }
    await table.settled();
    expect(listed(table.other)).toEqual([WITH, WITHOUT, [GOBLIN, ALLY, SCOUT, LURKER], []]);
    expect(listed(table.player).at(-1)).toEqual([SCOUT]);
    // The token comes with its square, before the order names it.
    const told = table.other.events('token:appeared', 'initiative.state').map(({ event }) => event);
    expect(told.slice(0, 2)).toEqual(['token:appeared', 'initiative.state']);
  });

  it('a reveal that uncovers none of them sends no order', async () => {
    await fight();
    forget();
    await fog({ op: 'reveal', cells: [square(9, 9)] });
    for (const listener of [table.gm, ...table.members()]) expect(orders(listener)).toEqual([]);
  });

  it('it comes in when it is dropped in the clear, not before, and goes when it is dropped under the fog', async () => {
    await fight();
    forget();
    await drag('token.move.start', { tokenId: GOBLIN });
    await drag('token.move', { tokenId: GOBLIN, x: 5, y: 3 });
    expect(table.other.storyOf(GOBLIN)).toEqual(['appeared 5,3', 'moved 5,3']);
    expect(orders(table.other)).toEqual([]);
    await send('token.move.end', { tokenId: GOBLIN, x: 5, y: 3 });
    expect(listed(table.other)).toEqual([WITH]);
    await send('token.move.end', { tokenId: GOBLIN, x: 6, y: 3 });
    expect(listed(table.other)).toEqual([WITH]);
    await send('token.move.end', { tokenId: GOBLIN, x: 13, y: 7 });
    expect(listed(table.other)).toEqual([WITH, WITHOUT]);
  });

  it('it follows an edit of the token’s place, size and controller', async () => {
    await fight({ at: [1, 2] });
    forget();
    await put(GOBLIN, { size: { width: 3, height: 3 } });
    await put(GOBLIN, { size: { width: 1, height: 1 } });
    await put(GOBLIN, { controlledBy: table.ids.other });
    await put(GOBLIN, { controlledBy: null });
    await put(GOBLIN, { position: { x: 4, y: 3 } });
    expect(listed(table.other)).toEqual([WITH, WITHOUT, WITH, WITHOUT, WITH]);
    expect(listed(table.spectator)).toEqual([WITH, WITHOUT, WITH]);
  });

  it('it follows the map’s fog switched off, on, and covered again by a new size', async () => {
    await fight();
    await fog({ op: 'reveal', cells: [square(13, 7)] });
    forget();
    await editMap({ width: 21 });
    expect(listed(table.other)).toEqual([[]]);
    await editMap({ fogEnabled: false });
    expect(listed(table.other)).toEqual([[], [GOBLIN, ALLY, SCOUT, LURKER]]);
    await editMap({ fogEnabled: true });
    expect(listed(table.other)).toEqual([[], [GOBLIN, ALLY, SCOUT, LURKER], []]);
    expect(listed(table.player).at(-1)).toEqual([SCOUT]);
  });

  it('it is left off on a lit map with fog too, in their sight or not, and one the fog has left is listed', async () => {
    await fight({ setting: { lightingEnabled: true, globalIllumination: true } });
    expect(listed(table.player).at(-1)).toEqual([ALLY, SCOUT]);
    expect(listed(table.other).at(-1)).toEqual([ALLY]);
    forget();
    await fog({ op: 'reveal', cells: [square(13, 7)] });
    expect(listed(table.player)).toEqual([[GOBLIN, ALLY, SCOUT]]);
    // Out of the other player's sight, who has no token: it is in the order all the same.
    expect(listed(table.other)).toEqual([WITH]);
    expect(table.other.events('token:appeared', 'token:disappeared')).toEqual([]);
  });

  it('it follows the lighting switched on, which leaves what the fog covers off', async () => {
    await fight();
    forget();
    expect((await table.rest.gm.put(`/api/campaigns/${table.campaignId}/maps/${table.mapId}/lighting`).send({ enabled: true })).status).toBe(200);
    await table.settled();
    for (const member of table.members()) {
      expect([GOBLIN, LURKER].filter((id) => member.heardOf(id))).toEqual([]);
      expect((await asked(member)).combatants.map((c) => c.tokenId)).toEqual(member === table.player ? [ALLY, SCOUT] : [ALLY]);
    }
  });
});

describe('whose turn it is', () => {
  /** What a member was last told of the turn. */
  const turn = (listener: Listener) => {
    const last = orders(listener).at(-1);
    return last && { active: last.active, round: last.round, turn: last.currentTokenId };
  };

  it('is nobody’s for a player while one they are not sent has it, and theirs again after it', async () => {
    await fight();
    forget();
    await send('initiative.start');
    expect(turn(table.gm)).toEqual({ active: true, round: 1, turn: GOBLIN });
    for (const member of table.members()) expect(turn(member)).toEqual({ active: true, round: 1, turn: null });
    await send('initiative.next');
    for (const member of table.members()) expect(turn(member)).toEqual({ active: true, round: 1, turn: ALLY });
    await send('initiative.next');
    expect(turn(table.player)).toEqual({ active: true, round: 1, turn: SCOUT });
    // The scout's turn, which the others are not shown.
    expect(turn(table.other)).toEqual({ active: true, round: 1, turn: null });
    expect(orders(table.other)).toHaveLength(3);
    // From one they are not shown to another: nothing they are sent changes.
    await send('initiative.next');
    expect(turn(table.gm)).toEqual({ active: true, round: 1, turn: LURKER });
    expect(orders(table.other)).toHaveLength(3);
    // And round to the top, of which they are told at the next turn they are sent.
    await send('initiative.next');
    expect(turn(table.gm)).toEqual({ active: true, round: 2, turn: GOBLIN });
    for (const member of table.members()) expect(turn(member)).toEqual({ active: true, round: 1, turn: null });
    for (const member of [table.other, table.spectator]) expect([GOBLIN, LURKER, SCOUT].filter((id) => member.heardOf(id))).toEqual([]);
  });

  it('is shown to be its own once its square is revealed in its turn, and nobody’s once it is hidden', async () => {
    await fight();
    await send('initiative.start');
    forget();
    await fog({ op: 'reveal', cells: [square(13, 7)] });
    expect(turn(table.other)).toEqual({ active: true, round: 1, turn: GOBLIN });
    await fog({ op: 'hide', cells: [square(13, 7)] });
    expect(turn(table.other)).toEqual({ active: true, round: 1, turn: null });
  });
});

describe('an order that is the same for a player', () => {
  it('is not sent to them again for a hidden combatant, and is when they ask', async () => {
    await fight({ goblin: { visible: false }, at: [4, 3] });
    forget();
    await send('initiative.set', { tokenId: GOBLIN, value: 1 });
    await put(GOBLIN, { name: 'Renamed' });
    await send('initiative.roll', { tokenId: GOBLIN });
    expect(orders(table.gm)).toHaveLength(3);
    nothingSent();
    expect((await asked(table.other)).combatants.map((c) => c.tokenId)).toEqual([ALLY]);
  });

  it('is sent to a second page of theirs that has not had it', async () => {
    await fight();
    const page = await table.connect('other');
    try {
      await send('initiative.set', { tokenId: GOBLIN, value: 3 });
      expect(listed(page)).toEqual([[ALLY]]);
      page.clear();
      await send('initiative.set', { tokenId: GOBLIN, value: 4 });
      expect(page.events()).toEqual([]);
    } finally {
      page.client.disconnect();
    }
  });
});

it('the order a page asks for comes, whatever the GM does as it is read', async () => {
  await fight();
  forget();
  // The answer waits at its last read until the GM's change of a combatant
  // the page is not sent has been told to everyone.
  const real = spiritLayer.getSpiritVisibilityBatch;
  let told = () => {};
  const change = new Promise<void>((resolve) => { told = resolve; });
  jest.spyOn(spiritLayer, 'getSpiritVisibilityBatch').mockImplementationOnce(async (...args) => {
    await change;
    return real(...args);
  });
  try {
    table.other.client.emit('initiative.request_state');
    await new Promise((resolve) => { setTimeout(resolve, 100); });
    await send('initiative.set', { tokenId: GOBLIN, value: 19 });
    told();
    await table.settled();
  } finally {
    jest.restoreAllMocks();
  }
  expect(listed(table.other)).toEqual([[ALLY]]);
  expect(table.player.events()).toEqual([]);
});

describe('a fight with nobody in it that a player is sent', () => {
  const IDLE: CombatState = { active: false, round: 0, currentTokenId: null, combatants: [] };
  /** Only the goblin and the lurker, both under the fog. */
  const unseenFight = async () => {
    await table.set({ revealed: CLEAR, tokens: [token(GOBLIN, 13, 7), token(LURKER, 15, 1)] });
    for (const tokenId of [GOBLIN, LURKER]) await send('initiative.add', { tokenId });
  };

  it('is no fight to them, from its start to its end', async () => {
    await unseenFight();
    for (const member of table.members()) expect((await asked(member))).toEqual(IDLE);
    forget();
    await send('initiative.start');
    for (let turn = 0; turn < 3; turn += 1) await send('initiative.next');
    expect(orders(table.gm).at(-1)).toMatchObject({ active: true, round: 2 });
    nothingSent();
    for (const member of table.members()) expect((await asked(member))).toEqual(IDLE);
    forget();
    await send('initiative.end');
    nothingSent();
  });

  it('becomes one once a combatant is uncovered, and none again once it is covered', async () => {
    await unseenFight();
    await send('initiative.start');
    forget();
    await fog({ op: 'reveal', cells: [square(13, 7)] });
    await fog({ op: 'hide', cells: [square(13, 7)] });
    expect(orders(table.other)).toEqual([expect.objectContaining({ active: true, round: 1, currentTokenId: GOBLIN }), IDLE]);
  });
});

describe('asking for the order', () => {
  /** What a member is answered, and what the database is asked for it. */
  const costOf = async (listener: Listener) => {
    const { result, statements } = await statementsDuring(() => asked(listener));
    return { result, statements: statements.sort() };
  };

  it.each<[string, Setting]>([
    ['a map with fog', {}],
    ['a lit map with fog', { lightingEnabled: true, globalIllumination: true }],
  ])('costs a member as much while there is no fight as while there is one of combatants they are not sent, on %s', async (_which, setting) => {
    await table.set({ revealed: CLEAR, ...setting, tokens: [token(GOBLIN, 13, 7), token(ALLY, 3, 3), token(LURKER, 15, 1)] });
    const members = [table.other, table.spectator];
    const without = [];
    for (const member of members) without.push(await costOf(member));
    for (const { result, statements } of without) {
      expect(result.combatants).toEqual([]);
      expect(statements).not.toEqual([]);
    }
    for (const tokenId of [GOBLIN, LURKER]) await send('initiative.add', { tokenId });
    await send('initiative.start');
    expect(listed(table.gm).at(-1)).toEqual([GOBLIN, LURKER]);
    for (const [n, member] of members.entries()) expect(await costOf(member)).toEqual(without[n]);
  });

  it('costs them as much while the fight is on a map the table is not on', async () => {
    const prepared = await table.anotherMap({ tokens: toJson([token(LURKER, 3, 3)]) });
    try {
      await table.set({ revealed: CLEAR, tokens: [token(ALLY, 3, 3)] });
      const without = await costOf(table.other);
      await send('initiative.add', { mapId: prepared.id, tokenId: LURKER });
      await send('initiative.start');
      expect(listed(table.gm).at(-1)).toEqual([LURKER]);
      expect(await costOf(table.other)).toEqual(without);
    } finally {
      await send('initiative.end');
      await prisma.map.delete({ where: { id: prepared.id } });
    }
  });

  it('asks the database nothing for the GM while there is no fight', async () => {
    await table.set({ tokens: [token(ALLY, 3, 3)] });
    expect((await costOf(table.gm)).statements).toEqual([]);
  });
});

describe('the round, while the turn is nobody’s that they are sent', () => {
  const turns = (listener: Listener) => orders(listener).map(({ round, currentTokenId }) => [round, currentTokenId]);

  it('stays that of the last turn they were sent, and one unseen turn after another says nothing', async () => {
    await fight();
    forget();
    await send('initiative.start');
    // The ally, the scout, the lurker, the goblin at the top of round two, the ally.
    for (let turn = 0; turn < 5; turn += 1) await send('initiative.next');
    expect(turns(table.gm)).toEqual([[1, GOBLIN], [1, ALLY], [1, SCOUT], [1, LURKER], [2, GOBLIN], [2, ALLY]]);
    expect(turns(table.other)).toEqual([[1, null], [1, ALLY], [1, null], [2, ALLY]]);
    expect(turns(table.player)).toEqual([[1, null], [1, ALLY], [1, SCOUT], [1, null], [2, ALLY]]);
  });

  it('is the same to a page that joins then', async () => {
    await fight();
    await send('initiative.start');
    for (let turn = 0; turn < 4; turn += 1) await send('initiative.next');
    const page = await table.connect('other');
    try {
      expect(await asked(page)).toMatchObject({ round: 1, currentTokenId: null });
      expect(await asked(table.other)).toMatchObject({ round: 1, currentTokenId: null });
    } finally {
      page.client.disconnect();
    }
  });

  it('does not go back when the one whose turn it is goes under the fog', async () => {
    await fight();
    await send('initiative.reorder', { orderedTokenIds: [ALLY, GOBLIN, SCOUT, LURKER] });
    await send('initiative.start');
    for (let turn = 0; turn < 4; turn += 1) await send('initiative.next');
    forget();
    await fog({ op: 'hide', cells: [square(3, 3)] });
    expect(turns(table.gm)).toEqual([[2, ALLY]]);
    expect(turns(table.player)).toEqual([[2, null]]);
    expect(await asked(table.player)).toMatchObject({ round: 2, currentTokenId: null });
  });

  /** The order as a page of theirs opened now is sent it. */
  const reloaded = async (who: 'player' | 'other') => {
    const page = await table.connect(who);
    try {
      return await asked(page);
    } finally {
      page.client.disconnect();
    }
  };

  it('is the same to their page loaded again after one whose turn they were sent went under the fog', async () => {
    await fight();
    await send('initiative.reorder', { orderedTokenIds: [ALLY, GOBLIN, SCOUT, LURKER] });
    await send('initiative.start');
    for (let turn = 0; turn < 5; turn += 1) await send('initiative.next');
    await fog({ op: 'hide', cells: [square(3, 3)] });
    expect(turns(table.gm).at(-1)).toEqual([2, GOBLIN]);
    expect(turns(table.player).at(-1)).toEqual([2, null]);
    expect(await reloaded('player')).toEqual(orders(table.player).at(-1));
  });

  it('is the same to it after the GM moved one they are not sent past one they are', async () => {
    await fight();
    await send('initiative.start');
    for (let turn = 0; turn < 4; turn += 1) await send('initiative.next');
    expect(turns(table.other).at(-1)).toEqual([1, null]);
    forget();
    await send('initiative.reorder', { orderedTokenIds: [ALLY, GOBLIN, SCOUT, LURKER] });
    expect(orders(table.other)).toEqual([]);
    expect(await reloaded('other')).toMatchObject({ round: 1, currentTokenId: null });
  });

  it('starts at one again with the next fight', async () => {
    await fight();
    await send('initiative.start');
    for (let turn = 0; turn < 9; turn += 1) await send('initiative.next');
    expect(turns(table.other).at(-1)).toEqual([3, ALLY]);
    await send('initiative.start');
    expect(turns(table.other).at(-1)).toEqual([1, null]);
    await send('initiative.end');
    await fight();
    await send('initiative.start');
    expect(await reloaded('other')).toMatchObject({ round: 1, currentTokenId: null });
  });
});

it('a player’s roll for a token of theirs the GM has hidden is told to them and the GM', async () => {
  await fight();
  await put(SCOUT, { visible: false });
  forget();
  await rollOfTheirs();
  expect(table.player.events('dice.rolled')).toHaveLength(1);
  expect(table.gm.events('dice.rolled.secret')).toHaveLength(1);
  expect([table.other.events(), table.spectator.events()]).toEqual([[], []]);
});
