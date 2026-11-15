/**
 * Loading the installed game system packages into the registry: every
 * package row is read as a stored package and its entry built, before the
 * server listens and again after a change; a row that cannot be read is
 * left out and written to the log.
 *
 * Runs in a schema of its own, so the rows it reads are its own.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import path from 'path';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '../../config/prismaClient';
import { createIsolatedSchema, type IsolatedSchema } from '../../__tests__/helpers/isolatedSchema';
import { captureLogs } from '../../__tests__/helpers/logCapture';
import { bytesOf, exampleCopy, put } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { readSystemPackage } from '../../validators/systemPackage';
import { NO_SYSTEM, heldPackages, holdPackages, systemEntry, systemIsHeld, systemIsOffered } from '../../game-systems/registry';
import { sheetUnavailable } from '../../utils/gmNotes';
import { toJson } from '../../utils/prisma-json';
import { ensureBuiltInSystems } from '../builtInSystems';
import {
  forgetInstalledSystems, loadInstalledSystems, loadInstalledSystemsAtStart, reloadAfterChange, reloadInstalledSystem,
} from '../loadedGameSystems';

jest.setTimeout(120_000);

let schema: IsolatedSchema;
let db: PrismaClient;

type Pkg = ReturnType<typeof exampleCopy>;

function accepted(id: string, change: (pkg: Pkg) => void = () => {}) {
  const pkg = exampleCopy();
  put(pkg, 'id', id);
  change(pkg);
  const read = readSystemPackage(bytesOf(pkg));
  if (!read.ok) throw new Error(`refused: ${JSON.stringify(read.issues)}`);
  return read;
}

async function store(id: string, options: { enabled?: boolean; change?: (pkg: Pkg) => void } = {}): Promise<string> {
  const read = accepted(id, options.change);
  await db.installedGameSystem.create({
    data: {
      id, builtIn: false, enabled: options.enabled ?? true, name: read.definition.name, version: read.definition.version,
      definition: toJson(read.definition), checksum: read.checksum,
    },
  });
  return read.checksum;
}

beforeAll(async () => {
  schema = createIsolatedSchema('loaded_game_systems_test');
  db = createPrismaClient(schema.url);
  await ensureBuiltInSystems(db);
});

afterEach(async () => {
  await db.installedGameSystem.deleteMany({ where: { builtIn: false } });
  holdPackages([]);
});

afterAll(async () => {
  await db.$disconnect();
  schema.drop();
});

describe('loading at start', () => {
  it('holds every package row, enabled or not, and the registry answers for each', async () => {
    const checksum = await store('tide-flats');
    await store('salt-road', { enabled: false });
    expect(systemEntry('tide-flats')).toBe(NO_SYSTEM);
    expect(sheetUnavailable('tide-flats')).toBe(true);

    const loaded = await loadInstalledSystems(db);

    expect(loaded).toEqual({ held: ['salt-road', 'tide-flats'], leftOut: [] });
    const entry = systemEntry('tide-flats');
    expect(entry.kind).toBe('package');
    expect(entry.id).toBe('tide-flats');
    if (entry.kind !== 'package') throw new Error('not a package');
    expect(entry.checksum).toBe(checksum);
    expect(entry.rules.gmOnlyFields).toEqual(['gm_notes']);
    expect(sheetUnavailable('tide-flats')).toBe(false);
    expect(systemIsOffered('tide-flats')).toBe(true);
    expect(systemIsHeld('salt-road')).toBe(true);
    expect(systemIsOffered('salt-road')).toBe(false);
  });

  it('holds no entry for a system CozyVTT ships: its row is not a package', async () => {
    await loadInstalledSystems(db);
    expect(heldPackages()).toEqual([]);
  });

  it('is the server\'s step before it listens, after the built-in rows are ensured', () => {
    const server = fs.readFileSync(path.join(__dirname, '../../server.ts'), 'utf8');
    const start = server.slice(server.indexOf('async function start()'));
    const ensured = start.indexOf('await ensureBuiltInSystemsAtStart(prisma)');
    const loaded = start.indexOf('await loadInstalledSystemsAtStart(prisma)');
    const listening = start.indexOf('httpServer.listen(');
    expect(ensured).toBeGreaterThan(-1);
    expect(loaded).toBeGreaterThan(ensured);
    expect(listening).toBeGreaterThan(loaded);
  });

  it('logs a database that cannot be read and holds nothing, so the server starts all the same', async () => {
    await store('tide-flats');
    await loadInstalledSystems(db);
    const logs = captureLogs();
    const broken = { installedGameSystem: { findMany: () => Promise.reject(new Error('the database is away')) } } as unknown as PrismaClient;

    await expect(loadInstalledSystemsAtStart(broken)).resolves.toBeUndefined();

    const entries = await logs.stop();
    expect(entries.some((entry) => entry.level === 'error' && String(entry.message).includes('installed game systems'))).toBe(true);
    // What cannot be read is not held: its sheets are closed.
    expect(systemIsHeld('tide-flats')).toBe(false);
  });
});

describe('a row that cannot be read as a package', () => {
  const cases: { name: string; write: (id: string) => Promise<unknown> }[] = [
    {
      name: 'no definition',
      write: (id) => db.installedGameSystem.create({ data: { id, builtIn: false, name: 'Lost', version: '1.0.0' } }),
    },
    {
      name: 'a definition that is no package',
      write: (id) => db.installedGameSystem.create({ data: { id, builtIn: false, definition: toJson({ hello: 'there' }) } }),
    },
    {
      name: 'a definition of another id',
      write: async (id) => db.installedGameSystem.create({ data: { id, builtIn: false, definition: toJson(accepted('some-other-id').definition) } }),
    },
    {
      name: 'hit points on a part only the GM reads, which the reader refuses and the entry builder alone would take',
      write: async (id) => {
        const definition = JSON.parse(JSON.stringify(accepted(id).definition)) as Pkg;
        put(definition, 'sheet.sections.3.gmOnly', true);
        return db.installedGameSystem.create({ data: { id, builtIn: false, definition: toJson(definition) } });
      },
    },
    {
      name: 'a formula that no longer reads',
      write: async (id) => {
        const definition = JSON.parse(JSON.stringify(accepted(id).definition)) as Pkg;
        put(definition, 'sheet.sections.1.fields.3.formula', 'grit +* 2');
        return db.installedGameSystem.create({ data: { id, builtIn: false, definition: toJson(definition) } });
      },
    },
  ];

  it.each(cases)('is left out and logged, and the others load: $name', async ({ write }) => {
    await store('tide-flats');
    await write('broken-row');
    const logs = captureLogs();

    const loaded = await loadInstalledSystems(db);

    const entries = await logs.stop();
    expect(loaded).toEqual({ held: ['tide-flats'], leftOut: ['broken-row'] });
    expect(systemIsHeld('broken-row')).toBe(false);
    expect(sheetUnavailable('broken-row')).toBe(true);
    expect(systemEntry('broken-row')).toBe(NO_SYSTEM);
    expect(systemEntry('tide-flats').kind).toBe('package');
    const logged = entries.filter((entry) => entry.level === 'error' && entry.gameSystem === 'broken-row');
    expect(logged).toHaveLength(1);
    expect(String(logged[0].message)).toContain('could not be loaded');
  });

  it('is logged with at most five reasons, each a place and a fixed sentence, and nothing else of the row', async () => {
    const secret = 'harbour-master-ledger';
    await db.installedGameSystem.create({
      data: { id: 'broken-row', builtIn: false, definition: toJson({ cozyVttPackage: 1, id: 'broken-row', name: secret, [secret]: 1, another: 2, more: 3, yet: 4, again: 5, last: 6, final: 7 }) },
    });
    const logs = captureLogs();
    await loadInstalledSystems(db);
    const lines = (await logs.stop()).filter((entry) => entry.gameSystem === 'broken-row');
    expect(lines).toHaveLength(1);
    const reasons = lines[0].reasons as { path: string; reason: string }[];
    expect(reasons.length).toBeGreaterThan(0);
    expect(reasons.length).toBeLessThanOrEqual(5);
    for (const reason of reasons) expect(Object.keys(reason).sort()).toEqual(['path', 'reason']);
    expect(JSON.stringify(lines[0])).not.toContain(`"name":"${secret}"`);
  });

  it('that held an entry before holds none after', async () => {
    await store('tide-flats');
    await loadInstalledSystems(db);
    expect(systemIsHeld('tide-flats')).toBe(true);
    await db.installedGameSystem.update({ where: { id: 'tide-flats' }, data: { definition: toJson({ broken: true }) } });

    await loadInstalledSystems(db);
    expect(systemIsHeld('tide-flats')).toBe(false);
  });
});

describe('loading one system again', () => {
  it('takes a row\'s new definition and its enabled value, and leaves the others', async () => {
    await store('tide-flats');
    await store('salt-road');
    await loadInstalledSystems(db);
    const salt = systemEntry('salt-road');

    const newer = accepted('tide-flats', (pkg) => put(pkg, 'version', '2.0.0'));
    await db.installedGameSystem.update({
      where: { id: 'tide-flats' },
      data: { definition: toJson(newer.definition), checksum: newer.checksum, version: '2.0.0', enabled: false },
    });
    // Nothing changes until it is loaded again.
    expect(systemIsOffered('tide-flats')).toBe(true);

    await reloadInstalledSystem('tide-flats', db);

    const entry = systemEntry('tide-flats');
    if (entry.kind !== 'package') throw new Error('not a package');
    expect(entry.checksum).toBe(newer.checksum);
    expect(entry.definition.version).toBe('2.0.0');
    expect(systemIsOffered('tide-flats')).toBe(false);
    expect(systemEntry('salt-road')).toBe(salt);
  });

  it('holds a row that is new, and none for a row that is gone, an id that never was or a built-in system', async () => {
    await store('tide-flats');
    await reloadInstalledSystem('tide-flats', db);
    expect(systemIsHeld('tide-flats')).toBe(true);

    await db.installedGameSystem.delete({ where: { id: 'tide-flats' } });
    await reloadInstalledSystem('tide-flats', db);
    expect(systemIsHeld('tide-flats')).toBe(false);

    await reloadInstalledSystem('never-installed', db);
    await reloadInstalledSystem('constructor', db);
    await reloadInstalledSystem('FIFTH_EDITION', db);
    expect(heldPackages()).toEqual([]);
    expect(systemEntry('FIFTH_EDITION').kind).toBe('builtIn');
  });

  it('asked for twice at once ends with the row as it is last', async () => {
    await store('tide-flats');
    const first = reloadInstalledSystem('tide-flats', db);
    await db.installedGameSystem.update({ where: { id: 'tide-flats' }, data: { enabled: false } });
    const second = reloadInstalledSystem('tide-flats', db);
    await Promise.all([first, second]);
    expect(systemIsHeld('tide-flats')).toBe(true);
    expect(systemIsOffered('tide-flats')).toBe(false);
  });

  it('keeps going after a load that failed', async () => {
    await store('tide-flats');
    const broken = { installedGameSystem: { findUnique: () => Promise.reject(new Error('the database is away')) } } as unknown as PrismaClient;
    await expect(reloadInstalledSystem('tide-flats', broken)).rejects.toThrow('the database is away');
    await reloadInstalledSystem('tide-flats', db);
    expect(systemIsHeld('tide-flats')).toBe(true);
  });
});

describe('loading a system again after an administrator changed it', () => {
  it('takes the change', async () => {
    await store('tide-flats');
    await reloadAfterChange('tide-flats', db);
    expect(systemIsOffered('tide-flats')).toBe(true);
    await db.installedGameSystem.update({ where: { id: 'tide-flats' }, data: { enabled: false } });
    await reloadAfterChange('tide-flats', db);
    expect(systemIsOffered('tide-flats')).toBe(false);
  });

  it('closes the system and logs it when the row cannot be read, and never throws: the change stands', async () => {
    await store('tide-flats');
    await store('salt-road');
    await loadInstalledSystems(db);
    const logs = captureLogs();
    const broken = { installedGameSystem: { findUnique: () => Promise.reject(new Error('the database is away')) } } as unknown as PrismaClient;

    await expect(reloadAfterChange('tide-flats', broken)).resolves.toBeUndefined();

    const entries = await logs.stop();
    expect(systemIsHeld('tide-flats')).toBe(false);
    expect(sheetUnavailable('tide-flats')).toBe(true);
    expect(systemIsHeld('salt-road')).toBe(true);
    expect(entries.some((entry) => entry.level === 'error' && entry.gameSystem === 'tide-flats')).toBe(true);
  });
});

describe('forgetting every package', () => {
  it('holds none, so each of their sheets is closed until they are loaded again', async () => {
    await store('tide-flats');
    await loadInstalledSystems(db);
    await forgetInstalledSystems();
    expect(heldPackages()).toEqual([]);
    expect(sheetUnavailable('tide-flats')).toBe(true);
    await loadInstalledSystems(db);
    expect(sheetUnavailable('tide-flats')).toBe(false);
  });
});
