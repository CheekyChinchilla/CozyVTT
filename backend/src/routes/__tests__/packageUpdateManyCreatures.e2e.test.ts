/**
 * An update of a package with 5,000 tokens of its creatures on 50 maps, each
 * holding values the new version has no place for, and a restore back: both
 * finish well inside the time their transaction is given, every token is
 * brought to the new version with its values written into its notes, and
 * the preview counts them all. A write of the live table to the first map
 * the update walks waits for the update to commit, as the map's lock is
 * held to the end; how long is measured.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomBytes, randomUUID } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { CREATURE_VALUES, creatureField, creatureSection, withCreature } from '../../__tests__/helpers/creaturePackage';
import { bytesOf, exampleCopy } from '../../validators/systemPackage/__fixtures__/refused/cases';
import type { JsonValue } from '../../validators/systemPackage/canonical';
import { ADMIN_MFA_POLICY_MESSAGE, resetAdminMfaPolicyCache } from '../../services/adminMfaPolicy';
import { REPLACING_TRANSACTION } from '../../services/installedGameSystems';
import { toJson } from '../../utils/prisma-json';
import { valuesMovedLine } from '../../game-systems/creatureValues';
import { withMapsLocked } from '../../utils/mapTokens';
import { timeBudget, timeBudgetWithin } from '../../__tests__/helpers/timeBudget';

/** The maps, and the tokens on each. */
const MAPS = 50;
const TOKENS_PER_MAP = 100;
const TOKENS = MAPS * TOKENS_PER_MAP;

jest.setTimeout(600_000);

type Json = { [key: string]: JsonValue };
type Agent = ReturnType<typeof request.agent>;

const app = createTestApp();
const DAY = 24 * 60 * 60 * 1000;
const ROOT = '/api/admin/game-systems';
const id = `crt-many-${randomBytes(6).toString('hex')}`;
const users: string[] = [];
const campaigns: string[] = [];
let admin: Agent;

const send = (method: 'post' | 'put', url: string, bytes: Buffer): request.Test =>
  admin[method](url).attach('file', bytes, { filename: 'package.json', contentType: 'application/json' });

function fileOf(version: string, change: (creatures: Json) => void = () => {}): Buffer {
  const pkg = exampleCopy();
  pkg.id = id;
  pkg.version = version;
  withCreature(change)(pkg);
  return bytesOf(pkg);
}

/** Version 2.0.0: the creature's habitat taken away and its nerve no higher than 200, so every token has values written into its notes. */
const nextVersion = (): Buffer => fileOf('2.0.0', (creatures) => {
  creatureField(creatures, 'nerve').max = 200;
  const makings = creatureSection(creatures, 'makings');
  makings.fields = (makings.fields as Json[]).filter((field) => field.id !== 'habitat');
});

/** How long `work` takes, in milliseconds, with what it answers. */
async function timed<T>(work: () => Promise<T>): Promise<{ ms: number; value: T }> {
  const started = performance.now();
  const value = await work();
  return { ms: Math.round(performance.now() - started), value };
}

