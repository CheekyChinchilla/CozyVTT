/**
 * The rows of the game systems CozyVTT ships.
 *
 * A campaign, a character, a template and a creature name their game system
 * by the id of an InstalledGameSystem row, so each built-in system needs its
 * row before anything can be given it. The migration that made the table
 * inserts them. A database laid out by `prisma db push`, as the local test
 * database and a test's isolated schema are, runs no migration and has none,
 * so ensureBuiltInSystems inserts whichever is missing: the suite's global
 * setup calls it, and the server does before it listens.
 *
 * The isolated schema here starts as a pushed database does, with the table
 * and no row.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import path from 'path';
import type { PrismaClient } from '@prisma/client';
import { prisma as shared } from '../../config/database';
import { createPrismaClient } from '../../config/prismaClient';
import { createIsolatedSchema, type IsolatedSchema } from '../../__tests__/helpers/isolatedSchema';
import logger from '../../utils/logger';
import { BUILT_IN_SYSTEM_IDS } from '../../utils/rules/systemRules';
import { ensureBuiltInSystems, ensureBuiltInSystemsAtStart } from '../builtInSystems';

jest.setTimeout(120_000);

const ids = [...BUILT_IN_SYSTEM_IDS].sort();
const [first] = BUILT_IN_SYSTEM_IDS;

describe('the test database, which no migration laid out', () => {
  afterAll(async () => {
    await shared.$disconnect();
  });

  it('holds a row for each system CozyVTT ships, put there before any test ran', async () => {
    const rows = await shared.installedGameSystem.findMany({ where: { builtIn: true }, select: { id: true } });
    expect(rows.map((row) => row.id).sort()).toEqual(ids);
  });
});

describe('ensureBuiltInSystems, on a database with the table and no row', () => {
  let schema: IsolatedSchema;
  let db: PrismaClient;

  const systems = () => db.installedGameSystem.findMany({ orderBy: { id: 'asc' } });

  beforeAll(() => {
    schema = createIsolatedSchema('built_in_systems_test');
    db = createPrismaClient(schema.url);
  });

  afterAll(async () => {
    await db.$disconnect();
    schema.drop();
  });

  it('starts with none, where a character cannot be given a system', async () => {
    expect(await systems()).toEqual([]);
    const user = await db.user.create({ data: { email: 'rows@test.invalid', displayName: 'Rows', passwordHash: 'x' } });
    await expect(db.character.create({ data: { userId: user.id, name: 'Too soon', gameSystem: first, data: {} } }))
      .rejects.toMatchObject({ code: 'P2003' });
  });

  it('inserts a row for each system, built in and enabled, holding no package', async () => {
    await ensureBuiltInSystems(db);
    const rows = await systems();
    expect(rows.map((row) => row.id)).toEqual(ids);
    for (const row of rows) {
      expect(row).toMatchObject({ builtIn: true, enabled: true, name: null, version: null, definition: null, checksum: null, previousDefinition: null, importedById: null });
    }
  });

  it('changes nothing when every row is there', async () => {
    const before = await systems();
    await ensureBuiltInSystems(db);
    expect(await systems()).toEqual(before);
  });

  it('inserts only the one that is missing, and leaves a package\'s row as it is', async () => {
    await db.installedGameSystem.create({ data: { id: 'river-tales', name: 'River Tales', version: '1.0.0', definition: { id: 'river-tales' }, checksum: 'abc' } });
    await db.installedGameSystem.delete({ where: { id: first } });
    const before = await systems();

    await ensureBuiltInSystems(db);

    const after = await systems();
    expect(after.map((row) => row.id)).toEqual([...ids, 'river-tales'].sort());
    expect(after.filter((row) => row.id !== first)).toEqual(before);
    expect(after.find((row) => row.id === first)).toMatchObject({ builtIn: true, definition: null });
  });

  it('lets the server start when the rows cannot be written, and says so in the log', async () => {
    const away = new Error('the database is away');
    const failing = { installedGameSystem: { createMany: () => Promise.reject(away) } };
    const logged = jest.spyOn(logger, 'error').mockImplementation(() => logger);
    try {
      await expect(ensureBuiltInSystemsAtStart(failing as unknown as PrismaClient)).resolves.toBeUndefined();
      expect(logged.mock.calls).toEqual([['Could not check the rows of the built-in game systems at start', { err: away }]]);
    } finally {
      logged.mockRestore();
    }
  });

  describe('and the keys of the table', () => {
    it('refuse the delete of a system a character names', async () => {
      const user = await db.user.findFirstOrThrow({ where: { email: 'rows@test.invalid' } });
      const character = await db.character.create({ data: { userId: user.id, name: 'Held', gameSystem: 'river-tales', data: {} } });
      await expect(db.installedGameSystem.delete({ where: { id: 'river-tales' } })).rejects.toMatchObject({ code: 'P2003' });
      expect(await db.character.findUnique({ where: { id: character.id }, select: { gameSystem: true } })).toEqual({ gameSystem: 'river-tales' });

      // Once nothing names it, it goes.
      await db.character.delete({ where: { id: character.id } });
      await db.installedGameSystem.delete({ where: { id: 'river-tales' } });
      expect((await systems()).map((row) => row.id)).toEqual(ids);
    });

    it.each(['campaign', 'characterTemplate', 'creatureTemplate'] as const)('refuse the delete of a system a %s names', async (model) => {
      const user = await db.user.findFirstOrThrow({ where: { email: 'rows@test.invalid' } });
      await db.installedGameSystem.create({ data: { id: 'named-system', name: 'Named', version: '1.0.0' } });
      const made =
        model === 'campaign' ? await db.campaign.create({ data: { name: 'Held', ownerId: user.id, vibeSettings: {}, gameSystem: 'named-system' } })
        : model === 'characterTemplate' ? await db.characterTemplate.create({ data: { name: 'Held', data: {}, gameSystem: 'named-system' } })
        : await db.creatureTemplate.create({ data: { name: 'Held', statBlock: {}, gameSystem: 'named-system' } });
      await expect(db.installedGameSystem.delete({ where: { id: 'named-system' } })).rejects.toMatchObject({ code: 'P2003' });

      if (model === 'campaign') await db.campaign.delete({ where: { id: made.id } });
      else if (model === 'characterTemplate') await db.characterTemplate.delete({ where: { id: made.id } });
      else await db.creatureTemplate.delete({ where: { id: made.id } });
      await db.installedGameSystem.delete({ where: { id: 'named-system' } });
    });

    it('keep a package when the administrator who imported it is deleted, with no importer', async () => {
      const importer = await db.user.create({ data: { email: 'importer@test.invalid', displayName: 'Importer', passwordHash: 'x', platformRole: 'ADMIN' } });
      await db.installedGameSystem.create({ data: { id: 'kept-system', name: 'Kept', version: '1.0.0', importedById: importer.id } });

      await db.user.delete({ where: { id: importer.id } });

      expect(await db.installedGameSystem.findUnique({ where: { id: 'kept-system' }, select: { importedById: true, name: true } }))
        .toEqual({ importedById: null, name: 'Kept' });
      await db.installedGameSystem.delete({ where: { id: 'kept-system' } });
    });
  });
});

describe('the code that starts the server and the suite', () => {
  const read = (rel: string) => fs.readFileSync(path.resolve(__dirname, '../..', rel), 'utf8');

  it('inserts the rows before the server listens', () => {
    const start = /async function start\(\): Promise<void> \{([\s\S]*?)\n\}/.exec(read('server.ts'))?.[1] ?? '';
    expect(start.indexOf('await ensureBuiltInSystemsAtStart(prisma);')).toBeGreaterThan(-1);
    expect(start.indexOf('await ensureBuiltInSystemsAtStart(prisma);')).toBeLessThan(start.indexOf('httpServer.listen('));
  });

  it('inserts them before any test file runs', () => {
    expect(read('__tests__/helpers/jest.globalSetup.ts')).toContain('await ensureBuiltInSystems(');
  });
});
