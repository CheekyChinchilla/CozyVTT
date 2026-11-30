/**
 * An update of a package with maps at the most tokens a map keeps, each
 * map's stored tokens past the share of the walk's memory a map may take
 * (MAP_LIMITS.alone): each such map is brought by itself under its own
 * lock, and every token on it, and on a small map beside them, is brought
 * to the new version. The test writes some 40 MB in all.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomBytes, randomUUID } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { CREATURE_VALUES, creatureField, withCreature } from '../../__tests__/helpers/creaturePackage';
import { bytesOf, exampleCopy } from '../../validators/systemPackage/__fixtures__/refused/cases';
import type { JsonValue } from '../../validators/systemPackage/canonical';
import { ADMIN_MFA_POLICY_MESSAGE, resetAdminMfaPolicyCache } from '../../services/adminMfaPolicy';
import { MAP_LIMITS } from '../../services/statBlockWalk';
import { toJson } from '../../utils/prisma-json';

/** The most tokens a map keeps. */
const TOKENS_PER_MAP = 1_000;

jest.setTimeout(600_000);

type Json = { [key: string]: JsonValue };

const app = createTestApp();
const DAY = 24 * 60 * 60 * 1000;
const ROOT = '/api/admin/game-systems';
const id = `crt-large-${randomBytes(6).toString('hex')}`;
const users: string[] = [];
const campaigns: string[] = [];
let admin: ReturnType<typeof request.agent>;

const send = (method: 'post' | 'put', url: string, bytes: Buffer): request.Test =>
  admin[method](url).attach('file', bytes, { filename: 'package.json', contentType: 'application/json' });

function fileOf(version: string, change: (creatures: Json) => void = () => {}): Buffer {
  const pkg = exampleCopy();
  pkg.id = id;
  pkg.version = version;
  withCreature(change)(pkg);
  return bytesOf(pkg);
}

/** A stat block of some 9 KB: full notes and a long trait beside the values. */
const statBlock = () => ({
  gameSystem: id, ac: 0, speed: '', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, hpMax: 34,
  notes: 'Lurks under the pier. '.repeat(220).slice(0, 4_800),
  traits: [{ name: 'Old habits', description: 'Coils in the dark water and waits. '.repeat(120).slice(0, 4_000) }],
  values: CREATURE_VALUES(),
});

const tokensOf = (count: number, map: number) => Array.from({ length: count }, (_, at) => ({
  id: randomUUID(), name: `Eel ${map}.${at}`, imageUrl: '', position: { x: at % 40, y: Math.floor(at / 40) }, size: { width: 1, height: 1 },
  rotation: 0, layer: 'token', visible: true, conditions: [], controlledBy: null, characterId: null, type: 'npc', statBlock: statBlock(),
}));

beforeAll(async () => {
  await prisma.systemLog.updateMany({ where: { message: ADMIN_MFA_POLICY_MESSAGE }, data: { createdAt: new Date(Date.now() - 30 * DAY) } });
  if ((await prisma.systemLog.count({ where: { message: ADMIN_MFA_POLICY_MESSAGE } })) === 0) {
    await prisma.systemLog.create({ data: { level: 'INFO', message: ADMIN_MFA_POLICY_MESSAGE, createdAt: new Date(Date.now() - 30 * DAY) } });
  }
  resetAdminMfaPolicyCache();
  const user = await createTestUser({ role: 'ADMIN', displayName: 'Large maps admin' });
  users.push(user.id);
  admin = request.agent(app);
  expect((await admin.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  expect((await send('post', ROOT, fileOf('1.0.0'))).status).toBe(201);
  const campaign = await createTestCampaign(user.id, { gameSystem: id, name: 'Deep water' });
  campaigns.push(campaign.id);
  for (const [map, count] of [[0, TOKENS_PER_MAP], [1, 3], [2, TOKENS_PER_MAP]] as const) {
    await prisma.map.create({
      data: {
        campaignId: campaign.id, name: `Deep ${map}`, imageUrl: '', baseLayerUrl: '', width: 40, height: 40, gridSize: 50,
        annotations: [], wallSegments: [], tokens: toJson(tokensOf(count, map)),
      },
    });
  }
});

afterAll(async () => {
  try {
    await cleanupCampaigns(campaigns);
    await prisma.installedGameSystem.deleteMany({ where: { id } });
    await prisma.systemLog.deleteMany({ where: { userId: { in: users } } });
    await cleanupUsers(users);
  } finally {
    await prisma.$disconnect();
  }
});

it('brings every token on maps each past the share of memory a map may take, by itself under its lock', async () => {
  const sizes = await prisma.$queryRaw<{ size: number }[]>`
    SELECT octet_length("tokens"::text)::int AS size FROM "Map" WHERE "campaignId" = ${campaigns[0]} ORDER BY size`;
  expect(sizes.map((row) => row.size > MAP_LIMITS.alone)).toEqual([false, true, true]);

  const res = await send('put', `${ROOT}/${id}`, fileOf('2.0.0', (creatures) => { creatureField(creatures, 'nerve').max = 200; }));
  expect(res.status).toBe(200);
  const tokens = 2 * TOKENS_PER_MAP + 3;
  expect(res.body).toMatchObject({ creatureTokens: tokens, creatureValues: { tokens: { moved: tokens, cut: 0 } } });
  const [{ left }] = await prisma.$queryRaw<{ left: bigint }[]>`
    SELECT COUNT(*)::bigint AS left
    FROM "Map" m CROSS JOIN LATERAL jsonb_array_elements(m."tokens") AS token
    WHERE m."campaignId" = ${campaigns[0]} AND token -> 'statBlock' -> 'values' ? 'nerve'`;
  expect(Number(left)).toBe(0);
});
