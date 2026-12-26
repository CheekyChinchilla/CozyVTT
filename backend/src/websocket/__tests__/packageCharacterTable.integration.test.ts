/**
 * A character of an installed game system package at the live table. Its
 * hit points are the resource the package's table names: damage, healing
 * and temporary hit points apply to it, against a maximum the package gives,
 * works out or reads from the sheet, and only the parts the sheet stores are
 * written. The roster and a save of the sheet send them. Its initiative is
 * what the package's table says: a roll with the sheet's numbers in it, a
 * field's number placed with no dice, or the default roll. Hit dice are not
 * read from a package's sheet: they answer as for a character with no game
 * system, and write nothing.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { createWsTestServer, waitForEvent, expectNoEvent, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { installPackage, storePackageRow, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { drop, put } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { toJson } from '../../utils/prisma-json';
import { systemEntry, systemIsHeld } from '../../game-systems/registry';
import { PACKAGE_SHEET_NUMBER_MAX } from '../../utils/rules/packageSheet';

jest.setTimeout(30000);

const ROLLS = 'pkg-table-rolls';
const FIXED = 'pkg-table-fixed';
const TYPED = 'pkg-table-typed';
const NO_HP = 'pkg-table-no-hp';
const FIXED_TEMPORARY = 'pkg-table-fixed-temporary';
const ZERO = 'pkg-table-zero';
const NOT_LOADED = 'pkg-table-not-loaded';
const NO_INITIATIVE = 'pkg-table-no-initiative';
const BELOW_ZERO = 'pkg-table-below-zero';
const SYSTEMS = [ROLLS, FIXED, TYPED, NO_HP, FIXED_TEMPORARY, ZERO, NOT_LOADED, NO_INITIATIVE, BELOW_ZERO];
const app = createTestApp();

type State = { combatants: { tokenId: string; initiative: number | null }[] };
type Hp = { current: number; max: number; temp: number };
type HpUpdated = { characterId: string; hp: Hp };

let server: WsTestServer;
let gmId: string;
let playerId: string;
let otherPlayerId: string;
let playerAgent: ReturnType<typeof request.agent>;

/** A campaign on `system` with the player's character of it, and a token bound to that character on its map. */
async function table(system: string, sheet: Record<string, unknown>) {
  const campaign = await prisma.campaign.create({ data: { name: 'Tide Flats', ownerId: gmId, gameSystem: system, vibeSettings: {} } });
  const character = await prisma.character.create({
    data: { userId: playerId, campaignId: campaign.id, name: 'Maren Tolk', gameSystem: system, data: toJson(sheet) },
  });
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId: campaign.id, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId: campaign.id, role: 'PLAYER', characterIds: [character.id] },
      { userId: otherPlayerId, campaignId: campaign.id, role: 'PLAYER', characterIds: [] },
    ],
  });
  const tokenId = randomUUID();
  const map = await prisma.map.create({
    data: {
      campaignId: campaign.id, name: 'Quay', imageUrl: '/api/assets/maps/placeholder', baseLayerUrl: '/api/assets/maps/placeholder',
      width: 30, height: 30, gridSize: 50, fogEnabled: false, annotations: toJson([]), wallSegments: toJson([]),
      tokens: toJson([{
        id: tokenId, name: 'Maren', imageUrl: '', position: { x: 5, y: 5 }, size: { width: 1, height: 1 }, rotation: 0, layer: 'token',
        visible: true, locked: false, conditions: [], controlledBy: playerId, characterId: character.id, type: 'pc',
      }]),
    },
  });
  await prisma.campaign.update({ where: { id: campaign.id }, data: { currentMapId: map.id } });
  return { campaignId: campaign.id, characterId: character.id, mapId: map.id, tokenId };
}

const storedSheet = async (id: string) => (await prisma.character.findUniqueOrThrow({ where: { id } })).data;

