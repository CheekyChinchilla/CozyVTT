/**
 * A write that names a game system the database has no row for is the
 * caller's to put right: 400, never 500.
 *
 * Every campaign, character, template and creature names its system by the
 * id of a row, and the database refuses an id that has none. The request
 * checks cannot promise the row is there: a system may be removed between
 * the check and the write. This runs the routes on a schema of its own
 * (helpers/isolatedSchema) that holds the tables and no system's row, so
 * every system a request may name is one the database refuses.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import type express from 'express';
import type { Prisma, PrismaClient } from '@prisma/client';
import { createPrismaClient } from '../../config/prismaClient';
import { createIsolatedSchema, type IsolatedSchema } from '../../__tests__/helpers/isolatedSchema';
import { BUILT_IN_SYSTEM_IDS } from '../../utils/rules/systemRules';
import { GAME_SYSTEM_NOT_INSTALLED_MESSAGE } from '../../game-systems/unknownSystem';

jest.setTimeout(120_000);

const PASSWORD = 'UnknownSystem1!Cozy';
const sharedUrl = process.env.DATABASE_URL;
const [system] = BUILT_IN_SYSTEM_IDS;
const refusal = { error: 'Validation Error', message: GAME_SYSTEM_NOT_INSTALLED_MESSAGE };

let schema: IsolatedSchema;
let db: PrismaClient;
let app: express.Express;
let gm: request.Agent;
let campaignId: string;
/** A blank sheet of the system, which its schema takes. */
let sheet: unknown;
const statBlock = { ac: 12, speed: '30 ft.', abilities: { str: 2, dex: 11, con: 9, int: 2, wis: 10, cha: 4 } };

beforeAll(async () => {
  if (!sharedUrl) throw new Error('This test needs DATABASE_URL');
  schema = createIsolatedSchema('unknown_game_system_test');
  process.env.DATABASE_URL = schema.url;
  db = createPrismaClient(schema.url);
  (global as unknown as { prisma?: unknown }).prisma = db;

  // Loaded once DATABASE_URL names the schema, as the server loads them at start.
  const { createTestApp } = require('../../__tests__/helpers/test-app') as typeof import('../../__tests__/helpers/test-app');
  const { hashPassword } = require('../../services/auth') as typeof import('../../services/auth');
  const { systemEntry } = require('../../game-systems/registry') as typeof import('../../game-systems/registry');
  app = createTestApp();
  sheet = systemEntry(system).templates?.get().data;

  const user = await db.user.create({
    data: { email: 'unknown-system@test.invalid', displayName: 'Unknown system', passwordHash: await hashPassword(PASSWORD), isApproved: true },
  });
  gm = request.agent(app);
  expect((await gm.post('/api/auth/login').send({ email: user.email, password: PASSWORD })).status).toBe(200);

  const made = await gm.post('/api/campaigns').send({ name: 'No system' });
  expect(made.status).toBe(201);
  campaignId = made.body.campaign.id;
});

afterAll(async () => {
  await db?.$disconnect();
  schema?.drop();
  process.env.DATABASE_URL = sharedUrl;
});

// Each test finds the schema with no system's row, whichever ran before it, and whichever runs alone.
beforeEach(async () => {
  expect(await db.installedGameSystem.count()).toBe(0);
});

it('a campaign made on it', async () => {
  const res = await gm.post('/api/campaigns').send({ name: 'Named', gameSystem: system });
  expect(res.status).toBe(400);
  expect(res.body).toEqual(refusal);
  expect(await db.campaign.count({ where: { name: 'Named' } })).toBe(0);
});

it('a campaign changed to it', async () => {
  const res = await gm.put(`/api/campaigns/${campaignId}`).send({ gameSystem: system });
  expect(res.status).toBe(400);
  expect(res.body).toEqual(refusal);
});

it('a character made on it', async () => {
  const res = await gm.post('/api/characters').send({ name: 'Named', gameSystem: system, data: sheet });
  expect(res.status).toBe(400);
  expect(res.body).toEqual(refusal);
  expect(await db.character.count({ where: { name: 'Named' } })).toBe(0);
});

