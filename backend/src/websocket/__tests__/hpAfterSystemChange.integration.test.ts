/**
 * A hit point change over the socket that reaches the character's row after
 * the row was moved to another game system, as the removal of a game system
 * package converts its sheets to Flexible ones, is refused, and the
 * converted sheet stays as it is. The handlers read the game system again
 * under the row's lock: read before it, a package resource with a written
 * maximum put its key into the Flexible sheet.
 *
 * The conversion is stood in for: a transaction takes the row's lock, as the
 * removal does, the change is sent and waits for it, and the row is
 * converted and the lock let go.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomBytes } from 'crypto';
import { prisma } from '../../config/database';
import { createWsTestServer, waitForEvent, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { createTestUser, cleanupUsers } from '../../__tests__/helpers/db';
import { installPackage, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { put } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { GAME_SYSTEM_CHANGED } from '../../services/gameSystemAccess';
import { toJson } from '../../utils/prisma-json';

jest.setTimeout(30_000);

const system = `hp-raced-${randomBytes(6).toString('hex')}`;
const CONVERTED = { sections: [{ id: 'stamina', title: 'Stamina', type: 'text', value: 'Current: 6' }] };

let server: WsTestServer;
let gmId: string;
let playerId: string;
let campaignId: string;
let gmCookie: string;

/** Until a query on the Character table waits for a lock in this database, and a moment has passed. */
async function untilWaiting(): Promise<void> {
  const started = Date.now();
  for (let tries = 0; tries < 200; tries++) {
    const waiting = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*)::bigint AS count FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%"Character"%'`;
    if (Number(waiting[0]?.count ?? 0) > 0 && Date.now() - started > 300) return;
    await new Promise((resolve) => { setTimeout(resolve, 50); });
  }
}

/** Holds the row's lock, has `send` sent, waits until it waits for the lock, then converts the row as a removal does. */
async function raced(characterId: string, send: () => void): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Character" WHERE id = ${characterId} FOR UPDATE`;
    send();
    await untilWaiting();
    await tx.character.update({ where: { id: characterId }, data: { gameSystem: null, data: toJson(CONVERTED) } });
  }, { timeout: 20_000 });
}

async function characterOnPackage(): Promise<string> {
  const character = await prisma.character.create({
    data: { userId: playerId, campaignId, name: 'Maren Tolk', gameSystem: system, data: toJson({ name: 'Maren Tolk', stamina: { current: 6 } }) },
  });
  await prisma.campaignMembership.update({ where: { userId_campaignId: { userId: playerId, campaignId } }, data: { characterIds: { push: character.id } } });
  return character.id;
}

const stored = async (characterId: string) =>
  prisma.character.findUniqueOrThrow({ where: { id: characterId }, select: { gameSystem: true, data: true } });

beforeAll(async () => {
  // Hit points a resource with a written maximum and temporary points, which a change writes whatever the sheet holds.
  await installPackage(system, {
    change: (pkg) => put(pkg, 'sheet.sections.3', { id: 'stamina', type: 'resource', title: 'Stamina', max: 12, temporary: true }),
  });
  gmId = (await createTestUser({ displayName: 'Raced GM' })).id;
  playerId = (await createTestUser({ displayName: 'Raced player' })).id;
  const campaign = await prisma.campaign.create({ data: { name: 'Tide Flats', ownerId: gmId, gameSystem: system, vibeSettings: {} } });
  campaignId = campaign.id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  server = await createWsTestServer();
  gmCookie = await server.loginAs(gmId);
});

afterAll(async () => {
  await server?.close();
  await prisma.character.deleteMany({ where: { userId: playerId } });
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await uninstallPackage(system);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

describe('a hit point change that reaches its write after the character left its game system', () => {
  it.each([
    ['damage', 'character.hp.update', (characterId: string) => ({ characterId, delta: -2 })],
    ['temporary hit points', 'character.hp.temporary', (characterId: string) => ({ characterId, temporary: 5 })],
  ])('of %s is refused, and the converted sheet stays', async (_what, event, payload) => {
    const characterId = await characterOnPackage();
    const gm = await server.connectAndAuth(gmCookie, campaignId);
    try {
      const refused = waitForEvent<{ message: string }>(gm, 'error', 10_000);
      await raced(characterId, () => gm.emit(event, payload(characterId)));
      expect((await refused).message).toBe(GAME_SYSTEM_CHANGED.message);
      expect(await stored(characterId)).toEqual({ gameSystem: null, data: CONVERTED });
    } finally {
      gm.disconnect();
    }
  });
});