beforeAll(async () => {
  for (const id of SYSTEMS) await uninstallPackage(id);
  // The example package: hit points are a resource whose maximum is worked out, initiative a roll of 1d10 and a computed number.
  await installPackage(ROLLS);
  // The same with a maximum the package writes as a number.
  await installPackage(FIXED, {
    change: (pkg) => put(pkg, 'sheet.sections.3', { id: 'stamina', type: 'resource', title: 'Stamina', max: 12 }),
  });
  // The same with a typed maximum, temporary points, and initiative read from a field.
  await installPackage(TYPED, {
    change: (pkg) => {
      put(pkg, 'sheet.sections.3', { id: 'stamina', type: 'resource', title: 'Stamina', temporary: true });
      put(pkg, 'table.initiative', { kind: 'field', field: 'knack' });
    },
  });
  // The same with no hit points named.
  await installPackage(NO_HP, { change: (pkg) => drop(pkg, 'table.hitPoints') });
  // A written maximum with temporary points, and a written maximum of 0.
  await installPackage(FIXED_TEMPORARY, {
    change: (pkg) => put(pkg, 'sheet.sections.3', { id: 'stamina', type: 'resource', title: 'Stamina', max: 12, temporary: true }),
  });
  await installPackage(ZERO, {
    change: (pkg) => put(pkg, 'sheet.sections.3', { id: 'stamina', type: 'resource', title: 'Stamina', max: 0 }),
  });
  // The example package with no initiative rule.
  await installPackage(NO_INITIATIVE, { change: (pkg) => put(pkg, 'table.initiative', { kind: 'none' }) });
  // The example package with hit points that go below zero.
  await installPackage(BELOW_ZERO, { change: (pkg) => put(pkg, 'sheet.sections.3.belowZero', true) });
  await storePackageRow(NOT_LOADED);
  const gm = await createTestUser({ displayName: 'GM' });
  const player = await createTestUser({ displayName: 'Player' });
  const otherPlayer = await createTestUser({ displayName: 'Other Player' });
  otherPlayerId = otherPlayer.id;
  gmId = gm.id;
  playerId = player.id;
  playerAgent = request.agent(app);
  expect((await playerAgent.post('/api/auth/login').send({ email: player.email, password: TEST_PASSWORD })).status).toBe(200);
  server = await createWsTestServer();
});

afterAll(async () => {
  await server.close();
  await prisma.campaign.deleteMany({ where: { ownerId: gmId } });
  for (const id of SYSTEMS) await uninstallPackage(id);
  await cleanupUsers([gmId, playerId, otherPlayerId]);
  await prisma.$disconnect();
});

const NOTES = 'Owes the harbour master';