it('a character template made on it', async () => {
  const res = await gm.post('/api/character-templates').send({ name: 'Named', gameSystem: system, data: sheet });
  expect(res.status).toBe(400);
  expect(res.body).toEqual(refusal);
  expect(await db.characterTemplate.count({ where: { name: 'Named' } })).toBe(0);
});

it('a creature made on it, and one changed to it', async () => {
  const made = await gm.post(`/api/campaigns/${campaignId}/creatures`).send({ name: 'Named', gameSystem: system, statBlock });
  expect(made.status).toBe(400);
  expect(made.body).toEqual(refusal);

  const plain = await gm.post(`/api/campaigns/${campaignId}/creatures`).send({ name: 'Plain', statBlock });
  expect(plain.status).toBe(201);
  const changed = await gm.put(`/api/campaigns/${campaignId}/creatures/${plain.body.id}`).send({ gameSystem: system });
  expect(changed.status).toBe(400);
  expect(changed.body).toEqual(refusal);
});

describe('a row that already names a system whose row is gone', () => {
  const gone = system;

  /** Runs `write` with the database's foreign keys set aside, as nothing in the app can. */
  const unchecked = async <T>(write: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
    db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
      return write(tx);
    });

  it('a character copied', async () => {
    const user = await db.user.findFirstOrThrow();
    const before = await db.character.count();
    const original = await unchecked((tx) => tx.character.create({ data: { userId: user.id, name: 'Left behind', gameSystem: gone, data: {} } }));
    const res = await gm.post(`/api/characters/${original.id}/copy`).send({});
    expect(res.status).toBe(400);
    expect(res.body).toEqual(refusal);
    expect(await db.character.count()).toBe(before + 1);
    await db.character.delete({ where: { id: original.id } });
  });

  it('a creature duplicated', async () => {
    const before = await db.creatureTemplate.count();
    const original = await unchecked((tx) => tx.creatureTemplate.create({ data: { name: 'Left behind', gameSystem: gone, statBlock, source: 'srd' } }));
    const res = await gm.post(`/api/campaigns/${campaignId}/creatures/${original.id}/duplicate`).send({});
    expect(res.status).toBe(400);
    expect(res.body).toEqual(refusal);
    expect(await db.creatureTemplate.count()).toBe(before + 1);
    await db.creatureTemplate.delete({ where: { id: original.id } });
  });

  it('a campaign imported from an archive that names it', async () => {
    const user = await db.user.findFirstOrThrow();
    const named = await unchecked(async (tx) => {
      const campaign = await tx.campaign.create({ data: { name: 'Archived', ownerId: user.id, vibeSettings: {}, gameSystem: gone } });
      await tx.campaignMembership.create({ data: { userId: user.id, campaignId: campaign.id, role: 'GM', characterIds: [] } });
      return campaign;
    });
    const exported = await gm.get(`/api/campaigns/${named.id}/export`).buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });
    expect(exported.status).toBe(200);
    const before = await db.campaign.count();

    const res = await gm.post('/api/campaigns/import').attach('file', exported.body as Buffer, 'archived.cozyvtt');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Import Failed', message: 'The archive names a game system that is not installed on this server, so nothing was imported.' });
    expect(await db.campaign.count()).toBe(before);
    await db.campaign.delete({ where: { id: named.id } });
  });
});

it('and each goes through once the row is there', async () => {
  await db.installedGameSystem.create({ data: { id: system, builtIn: true } });
  try {
    expect((await gm.post('/api/campaigns').send({ name: 'Named', gameSystem: system })).status).toBe(201);
    expect((await gm.post('/api/characters').send({ name: 'Named', gameSystem: system, data: sheet })).status).toBe(201);
  } finally {
    // The row goes again with what was made on it, so no other test finds it.
    await db.character.deleteMany({ where: { gameSystem: system } });
    await db.campaign.deleteMany({ where: { gameSystem: system } });
    await db.installedGameSystem.delete({ where: { id: system } });
  }
});
