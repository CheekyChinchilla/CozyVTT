/**
 * A character of an installed game system package at the live table. Hit
 * points, temporary hit points, hit dice and initiative are not read from a
 * package's sheet yet: each handler answers as it does for a character with
 * no game system, throws nothing, and writes nothing to the sheet.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { createWsTestServer, waitForEvent, expectNoEvent, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { installPackage, storePackageRow, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { put } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { toJson } from '../../utils/prisma-json';
import { systemEntry, systemIsHeld } from '../../game-systems/registry';

jest.setTimeout(30000);

const ROLLS = 'pkg-table-rolls';
const TYPED = 'pkg-table-typed';
const NOT_LOADED = 'pkg-table-not-loaded';
const SYSTEMS = [ROLLS, TYPED, NOT_LOADED];
const app = createTestApp();

type State = { combatants: { tokenId: string; initiative: number | null }[] };

let server: WsTestServer;
let gmId: string;
let playerId: string;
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
    ],
  });
  const tokenId = randomUUID();
  const map = await prisma.map.create({
    data: {
      campaignId: campaign.id, name: 'Quay', imageUrl: '/api/assets/maps/placeholder', baseLayerUrl: '/api/assets/maps/placeholder',
      width: 30, height: 30, gridSize: 50, annotations: toJson([]), wallSegments: toJson([]),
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
  // The same with a typed maximum, temporary points, and initiative read from a field.
  await installPackage(TYPED, {
    change: (pkg) => {
      put(pkg, 'sheet.sections.3', { id: 'stamina', type: 'resource', title: 'Stamina', temporary: true });
      put(pkg, 'table.initiative', { kind: 'field', field: 'knack' });
    },
  });
  await storePackageRow(NOT_LOADED);
  const gm = await createTestUser({ displayName: 'GM' });
  const player = await createTestUser({ displayName: 'Player' });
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
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

describe.each([
  ['a maximum the package works out', ROLLS, { name: 'Maren Tolk', grit: 40, knack: 65, nerve: 55, stamina: { current: 6 }, gm_notes: 'Owes the harbour master' }],
  ['a typed maximum and temporary points', TYPED, { name: 'Maren Tolk', knack: 65, stamina: { current: 6, maximum: 9, temporary: 2 }, gm_notes: 'Owes the harbour master' }],
])('a package character with hit points on %s', (_name, system, sheet) => {
  it('is what the package says of hit points, in the registry', () => {
    const entry = systemEntry(system);
    expect(entry.kind).toBe('package');
    expect(entry.rules.hitPoints?.field).toBe('stamina');
  });

  it('takes no damage, healing, temporary hit points or hit die, from its owner or the GM, and its sheet stays as it was', async () => {
    const { campaignId, characterId } = await table(system, sheet);
    for (const userId of [playerId, gmId]) {
      const socket = await server.connectAndAuth(await server.loginAs(userId), campaignId);
      const sends: [string, Record<string, unknown>, string][] = [
        ['character.hp.update', { characterId, delta: -2 }, 'HP tracking not supported for this game system'],
        ['character.hp.update', { characterId, delta: 3 }, 'HP tracking not supported for this game system'],
        ['character.hp.temporary', { characterId, temporary: 4 }, 'Temporary hit points are not tracked for this game system'],
        ['character.hitdice.spend', { characterId, index: 0 }, 'Hit dice are not tracked for this game system'],
      ];
      for (const [event, payload, message] of sends) {
        const refused = waitForEvent<{ message: string }>(socket, 'error');
        const noHp = expectNoEvent(socket, 'character.hp.updated', 300);
        const noSheet = expectNoEvent(socket, 'character.updated', 300);
        socket.emit(event, payload);
        expect((await refused).message).toBe(message);
        await Promise.all([noHp, noSheet]);
      }
      socket.disconnect();
    }
    expect(await storedSheet(characterId)).toEqual(sheet);
  });

  it('rolls a plain d20 for initiative, whatever the package says of it, and reads nothing of the sheet', async () => {
    const { campaignId, characterId, mapId, tokenId } = await table(system, sheet);
    const gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
    const rolled = waitForEvent<State>(gm, 'initiative.state');
    const logged = waitForEvent<{ expression: string; result: number; purpose: string }>(gm, 'dice.rolled');
    gm.emit('initiative.roll', { tokenId, mapId });

    const state = await rolled;
    const roll = await logged;
    expect(roll.expression).toBe('1d20');
    expect(roll.result).toBeGreaterThanOrEqual(1);
    expect(roll.result).toBeLessThanOrEqual(20);
    expect(state.combatants.find((combatant) => combatant.tokenId === tokenId)?.initiative).toBe(roll.result);
    expect(JSON.stringify([state, roll])).not.toContain('harbour master');
    expect(await storedSheet(characterId)).toEqual(sheet);
    gm.disconnect();
  });

  it('shows no hit points on the roster, and a save of its sheet sends none', async () => {
    const { campaignId, characterId } = await table(system, sheet);
    const roster = await playerAgent.get(`/api/campaigns/${campaignId}/characters`);
    expect(roster.status).toBe(200);
    const listed = (roster.body.roster as { characters: { id: string; hp: unknown }[] }[]).flatMap((member) => member.characters);
    expect(listed).toEqual([expect.objectContaining({ id: characterId, hp: null })]);
    expect(JSON.stringify(roster.body)).not.toContain('harbour master');

    const socket = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
    const noHp = expectNoEvent(socket, 'character.hp.updated', 500);
    const { gm_notes: _gmOnly, ...open } = sheet;
    const saved = await playerAgent.put(`/api/characters/${characterId}`).send({ data: { ...open, stamina: { ...sheet.stamina, current: 1 } } });
    expect(saved.status).toBe(200);
    await noHp;
    socket.disconnect();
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