describe.each([
  // grit 40 and nerve 55: floor((40 + 55) / 10) is 9.
  ['a maximum the package works out', ROLLS, { name: 'Maren Tolk', grit: 40, knack: 65, nerve: 55, stamina: { current: 6 }, gm_notes: NOTES }, 9, 0],
  ['a maximum the package writes', FIXED, { name: 'Maren Tolk', knack: 65, stamina: { current: 6 }, gm_notes: NOTES }, 12, 0],
  ['a typed maximum and temporary points', TYPED, { name: 'Maren Tolk', knack: 65, stamina: { current: 6, maximum: 9, temporary: 2 }, gm_notes: NOTES }, 9, 2],
] as const)('a package character with hit points on %s', (_name, system, sheet, max, temp) => {
  const stores = (stamina: { current: number; temporary?: number }) => ({ ...sheet, stamina: { ...sheet.stamina, ...stamina } });

  it('is what the package says of hit points, in the registry', () => {
    const entry = systemEntry(system);
    expect(entry.kind).toBe('package');
    expect(entry.rules.hitPoints).toEqual({ field: 'stamina', temporary: temp > 0, stopsAtZero: true });
    expect(entry.rules.hitPointMaximum(sheet)).toBe(max);
  });

  it('takes damage from its owner and the GM, temporary points first, and writes only what the sheet stores', async () => {
    const { campaignId, characterId } = await table(system, sheet);
    const owner = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
    const gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);

    // 3 damage: the temporary points take what they can, and the rest comes off current.
    const first = 6 - (3 - temp);
    let seen = waitForEvent<HpUpdated>(gm, 'character.hp.updated');
    owner.emit('character.hp.update', { characterId, delta: -3 });
    expect(await seen).toEqual({ characterId, hp: { current: first, max, temp: 0 } });
    expect(await storedSheet(characterId)).toEqual(stores(temp > 0 ? { current: first, temporary: 0 } : { current: first }));

    seen = waitForEvent<HpUpdated>(owner, 'character.hp.updated');
    gm.emit('character.hp.update', { characterId, delta: -1 });
    expect(await seen).toEqual({ characterId, hp: { current: first - 1, max, temp: 0 } });
    expect(await storedSheet(characterId)).toEqual(stores(temp > 0 ? { current: first - 1, temporary: 0 } : { current: first - 1 }));
    owner.disconnect();
    gm.disconnect();
  });

  it('heals up to its maximum and no further, keeping its temporary points', async () => {
    const { campaignId, characterId } = await table(system, sheet);
    const owner = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
    const seen = waitForEvent<HpUpdated>(owner, 'character.hp.updated');
    owner.emit('character.hp.update', { characterId, delta: 100 });
    expect(await seen).toEqual({ characterId, hp: { current: max, max, temp } });
    expect(await storedSheet(characterId)).toEqual(stores({ current: max }));
    owner.disconnect();
  });

  it('stops at 0 when the damage is more than it has', async () => {
    const { campaignId, characterId } = await table(system, sheet);
    const owner = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
    const seen = waitForEvent<HpUpdated>(owner, 'character.hp.updated');
    owner.emit('character.hp.update', { characterId, delta: -100 });
    expect(await seen).toEqual({ characterId, hp: { current: 0, max, temp: 0 } });
    expect((await storedSheet(characterId) as { stamina: unknown }).stamina).toEqual(temp > 0 ? { current: 0, maximum: max, temporary: 0 } : { current: 0 });
    owner.disconnect();
  });

  if (temp > 0) {
    it('takes temporary hit points in place of those it has, and writes only them', async () => {
      const { campaignId, characterId } = await table(system, sheet);
      const owner = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
      const seen = waitForEvent<HpUpdated>(owner, 'character.hp.updated');
      owner.emit('character.hp.temporary', { characterId, temporary: 4 });
      expect(await seen).toEqual({ characterId, hp: { current: 6, max, temp: 4 } });
      expect(await storedSheet(characterId)).toEqual(stores({ current: 6, temporary: 4 }));
      owner.disconnect();
    });
  } else {
    it('is told its game system keeps no temporary hit points, and its sheet stays as it was', async () => {
      const { campaignId, characterId } = await table(system, sheet);
      const owner = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
      const refused = waitForEvent<{ message: string }>(owner, 'error');
      const noHp = expectNoEvent(owner, 'character.hp.updated', 300);
      owner.emit('character.hp.temporary', { characterId, temporary: 4 });
      expect((await refused).message).toBe('This game system keeps no temporary hit points');
      await noHp;
      expect(await storedSheet(characterId)).toEqual(sheet);
      owner.disconnect();
    });
  }

  it('spends no hit die, and its sheet stays as it was', async () => {
    const { campaignId, characterId } = await table(system, sheet);
    for (const userId of [playerId, gmId]) {
      const socket = await server.connectAndAuth(await server.loginAs(userId), campaignId);
      const refused = waitForEvent<{ message: string }>(socket, 'error');
      const noSheet = expectNoEvent(socket, 'character.updated', 300);
      socket.emit('character.hitdice.spend', { characterId, index: 0 });
      expect((await refused).message).toBe('Hit dice are not tracked for this game system');
      await noSheet;
      socket.disconnect();
    }
    expect(await storedSheet(characterId)).toEqual(sheet);
  });

  it('shows its hit points on the roster, and a save of its sheet that changes them sends them', async () => {
    const { campaignId, characterId } = await table(system, sheet);
    const roster = await playerAgent.get(`/api/campaigns/${campaignId}/characters`);
    expect(roster.status).toBe(200);
    const listed = (roster.body.roster as { characters: { id: string; hp: unknown }[] }[]).flatMap((member) => member.characters);
    expect(listed).toEqual([expect.objectContaining({ id: characterId, hp: { current: 6, max, temp } })]);
    expect(JSON.stringify(roster.body)).not.toContain('harbour master');

    const socket = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
    const seen = waitForEvent<HpUpdated>(socket, 'character.hp.updated');
    const { gm_notes: _gmOnly, ...open } = sheet;
    const saved = await playerAgent.put(`/api/characters/${characterId}`).send({ data: { ...open, stamina: { ...sheet.stamina, current: 1 } } });
    expect(saved.status).toBe(200);
    expect(await seen).toEqual({ characterId, hp: { current: 1, max, temp } });

    // A save that leaves them as they were sends none.
    const noHp = expectNoEvent(socket, 'character.hp.updated', 500);
    const again = await playerAgent.put(`/api/characters/${characterId}`).send({ data: { ...open, stamina: { ...sheet.stamina, current: 1 }, motto: 'Steady' } });
    expect(again.status).toBe(200);
    await noHp;
    socket.disconnect();
  });
});