beforeAll(async () => {
  await prisma.systemLog.updateMany({ where: { message: ADMIN_MFA_POLICY_MESSAGE }, data: { createdAt: new Date(Date.now() - 30 * DAY) } });
  if ((await prisma.systemLog.count({ where: { message: ADMIN_MFA_POLICY_MESSAGE } })) === 0) {
    await prisma.systemLog.create({ data: { level: 'INFO', message: ADMIN_MFA_POLICY_MESSAGE, createdAt: new Date(Date.now() - 30 * DAY) } });
  }
  resetAdminMfaPolicyCache();
  const user = await createTestUser({ role: 'ADMIN', displayName: 'Many creatures admin' });
  users.push(user.id);
  admin = request.agent(app);
  expect((await admin.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  expect((await send('post', ROOT, fileOf('1.0.0'))).status).toBe(201);
  const campaign = await createTestCampaign(user.id, { gameSystem: id, name: 'Many tokens' });
  campaigns.push(campaign.id);
  const statBlock = { gameSystem: id, ac: 0, speed: '', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, hpMax: 34, notes: 'Lurks under the pier.', values: CREATURE_VALUES() };
  await prisma.map.createMany({
    data: Array.from({ length: MAPS }, (_, map) => ({
      campaignId: campaign.id, name: `Quay ${map}`, imageUrl: '', baseLayerUrl: '', width: 40, height: 40, gridSize: 50,
      annotations: [], wallSegments: [],
      tokens: toJson(Array.from({ length: TOKENS_PER_MAP }, (__, at) => ({
        id: randomUUID(), name: `Eel ${map}.${at}`, imageUrl: '', position: { x: at % 40, y: Math.floor(at / 40) }, size: { width: 1, height: 1 },
        rotation: 0, layer: 'token', visible: true, conditions: [], controlledBy: null, characterId: null, type: 'npc', statBlock,
      }))),
    })),
  });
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

it(`brings ${TOKENS.toLocaleString('en-US')} tokens on ${MAPS} maps to a new version and back, well inside the time a change is given`, async () => {
  const file = nextVersion();
  const moved = { creatures: { moved: 0, cut: 0 }, tokenTemplates: { moved: 0, cut: 0 }, tokens: { moved: TOKENS, cut: 0 } };
  const preview = await timed(() => send('post', `${ROOT}/preview`, file));
  expect(preview.value.status).toBe(200);
  expect(preview.value.body.summary.installed).toMatchObject({ creatureTokens: TOKENS, creatureValues: moved, updateRefused: false });

  const update = await timed(() => send('put', `${ROOT}/${id}`, file));
  expect(update.value.status).toBe(200);
  expect(update.value.body).toMatchObject({ creatureTokens: TOKENS, creatureValues: moved });
  const holding = await prisma.$queryRaw<{ count: bigint }[]>`
    SELECT COUNT(*)::bigint AS count
    FROM "Map" m CROSS JOIN LATERAL jsonb_array_elements(m."tokens") AS token
    WHERE m."campaignId" = ${campaigns[0]} AND token -> 'statBlock' -> 'values' ? 'nerve'`;
  expect(Number(holding[0].count)).toBe(0);
  const noted = await prisma.$queryRaw<{ count: bigint }[]>`
    SELECT COUNT(*)::bigint AS count
    FROM "Map" m CROSS JOIN LATERAL jsonb_array_elements(m."tokens") AS token
    WHERE m."campaignId" = ${campaigns[0]} AND token -> 'statBlock' ->> 'notes' = ${`Lurks under the pier.\n\n${valuesMovedLine('1.0.0', '2.0.0', new Date().toISOString())}\nNerve: 283\nHabitat: Under the pier`}`;
  expect(Number(noted[0].count)).toBe(TOKENS);

  const restore = await timed(() => admin.post(`${ROOT}/${id}/restore`));
  expect(restore.value.status).toBe(200);

  // Brought forward again: the restored version is the same as the first, so every token is walked and nothing more moves.
  const again = await timed(() => send('put', `${ROOT}/${id}`, file));
  expect(again.value.status).toBe(200);
  expect(again.value.body).toMatchObject({ creatureTokens: TOKENS, creatureValues: { tokens: { moved: 0, cut: 0 } } });

  process.stdout.write(`${TOKENS} tokens on ${MAPS} maps: preview ${preview.ms} ms, update ${update.ms} ms, restore ${restore.ms} ms, update again ${again.ms} ms\n`);
  // Room to spare for a slower server: a third of the time given on a developer's machine, and all of it in a slow run.
  for (const ms of [preview.ms, update.ms, restore.ms, again.ms]) expect(ms).toBeLessThan(timeBudgetWithin(REPLACING_TRANSACTION.timeout / 3, REPLACING_TRANSACTION.timeout));
});

it('holds back a write of the live table to a map it walks only until it commits, well under a second', async () => {
  const [{ id: firstMap }] = await prisma.$queryRaw<{ id: string }[]>`SELECT id FROM "Map" WHERE "campaignId" = ${campaigns[0]} ORDER BY id LIMIT 1`;
  // The first map the update locks, once it holds it: its lock is held to the commit, so a write waits longest there.
  const locked = async (): Promise<boolean> => {
    const [{ held }] = await prisma.$queryRaw<{ held: bigint }[]>`
      SELECT count(*) AS held FROM pg_locks
      WHERE locktype = 'advisory' AND granted AND objid::text::bigint = (hashtext(${firstMap})::bigint & 4294967295)`;
    return held > 0n;
  };
  const file = fileOf('3.0.0', (creatures) => { creatureField(creatures, 'grit').max = 50; });
  const update = timed(() => send('put', `${ROOT}/${id}`, file).then((res) => res));
  let waited = -1;
  for (let tries = 0; tries < 4_000 && waited < 0; tries += 1) {
    if (await locked()) {
      // A write of the live table to that map, as a token's move or a turn of initiative writes it.
      const started = performance.now();
      await withMapsLocked([firstMap], async () => undefined);
      waited = Math.round(performance.now() - started);
    }
  }
  const done = await update;
  expect(done.value.status).toBe(200);
  expect(done.value.body).toMatchObject({ creatureTokens: TOKENS, creatureValues: { tokens: { moved: TOKENS, cut: 0 } } });
  expect(waited).toBeGreaterThanOrEqual(0);
  process.stdout.write(`a write of the live table to the first of ${MAPS} maps waited ${waited} ms behind an update of ${TOKENS} tokens taking ${done.ms} ms\n`);
  expect(waited).toBeLessThan(timeBudget(1_000));
});
