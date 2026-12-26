/**
 * A change a player makes is answered, and their next drop of a token told,
 * as soon while there is a fight they are not shown as while there is none:
 * the initiative order, whose reads are made only while someone is in it, is
 * sent again without the change waiting for it.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { prisma } from '../../__tests__/helpers/db';
import { foggedTable, token, type FoggedTable } from '../../__tests__/helpers/foggedTable';
import { statementsDuring } from '../../__tests__/helpers/statements';
import * as background from '../../utils/backgroundWork';
import * as spiritLayer from '../../utils/spirit-layer';
import { clearState, setState, type CombatantEntry, type CombatState } from '../initiativeState';

jest.setTimeout(30000);

let table: FoggedTable;
let characterId: string;
beforeAll(async () => {
  table = await foggedTable('unseen-fight-waits');
  ({ id: characterId } = await prisma.character.create({ data: { userId: table.ids.player, campaignId: table.campaignId, name: 'Scout', data: {} } }));
});
afterEach(async () => {
  jest.restoreAllMocks();
  clearState(table.campaignId);
  await table.settled();
});
afterAll(async () => {
  await prisma.character.deleteMany({ where: { id: characterId } });
  await table?.close();
});

const [SCOUT, GOBLIN] = ['scout', 'goblin'];
/** The player's scout in the clear of a lit map with fog, and a goblin under the fog. */
const start = () => table.set({
  lightingEnabled: true, globalIllumination: true,
  tokens: [token(SCOUT, 3, 3, { controlledBy: table.ids.player, characterId }), token(GOBLIN, 14, 7)],
});
const combatant = (tokenId: string): CombatantEntry => ({
  tokenId, mapId: table.mapId, name: tokenId, imageUrl: '', initiative: 10, hp: null, type: 'npc', disposition: 'hostile', characterId: null,
});
/** A fight of the goblin alone, which no player is shown. */
const unseenFight = () => setState(table.campaignId, { active: true, round: 1, currentTokenId: GOBLIN, combatants: [combatant(GOBLIN)] });

/** Addresses naming assets that do not exist, which a sheet may name. */
let pictures = 0;
const anotherPicture = () => `/api/assets/tokens/00000000-0000-4000-8000-${String((pictures += 1)).padStart(12, '0')}`;
let column = 3;
const REQUESTS: ReadonlyArray<[string, () => Promise<{ status: number }>]> = [
  ['a new picture on their sheet', async () => table.rest.player.put(`/api/characters/${characterId}`).send({ tokenImageUrl: anotherPicture() })],
  ['a move of their token', async () => {
    column = column === 3 ? 4 : 3;
    return table.rest.player.put(`/api/campaigns/${table.campaignId}/maps/${table.mapId}/tokens/${SCOUT}`).send({ position: { x: column, y: 3 } });
  }],
];

/** Every read an order needs waits until `letGo`; `orders` counts them. */
function ordersHeld(): { orders: () => number; letGo: () => void } {
  let letGo!: () => void;
  const free = new Promise<void>((resolve) => { letGo = resolve; });
  const real = spiritLayer.getSpiritVisibilityBatch;
  const spy = jest.spyOn(spiritLayer, 'getSpiritVisibilityBatch').mockImplementation(async (...args) => {
    await free;
    return real(...args);
  });
  return { orders: () => spy.mock.calls.length, letGo };
}
const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

it.each(REQUESTS)('%s is answered before the order is read', async (_what, request) => {
  await start();
  unseenFight();
  const held = ordersHeld();
  let answered = false;
  const asked = request().then(({ status }) => { answered = true; return status; });
  try {
    for (let waited = 0; waited < 5000 && !answered; waited += 20) await pause(20);
    expect(answered).toBe(true);
    for (let waited = 0; waited < 3000 && held.orders() === 0; waited += 20) await pause(20);
    expect(held.orders()).toBe(1);
  } finally {
    held.letGo();
  }
  expect(await asked).toBe(200);
  await table.settled();
  expect(table.gm.events('initiative.state').length).toBeGreaterThan(0);
  for (const member of table.members()) expect(member.heardOf(GOBLIN)).toBe(false);
});

it.each(REQUESTS)('%s asks the database the same with such a fight and with none', async (_what, request) => {
  const asked = async () => {
    // What is not waited for is put off until the answer has come.
    const later: Array<() => void> = [];
    const real = background.inBackground;
    const after = background.inBackgroundAfter;
    jest.spyOn(background, 'inBackground').mockImplementation((...args) => { later.push(() => real(...args)); });
    jest.spyOn(background, 'inBackgroundAfter').mockImplementation((...args) => {
      later.push(() => { after(...args); });
      return { cancel: () => undefined };
    });
    try {
      const { result, statements } = await statementsDuring(request);
      expect(result.status).toBe(200);
      return statements;
    } finally {
      jest.restoreAllMocks();
      for (const work of later) work();
      await table.settled();
    }
  };
  await start();
  const without = await asked();
  unseenFight();
  expect(await asked()).toEqual(without);
});

describe('their token put down again and again', () => {
  const drop = (x: number, y = 3) => table.player.client.emit('token.move.end', { mapId: table.mapId, tokenId: SCOUT, x, y });

  it('is told each time before the order is read', async () => {
    await start();
    unseenFight();
    const held = ordersHeld();
    try {
      for (const x of [4, 5, 6]) {
        drop(x);
        expect((await table.player.toldOf(SCOUT, 2 * (x - 3))).filter((told) => told.startsWith('moved')).at(-1)).toBe(`moved ${x},3`);
      }
      expect(held.orders()).toBe(1);
    } finally {
      held.letGo();
    }
    await table.settled();
    // One for the first of them, and one for all that came while it was read.
    expect(held.orders()).toBe(2);
  });

  it('has the order sent as it is after the last of them', async () => {
    await start();
    setState(table.campaignId, { active: true, round: 1, currentTokenId: GOBLIN, combatants: [combatant(GOBLIN), combatant(SCOUT)] });
    const held = ordersHeld();
    drop(4);
    for (let waited = 0; waited < 3000 && held.orders() === 0; waited += 20) await pause(20);
    // It joins as the first is being read, and that one is sent as it was then.
    drop(5);
    await table.player.toldOf(SCOUT, 4);
    setState(table.campaignId, { active: true, round: 7, currentTokenId: SCOUT, combatants: [combatant(GOBLIN), combatant(SCOUT)] });
    held.letGo();
    await table.settled();
    expect(table.gm.events('initiative.state').map(({ data }) => (data as CombatState).round).at(-1)).toBe(7);
    expect(table.player.events('initiative.state').map(({ data }) => (data as CombatState).combatants.map((c) => c.tokenId)).at(-1)).toEqual([SCOUT]);
  });
});

it('an order that could not be read is sent a moment later', async () => {
  await start();
  unseenFight();
  jest.spyOn(spiritLayer, 'getSpiritVisibilityBatch').mockRejectedValueOnce(new Error('Can’t reach the database server'));
  expect((await REQUESTS[1][1]()).status).toBe(200);
  for (let waited = 0; waited < 5000 && table.gm.events('initiative.state').length === 0; waited += 50) await pause(50);
  expect(table.gm.events('initiative.state')).toHaveLength(1);
});