type Logged = { expression: string; result: number; purpose: string; characterName: string };

describe('a package character whose hit points go below zero', () => {
  const sheet = { name: 'Maren Tolk', grit: 40, knack: 65, nerve: 55, stamina: { current: 6 } };

  it('takes damage below 0, keeps track of the number and heals up to its maximum', async () => {
    expect(systemEntry(BELOW_ZERO).rules.hitPoints).toEqual({ field: 'stamina', temporary: false, stopsAtZero: false });
    const { campaignId, characterId } = await table(BELOW_ZERO, sheet);
    const owner = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
    const hurt = waitForEvent<HpUpdated>(owner, 'character.hp.updated');
    owner.emit('character.hp.update', { characterId, delta: -10 });
    expect(await hurt).toEqual({ characterId, hp: { current: -4, max: 9, temp: 0 } });
    expect(await storedSheet(characterId)).toEqual({ ...sheet, stamina: { current: -4 } });
    const healed = waitForEvent<HpUpdated>(owner, 'character.hp.updated');
    owner.emit('character.hp.update', { characterId, delta: 100 });
    expect(await healed).toEqual({ characterId, hp: { current: 9, max: 9, temp: 0 } });
    owner.disconnect();
  });

  it('goes no lower than a sheet may store, so a later save is never refused for it', async () => {
    const { campaignId, characterId } = await table(BELOW_ZERO, { ...sheet, stamina: { current: -PACKAGE_SHEET_NUMBER_MAX + 3 } });
    const owner = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
    const hurt = waitForEvent<HpUpdated>(owner, 'character.hp.updated');
    owner.emit('character.hp.update', { characterId, delta: -10 });
    expect(await hurt).toEqual({ characterId, hp: { current: -PACKAGE_SHEET_NUMBER_MAX, max: 9, temp: 0 } });
    expect(systemEntry(BELOW_ZERO).sheetSchema.safeParse(await storedSheet(characterId)).success).toBe(true);
    owner.disconnect();
  });
});

describe("a package character's initiative", () => {
  const sheet = { name: 'Maren Tolk', grit: 40, knack: 65, nerve: 55, stamina: { current: 6 }, gm_notes: NOTES };
  const combatant = (state: State, tokenId: string) => state.combatants.find((entry) => entry.tokenId === tokenId);

  /** The token added to the order by the GM, and the player's and the GM's sockets. */
  async function inTheOrder(system: string) {
    const placed = await table(system, sheet);
    const gm = await server.connectAndAuth(await server.loginAs(gmId), placed.campaignId);
    const added = waitForEvent<State>(gm, 'initiative.state');
    gm.emit('initiative.add', { tokenId: placed.tokenId, mapId: placed.mapId });
    await added;
    return { ...placed, gm };
  }

  it.each([
    ['works out', ROLLS],
    ['writes', FIXED],
  ])('rolls the package\'s roll with the sheet\'s numbers, when it has a maximum the package %s', async (_name, system) => {
    const { campaignId, characterId, mapId, tokenId } = await table(system, sheet);
    const gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
    const rolled = waitForEvent<State>(gm, 'initiative.state');
    const logged = waitForEvent<Logged>(gm, 'dice.rolled');
    gm.emit('initiative.roll', { tokenId, mapId });

    const state = await rolled;
    const roll = await logged;
    // knack 65: the package's Quickness, floor(knack / 10), is 6.
    expect(roll.expression).toBe('1d10 + 6');
    expect(roll.purpose).toBe('Maren Initiative');
    expect(roll.result).toBeGreaterThanOrEqual(7);
    expect(roll.result).toBeLessThanOrEqual(16);
    expect(combatant(state, tokenId)?.initiative).toBe(roll.result);
    const stored = await prisma.diceRoll.findMany({ where: { campaignId }, select: { expression: true, result: true, purpose: true } });
    expect(stored).toEqual([{ expression: '1d10 + 6', result: roll.result, purpose: 'Maren Initiative' }]);
    expect(JSON.stringify([state, roll])).not.toContain('harbour master');
    expect(await storedSheet(characterId)).toEqual(sheet);
    gm.disconnect();
  });

  it("places the character at its field's number, with no dice thrown and nothing in the dice log", async () => {
    const { campaignId, characterId, mapId, tokenId } = await table(TYPED, sheet);
    const gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
    const placed = waitForEvent<State>(gm, 'initiative.state');
    const noRoll = expectNoEvent(gm, 'dice.rolled', 500);
    gm.emit('initiative.roll', { tokenId, mapId, expression: '1d20+5' });

    expect(combatant(await placed, tokenId)?.initiative).toBe(65);
    await noRoll;
    expect(await prisma.diceRoll.count({ where: { campaignId } })).toBe(0);
    expect(await storedSheet(characterId)).toEqual(sheet);
    gm.disconnect();
  });

  it('rolls the default when the package gives no initiative rule', async () => {
    const { campaignId, mapId, tokenId } = await table(NO_INITIATIVE, sheet);
    const gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
    const rolled = waitForEvent<State>(gm, 'initiative.state');
    const logged = waitForEvent<Logged>(gm, 'dice.rolled');
    gm.emit('initiative.roll', { tokenId, mapId });

    const state = await rolled;
    const roll = await logged;
    expect(roll.expression).toBe('1d20');
    expect(roll.result).toBeGreaterThanOrEqual(1);
    expect(roll.result).toBeLessThanOrEqual(20);
    expect(combatant(state, tokenId)?.initiative).toBe(roll.result);
    gm.disconnect();
  });

  it("is rolled by the token's player with the package's roll, whatever expression they send", async () => {
    const { campaignId, mapId, tokenId, gm } = await inTheOrder(ROLLS);
    const owner = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
    const rolled = waitForEvent<State>(gm, 'initiative.state');
    const logged = waitForEvent<Logged>(owner, 'dice.rolled');
    owner.emit('initiative.roll', { tokenId, mapId, expression: '1d20+9999' });

    const roll = await logged;
    expect(roll.expression).toBe('1d10 + 6');
    expect(roll.result).toBeLessThanOrEqual(16);
    expect(combatant(await rolled, tokenId)?.initiative).toBe(roll.result);
    owner.disconnect();
    gm.disconnect();
  });

  it("is placed by the token's player at its field's number, with nothing in the dice log", async () => {
    const { campaignId, mapId, tokenId, gm } = await inTheOrder(TYPED);
    const owner = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
    const placed = waitForEvent<State>(gm, 'initiative.state');
    const noRoll = expectNoEvent(owner, 'dice.rolled', 500);
    owner.emit('initiative.roll', { tokenId, mapId });

    expect(combatant(await placed, tokenId)?.initiative).toBe(65);
    await noRoll;
    expect(await prisma.diceRoll.count({ where: { campaignId } })).toBe(0);
    owner.disconnect();
    gm.disconnect();
  });

  it("is rolled by a player only once a fight, and never for another player's token", async () => {
    const { campaignId, mapId, tokenId, gm } = await inTheOrder(ROLLS);
    const other = await server.connectAndAuth(await server.loginAs(otherPlayerId), campaignId);
    let refused = waitForEvent<{ message: string }>(other, 'error');
    other.emit('initiative.roll', { tokenId, mapId });
    expect((await refused).message).toBe('You can only roll initiative for your own token');

    const owner = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
    const logged = waitForEvent<Logged>(owner, 'dice.rolled');
    owner.emit('initiative.roll', { tokenId, mapId });
    await logged;
    refused = waitForEvent<{ message: string }>(owner, 'error');
    owner.emit('initiative.roll', { tokenId, mapId });
    expect((await refused).message).toBe('You have rolled initiative for this fight already. Ask your GM to change it.');
    expect(await prisma.diceRoll.count({ where: { campaignId } })).toBe(1);
    other.disconnect();
    owner.disconnect();
    gm.disconnect();
  });
});

describe('a package character whose package names no hit points', () => {
  const sheet = { name: 'Maren Tolk', knack: 65, stamina: { current: 6 }, gm_notes: NOTES };

  it('takes no damage, healing or temporary hit points, shows none on the roster, and its sheet stays as it was', async () => {
    expect(systemEntry(NO_HP).rules.hitPoints).toBeNull();
    const { campaignId, characterId } = await table(NO_HP, sheet);
    const socket = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
    const sends: [string, Record<string, unknown>, string][] = [
      ['character.hp.update', { characterId, delta: -2 }, 'HP tracking not supported for this game system'],
      ['character.hp.update', { characterId, delta: 3 }, 'HP tracking not supported for this game system'],
      ['character.hp.temporary', { characterId, temporary: 4 }, 'Temporary hit points are not tracked for this game system'],
    ];
    for (const [event, payload, message] of sends) {
      const refused = waitForEvent<{ message: string }>(socket, 'error');
      const noHp = expectNoEvent(socket, 'character.hp.updated', 300);
      socket.emit(event, payload);
      expect((await refused).message).toBe(message);
      await noHp;
    }
    socket.disconnect();
    expect(await storedSheet(characterId)).toEqual(sheet);

    const roster = await playerAgent.get(`/api/campaigns/${campaignId}/characters`);
    const listed = (roster.body.roster as { characters: { id: string; hp: unknown }[] }[]).flatMap((member) => member.characters);
    expect(listed).toEqual([expect.objectContaining({ id: characterId, hp: null })]);
  });
});

describe('a package character at the edges of its hit points', () => {
  /** What `event` sent by `userId` is answered with, and that nothing changed. */
  async function refusedFor(userId: string, campaignId: string, event: string, payload: Record<string, unknown>): Promise<string> {
    const socket = await server.connectAndAuth(await server.loginAs(userId), campaignId);
    const refused = waitForEvent<{ message: string }>(socket, 'error');
    const noHp = expectNoEvent(socket, 'character.hp.updated', 300);
    socket.emit(event, payload);
    const { message } = await refused;
    await noHp;
    socket.disconnect();
    return message;
  }

  it('takes damage with no hit points written yet, from full, and writes only current', async () => {
    const sheet = { name: 'Maren Tolk', knack: 65, gm_notes: NOTES };
    const { campaignId, characterId } = await table(FIXED, sheet);
    const owner = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
    const seen = waitForEvent<HpUpdated>(owner, 'character.hp.updated');
    owner.emit('character.hp.update', { characterId, delta: -3 });
    expect(await seen).toEqual({ characterId, hp: { current: 9, max: 12, temp: 0 } });
    expect(await storedSheet(characterId)).toEqual({ ...sheet, stamina: { current: 9 } });
    owner.disconnect();
  });

  it('takes temporary hit points with no hit points written yet, and writes only them', async () => {
    const sheet = { name: 'Maren Tolk', knack: 65, gm_notes: NOTES };
    const { campaignId, characterId } = await table(FIXED_TEMPORARY, sheet);
    const owner = await server.connectAndAuth(await server.loginAs(playerId), campaignId);
    const seen = waitForEvent<HpUpdated>(owner, 'character.hp.updated');
    owner.emit('character.hp.temporary', { characterId, temporary: 4 });
    expect(await seen).toEqual({ characterId, hp: { current: 12, max: 12, temp: 4 } });
    expect(await storedSheet(characterId)).toEqual({ ...sheet, stamina: { temporary: 4 } });
    owner.disconnect();
  });

  it('is told it has no hit points when its maximum comes to nothing or to 0, and nothing is written', async () => {
    // No grit on the sheet: the maximum's formula comes to nothing.
    const unworked = { name: 'Maren Tolk', nerve: 55, stamina: { current: 6 }, gm_notes: NOTES };
    const first = await table(ROLLS, unworked);
    expect(await refusedFor(playerId, first.campaignId, 'character.hp.update', { characterId: first.characterId, delta: -1 })).toBe('Character does not have HP tracking');
    expect(await storedSheet(first.characterId)).toEqual(unworked);

    const zero = { name: 'Maren Tolk', stamina: { current: 0 }, gm_notes: NOTES };
    const second = await table(ZERO, zero);
    expect(await refusedFor(gmId, second.campaignId, 'character.hp.update', { characterId: second.characterId, delta: 2 })).toBe('Character does not have HP tracking');
    expect(await storedSheet(second.characterId)).toEqual(zero);
  });

  it("will not let a player change another player's character", async () => {
    const sheet = { name: 'Maren Tolk', grit: 40, nerve: 55, stamina: { current: 6 }, gm_notes: NOTES };
    const { campaignId, characterId } = await table(ROLLS, sheet);
    const notYours = 'You do not have permission to update this character\'s HP';
    expect(await refusedFor(otherPlayerId, campaignId, 'character.hp.update', { characterId, delta: -3 })).toBe(notYours);
    expect(await refusedFor(otherPlayerId, campaignId, 'character.hp.temporary', { characterId, temporary: 4 })).toBe(notYours);
    expect(await storedSheet(characterId)).toEqual(sheet);
  });
});

describe('a character whose game system the registry does not hold', () => {
  it('rolls a plain d20 for initiative, and nothing of its sheet is read or sent', async () => {
    expect(systemIsHeld(NOT_LOADED)).toBe(false);
    const sheet = { name: 'Maren Tolk', knack: 65, gm_notes: 'Owes the harbour master' };
    const { campaignId, characterId, mapId, tokenId } = await table(NOT_LOADED, sheet);
    const gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
    const rolled = waitForEvent<State>(gm, 'initiative.state');
    const logged = waitForEvent<{ expression: string; result: number }>(gm, 'dice.rolled');
    gm.emit('initiative.roll', { tokenId, mapId });

    const state = await rolled;
    const roll = await logged;
    expect(roll.expression).toBe('1d20');
    expect(state.combatants.find((combatant) => combatant.tokenId === tokenId)?.initiative).toBe(roll.result);
    expect(JSON.stringify([state, roll])).not.toContain('harbour master');
    expect(await storedSheet(characterId)).toEqual(sheet);
    gm.disconnect();
  });
});
