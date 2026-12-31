/**
 * The administrator's routes for game system packages: list, preview,
 * import, update, enable and disable, remove.
 *
 * Only a platform administrator reaches any of them. A package file is
 * hostile whoever uploads it: it is held to its size before it is read
 * whole, and a refused one is answered with where and why. An update that
 * would show everyone a part only the GM reads is refused while a character
 * or a character template is on the system; one that changes what a sheet
 * holds goes through (packageUpdateRetired.e2e.test.ts), and so does one
 * that changes what a creature holds (packageUpdateCreatures.e2e.test.ts).
 * A system that CozyVTT ships is never changed or removed.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomBytes } from 'crypto';
import net, { type AddressInfo } from 'net';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import example from '../../validators/systemPackage/__fixtures__/examplePackage.json';
import { REFUSED, bytesOf, exampleAsRead, exampleCopy } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { largePackageFile } from '../../validators/systemPackage/__fixtures__/largePackage';
import { fixedTablesPackage, fullCreaturesPackage, fullPresetsPackage } from '../../validators/systemPackage/__fixtures__/maximalPackages';
import type { JsonValue } from '../../validators/systemPackage/canonical';
import { canonicalJson, definitionChecksum, packageChecksum } from '../../validators/systemPackage/canonical';
import { writePackageDefaults } from '../../validators/systemPackage/defaults';
import type { SystemPackage } from '../../validators/systemPackage/schema';
import * as reader from '../../validators/systemPackage/read';
import { PACKAGE_MAX_BYTES } from '../../validators/game-systems/sheetLimits';
import { BUILT_IN_SYSTEM_IDS } from '../../utils/rules/systemRules';
import { PACKAGE_FILE_READ_MS, SYSTEM_LOCK } from '../../services/installedGameSystems';
import { ADMIN_MFA_POLICY_MESSAGE, resetAdminMfaPolicyCache } from '../../services/adminMfaPolicy';
import { MFA_ENROLMENT_REQUIRED } from '../../middleware/adminMfa';
import logger from '../../utils/logger';
import { valuesMovedLine } from '../../game-systems/creatureValues';
import { prisma as appPrisma } from '../../config/database';
import { RESTORING_MESSAGE, endRestore, startReplacingDatabase, startRestore } from '../../services/restoreState';

jest.setTimeout(120_000);

type Json = { [key: string]: JsonValue };

const app = createTestApp();
const DAY = 24 * 60 * 60 * 1000;
const ROOT = '/api/admin/game-systems';
const [builtIn] = BUILT_IN_SYSTEM_IDS;

const users: string[] = [];
const campaigns: string[] = [];
const systems: string[] = [];

let adminId: string;
let admin: request.Agent;
let secondAdmin: request.Agent;
let lateAdmin: request.Agent;
let gm: request.Agent;
let player: request.Agent;
let spectator: request.Agent;
let playerId: string;
let campaignId: string;

async function signedIn(opts: Parameters<typeof createTestUser>[0]): Promise<{ id: string; agent: request.Agent }> {
  const user = await createTestUser(opts);
  users.push(user.id);
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  return { id: user.id, agent };
}

/** A package id of this run's own. */
function newId(): string {
  const id = `pkg-${randomBytes(8).toString('hex')}`;
  systems.push(id);
  return id;
}

/** The example package under `id`, with `change` made to it, as a file's bytes. */
function fileOf(id: string, change: (pkg: Json) => void = () => {}): Buffer {
  const pkg = exampleCopy();
  pkg.id = id;
  change(pkg);
  return bytesOf(pkg);
}

const sections = (pkg: Json): Json[] => (pkg.sheet as Json).sections as Json[];

/** The field or section of a package file with that id. */
function part(pkg: Json, id: string): Json {
  for (const section of sections(pkg)) {
    if (section.id === id && section.type !== 'group') return section;
    for (const field of (section.fields as Json[] | undefined) ?? []) if (field.id === id) return field;
  }
  throw new Error(`no part ${id}`);
}

function removePart(pkg: Json, id: string): void {
  for (const section of sections(pkg)) {
    const fields = (section.fields as Json[] | undefined) ?? [];
    const at = fields.findIndex((field) => field.id === id);
    if (at >= 0) fields.splice(at, 1);
  }
  (pkg.sheet as Json).sections = sections(pkg).filter((section) => section.id !== id || section.type === 'group');
}

const send = (agent: request.Agent, method: 'post' | 'put', url: string, bytes: Buffer): request.Test =>
  agent[method](url).attach('file', bytes, { filename: 'package.json', contentType: 'application/json' });

/** Imports the example under a new id, and answers with the id. */
async function imported(change?: (pkg: Json) => void): Promise<string> {
  const id = newId();
  const res = await send(admin, 'post', ROOT, fileOf(id, change));
  expect(res.status).toBe(201);
  return id;
}

const stored = (id: string) => prisma.installedGameSystem.findUnique({ where: { id } });

const logged = (id: string) => prisma.systemLog.findMany({
  where: { context: { path: ['packageId'], equals: id } },
  orderBy: { createdAt: 'asc' },
  select: { level: true, message: true, userId: true, context: true },
});

/** The checksum of the file's package as stored: the file with the defaults it leaves out written in. */
const exampleChecksum = (id: string): string => {
  const file = JSON.parse(fileOf(id).toString('utf8')) as SystemPackage;
  writePackageDefaults(file, 'file');
  return packageChecksum(canonicalJson(file as unknown as JsonValue));
};

/** What an update answers for the sheets' values when it moves and brings back none. */
const NONE_MOVED = { characters: { moved: 0, back: 0 }, characterTemplates: { moved: 0, back: 0 }, overLimit: 0, overLimitSheets: [] };

/** What an update answers for the creatures' values when it writes none into their notes. */
const NO_CREATURE_VALUES_WRITTEN = { creatures: { moved: 0, cut: 0 }, tokenTemplates: { moved: 0, cut: 0 }, tokens: { moved: 0, cut: 0 } };

beforeAll(async () => {
  // The two-factor policy started long ago here, so an administrator made
  // ten days ago is past the deadline and one made now is within it.
  await prisma.systemLog.updateMany({ where: { message: ADMIN_MFA_POLICY_MESSAGE }, data: { createdAt: new Date(Date.now() - 30 * DAY) } });
  if ((await prisma.systemLog.count({ where: { message: ADMIN_MFA_POLICY_MESSAGE } })) === 0) {
    await prisma.systemLog.create({ data: { level: 'INFO', message: ADMIN_MFA_POLICY_MESSAGE, createdAt: new Date(Date.now() - 30 * DAY) } });
  }
  resetAdminMfaPolicyCache();

  const first = await signedIn({ role: 'ADMIN', displayName: 'Package admin' });
  adminId = first.id;
  admin = first.agent;
  secondAdmin = (await signedIn({ role: 'ADMIN', displayName: 'Second package admin' })).agent;

  const late = await signedIn({ role: 'ADMIN', displayName: 'Late package admin' });
  await prisma.user.update({ where: { id: late.id }, data: { createdAt: new Date(Date.now() - 10 * DAY) } });
  lateAdmin = late.agent;

  const owner = await signedIn({ displayName: 'Package GM' });
  const seated = await signedIn({ displayName: 'Package player' });
  const watching = await signedIn({ displayName: 'Package spectator' });
  gm = owner.agent;
  player = seated.agent;
  spectator = watching.agent;
  playerId = seated.id;
  const campaign = await createTestCampaign(owner.id, { name: 'Package table' });
  campaignId = campaign.id;
  campaigns.push(campaign.id);
  await prisma.campaignMembership.createMany({
    data: [
      { userId: owner.id, campaignId, role: 'GM', characterIds: [] },
      { userId: seated.id, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: watching.id, campaignId, role: 'SPECTATOR', characterIds: [] },
    ],
  });
});

afterAll(async () => {
  try {
    await prisma.character.deleteMany({ where: { gameSystem: { in: systems } } });
    await prisma.characterTemplate.deleteMany({ where: { gameSystem: { in: systems } } });
    await prisma.creatureTemplate.deleteMany({ where: { gameSystem: { in: systems } } });
    await prisma.campaign.deleteMany({ where: { OR: [{ id: { in: campaigns } }, { gameSystem: { in: systems } }] } });
    await prisma.installedGameSystem.deleteMany({ where: { id: { in: systems }, builtIn: false } });
    await prisma.systemLog.deleteMany({ where: { userId: { in: users } } });
    await cleanupUsers(users);
  } finally {
    await prisma.$disconnect();
  }
});

describe('who may use the routes', () => {
  let id: string;

  beforeAll(async () => {
    id = await imported();
  });

  type Call = (agent: request.Agent) => request.Test;
  const routes: [string, Call, number][] = [
    ['GET /', (agent) => agent.get(ROOT), 200],
    ['POST /preview', (agent) => send(agent, 'post', `${ROOT}/preview`, fileOf(id)), 200],
    ['POST /', (agent) => send(agent, 'post', ROOT, fileOf(id)), 409],
    ['PUT /:id', (agent) => send(agent, 'put', `${ROOT}/${id}`, fileOf(id)), 200],
    ['PATCH /:id', (agent) => agent.patch(`${ROOT}/${id}`).send({ enabled: true }), 200],
    ['DELETE /:id', (agent) => agent.delete(`${ROOT}/nothing-of-that-id`), 404],
  ];

  it.each(routes)('%s answers an administrator', async (_name, call, status) => {
    expect((await call(admin)).status).toBe(status);
  });

  it.each(routes)('%s refuses a GM, a player, a spectator and a caller who is not signed in', async (_name, call) => {
    for (const agent of [gm, player, spectator]) {
      const res = await call(agent);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: 'Forbidden', message: expect.any(String) });
    }
    expect((await call(request.agent(app))).status).toBe(401);
  });

  it.each(routes)('%s refuses an administrator past the two-factor deadline', async (_name, call) => {
    const res = await call(lateAdmin);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe(MFA_ENROLMENT_REQUIRED);
  });

  it('a refused caller\'s file is not read, and nothing they sent changes anything', async () => {
    const read = jest.spyOn(reader, 'readSystemPackage');
    try {
      const fresh = newId();
      for (const agent of [gm, player, spectator, lateAdmin, request.agent(app)]) {
        await send(agent, 'post', ROOT, fileOf(fresh));
        await send(agent, 'post', `${ROOT}/preview`, fileOf(fresh));
        await send(agent, 'put', `${ROOT}/${id}`, fileOf(id, (pkg) => { pkg.version = '9.9.9'; }));
        await agent.patch(`${ROOT}/${id}`).send({ enabled: false });
        await agent.delete(`${ROOT}/${id}`);
      }
      expect(read).not.toHaveBeenCalled();
      expect(await stored(fresh)).toBeNull();
      expect(await stored(id)).toMatchObject({ version: '1.0.0', enabled: true });
    } finally {
      read.mockRestore();
    }
  });
});

describe('GET /api/admin/game-systems', () => {
  it('lists the systems CozyVTT ships and an imported package, with what names each', async () => {
    const id = await imported();
    const res = await admin.get(ROOT);
    expect(res.status).toBe(200);

    const row = res.body.systems.find((system: { id: string }) => system.id === id);
    expect(row).toEqual({
      id,
      builtIn: false,
      enabled: true,
      name: example.name,
      version: example.version,
      authors: example.authors,
      licenceName: example.licence.name,
      description: example.description,
      checksum: exampleChecksum(id),
      importedBy: { id: adminId, displayName: 'Package admin' },
      importedAt: expect.any(String),
      updatedAt: expect.any(String),
      counts: { campaigns: 0, characters: 0, characterTemplates: 0, creatures: 0 },
      previousVersion: null,
    });

    for (const system of BUILT_IN_SYSTEM_IDS) {
      expect(res.body.systems.find((entry: { id: string }) => entry.id === system)).toMatchObject({
        id: system, builtIn: true, enabled: true, name: null, version: null, authors: [], licenceName: null, description: null, checksum: null, importedBy: null, previousVersion: null,
        counts: { campaigns: expect.any(Number), characters: expect.any(Number), characterTemplates: expect.any(Number), creatures: expect.any(Number) },
      });
    }
    // The systems CozyVTT ships first, then packages by id.
    const ids: string[] = res.body.systems.map((system: { id: string }) => system.id);
    expect(ids.slice(0, BUILT_IN_SYSTEM_IDS.length).sort()).toEqual([...BUILT_IN_SYSTEM_IDS].sort());
  });

  it('never carries a definition', async () => {
    await imported();
    const res = await admin.get(ROOT);
    for (const system of res.body.systems) {
      expect(system).not.toHaveProperty('definition');
      expect(system).not.toHaveProperty('previousDefinition');
    }
    expect(res.text).not.toContain('"sections"');
    expect(res.text).not.toContain('strain_table');
  });

  it('counts the campaigns, characters, character templates and creatures on a system', async () => {
    const id = await imported();
    await prisma.campaign.create({ data: { name: 'On the package', ownerId: adminId, vibeSettings: {}, gameSystem: id } });
    await prisma.character.createMany({ data: [1, 2].map((n) => ({ userId: playerId, name: `Hand ${n}`, gameSystem: id, data: {} })) });
    await prisma.characterTemplate.createMany({ data: [1, 2, 3].map((n) => ({ name: `Start ${n}`, gameSystem: id, data: {} })) });
    await prisma.creatureTemplate.createMany({ data: [1, 2, 3, 4].map((n) => ({ name: `Gull ${n}`, gameSystem: id, statBlock: {} })) });

    const res = await admin.get(ROOT);
    expect(res.body.systems.find((system: { id: string }) => system.id === id).counts).toEqual({ campaigns: 1, characters: 2, characterTemplates: 3, creatures: 4 });
  });
});

describe('a row written by hand', () => {
  const rowOf = async (id: string) => {
    const res = await admin.get(ROOT);
    expect(res.status).toBe(200);
    return { row: res.body.systems.find((system: { id: string }) => system.id === id), bytes: Buffer.byteLength(res.text) };
  };

  it('answers values of the wrong type as none, and never sends what they hold', async () => {
    const id = await imported();
    const large = Object.fromEntries(Array.from({ length: 6000 }, (_, n) => [`key${n}`, 'x'.repeat(100)]));
    await prisma.installedGameSystem.update({
      where: { id },
      data: { definition: { id, authors: 'one text', licence: { name: 7 }, description: large } },
    });
    const { row, bytes } = await rowOf(id);
    expect(row).toMatchObject({ id, authors: [], licenceName: null, description: null });
    expect(bytes).toBeLessThan(100_000);

    for (const definition of [[1, 2, 3], 'text', 7, { licence: 'text', authors: { 0: 'a' } }, { licence: [large] }]) {
      await prisma.installedGameSystem.update({ where: { id }, data: { definition } });
      expect((await rowOf(id)).row).toMatchObject({ authors: [], licenceName: null, description: null });
    }
  });

  it('cuts values longer than the format allows, and lists no more authors than it does', async () => {
    const id = await imported();
    await prisma.installedGameSystem.update({
      where: { id },
      data: {
        name: 'n'.repeat(50_000),
        version: 'v'.repeat(50_000),
        checksum: 'c'.repeat(50_000),
        definition: {
          id,
          authors: [{ not: 'text' }, 'a'.repeat(50_000), 7, null, ...Array.from({ length: 40 }, (_, n) => `Author ${n}`)],
          licence: { name: 'l'.repeat(50_000) },
          description: 'd'.repeat(50_000),
        },
      },
    });
    const { row, bytes } = await rowOf(id);
    expect(row.name).toBe('n'.repeat(200));
    expect(row.version).toBe('v'.repeat(20));
    expect(row.checksum).toBe('c'.repeat(64));
    expect(row.licenceName).toBe('l'.repeat(200));
    expect(row.description).toBe('d'.repeat(1000));
    expect(row.authors).toEqual(['a'.repeat(200), ...Array.from({ length: 19 }, (_, n) => `Author ${n}`)]);
    expect(bytes).toBeLessThan(100_000);

    const patched = await admin.patch(`${ROOT}/${id}`).send({ enabled: false });
    expect(patched.body.system).toMatchObject({ name: 'n'.repeat(200), description: 'd'.repeat(1000), licenceName: 'l'.repeat(200) });
    expect(patched.body.system.authors).toHaveLength(20);
  });
});

describe('POST /api/admin/game-systems/preview', () => {
  it('answers with what the file holds, and installs nothing', async () => {
    const id = newId();
    const res = await send(admin, 'post', `${ROOT}/preview`, fileOf(id));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      ok: true,
      summary: {
        id,
        name: example.name,
        version: example.version,
        authors: example.authors,
        licenceName: example.licence.name,
        description: example.description,
        checksum: exampleChecksum(id),
        startingSheets: [
          { key: 'blank', name: 'Blank sheet', description: '', data: { grit: 50, knack: 50, nerve: 50, tinker: 0, hammer: 0, extra_dice: 0 } },
          { key: 'pilot', name: 'Harbour pilot', description: 'Quick hands and a steady eye for weather.', data: { calling: 'pilot', grit: 40, knack: 65, nerve: 55, tinker: 0, hammer: 0, extra_dice: 0 } },
        ],
        installed: null,
      },
    });
    // Of its own id: other files install packages of theirs meanwhile.
    expect(await prisma.installedGameSystem.count({ where: { id } })).toBe(0);
    expect(await logged(id)).toEqual([]);
  });

  it('answers a file it refuses with where and why, as 200', async () => {
    const res = await send(admin, 'post', `${ROOT}/preview`, fileOf(newId(), (pkg) => { pkg.surprise = true; delete pkg.name; }));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      ok: false,
      issues: [
        { path: 'name', place: 'name', reason: expect.any(String) },
        { path: 'surprise', place: 'surprise', reason: 'The format has no key of this name.' },
      ],
    });
  });

  it('names where a refused file\'s issue is by the titles and ids of its section and part, beside its path', async () => {
    const res = await send(admin, 'post', `${ROOT}/preview`, fileOf(newId(), (pkg) => { part(pkg, 'grit').default = 45.5; }));
    expect(res.body).toEqual({
      ok: false,
      issues: [{
        path: 'sheet.sections.1.fields.0.default',
        place: 'Makings (makings) \u203a Grit (grit) \u203a default',
        reason: 'This must be a whole number, since integer is not false.',
      }],
    });
  });

  it('for an installed id, gives the installed version and checksum and what the file would change', async () => {
    const id = await imported();
    await prisma.character.create({ data: { userId: playerId, name: 'On it', gameSystem: id, data: {} } });
    await prisma.characterTemplate.create({ data: { name: 'Start', gameSystem: id, data: {} } });

    const res = await send(admin, 'post', `${ROOT}/preview`, fileOf(id, (pkg) => {
      pkg.version = '2.0.0';
      removePart(pkg, 'motto');
      sections(pkg).push({ id: 'oaths', type: 'list', title: 'Oaths' });
    }));

    expect(res.status).toBe(200);
    expect(res.body.summary.version).toBe('2.0.0');
    expect(res.body.summary.installed).toEqual({
      version: '1.0.0',
      checksum: exampleChecksum(id),
      enabled: true,
      changes: {
        added: [{ id: 'oaths', type: 'list', label: 'Oaths', section: null }],
        removed: [{ id: 'motto', type: 'text', label: 'Motto', section: 'Identity', stored: true }],
        changed: [],
        widened: [],
        gmOnlyChanged: [],
        creatures: { added: [], removed: [], changed: [] },
      },
      characters: 1,
      characterTemplates: 1,
      creatures: null,
      tokenTemplates: null,
      creatureTokens: null,
      retiredValues: NONE_MOVED,
      creatureValues: NO_CREATURE_VALUES_WRITTEN,
      updateRefused: false,
      refusal: null,
    });
    expect(await stored(id)).toMatchObject({ version: '1.0.0', previousDefinition: null });
  });

  it('asks for the file', async () => {
    const none = await admin.post(`${ROOT}/preview`).send({ file: 'not a file' });
    expect(none.status).toBe(400);
    expect(none.body).toEqual({ error: 'Validation Error', message: 'Send the package as one file, in a form field called "file".' });

    const misnamed = await admin.post(`${ROOT}/preview`).attach('package', fileOf(newId()), 'package.json');
    expect(misnamed.status).toBe(400);
    expect(misnamed.body).toEqual({ error: 'Validation Error', message: 'Send the package as one file, in a form field called "file".' });
  });
});

describe('POST /api/admin/game-systems', () => {
  it('imports the example: the row holds the package as read, its checksum, name and version', async () => {
    const id = newId();
    const res = await send(admin, 'post', ROOT, fileOf(id));

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      message: 'Game system imported',
      system: expect.objectContaining({ id, builtIn: false, enabled: true, name: example.name, version: example.version, checksum: exampleChecksum(id) }),
    });
    expect(res.body.system).not.toHaveProperty('definition');

    const row = await stored(id);
    expect(row).toMatchObject({ builtIn: false, enabled: true, name: example.name, version: example.version, checksum: exampleChecksum(id), previousDefinition: null, importedById: adminId });
    expect(row?.definition).toEqual({ ...exampleAsRead(), id });
    // What the database gives back is still the package the checksum names.
    expect(definitionChecksum(row?.definition as object)).toBe(row?.checksum);
  });

  it('gives two files that differ in key order and spacing one checksum', async () => {
    const id = newId();
    const pkg = JSON.parse(fileOf(id).toString('utf8')) as Json;
    const reordered = Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(pkg).reverse()), null, 4), 'utf8');
    const res = await send(admin, 'post', ROOT, reordered);
    expect(res.status).toBe(201);
    expect(res.body.system.checksum).toBe(exampleChecksum(id));
  });

  it('refuses each kind of file the reader refuses, with its issues, and stores nothing', async () => {
    // Other test files may write packages into the same database meanwhile;
    // what this test imports carries its administrator and its start time.
    const started = new Date();
    expect(REFUSED.length).toBeGreaterThan(50);
    for (const refused of REFUSED) {
      const res = await send(admin, 'post', ROOT, refused.bytes);
      expect({ name: refused.name, status: res.status, body: res.body }).toEqual({
        name: refused.name,
        status: 400,
        body: { error: 'Invalid Package', message: 'This file is not a game system package CozyVTT can read. Nothing was imported.', issues: refused.issues.map((issue) => ({ ...issue, place: expect.any(String) })) },
      });
    }
    expect(await stored(example.id)).toBeNull();
    expect(await prisma.installedGameSystem.count({ where: { importedById: adminId, createdAt: { gte: started } } })).toBe(0);
  });

  it('refuses a file over 1 MB before it is read whole, and never hands it to the reader', async () => {
    const read = jest.spyOn(reader, 'readSystemPackage');
    try {
      const tooLarge = { path: '', place: '', reason: 'The file is larger than 1 MB, the most a package can be.' };
      const id = newId();
      const justOver = Buffer.concat([fileOf(id), Buffer.alloc(PACKAGE_MAX_BYTES + 1 - fileOf(id).length, 0x20)]);
      expect(justOver.length).toBe(PACKAGE_MAX_BYTES + 1);

      const one = await send(admin, 'post', ROOT, justOver);
      expect(one.status).toBe(400);
      expect(one.body.issues).toEqual([tooLarge]);

      const huge = await send(admin, 'post', ROOT, Buffer.alloc(8 * PACKAGE_MAX_BYTES, 0x20));
      expect(huge.status).toBe(400);
      expect(huge.body.issues).toEqual([tooLarge]);

      const preview = await send(admin, 'post', `${ROOT}/preview`, justOver);
      expect(preview.status).toBe(200);
      expect(preview.body).toEqual({ ok: false, issues: [tooLarge] });

      const installed = await imported();
      const update = await send(admin, 'put', `${ROOT}/${installed}`, Buffer.concat([fileOf(installed), Buffer.alloc(PACKAGE_MAX_BYTES, 0x20)]));
      expect(update.status).toBe(400);
      expect(update.body.issues).toEqual([tooLarge]);

      expect(read).toHaveBeenCalledTimes(1); // the import of `installed`
      expect(await stored(id)).toBeNull();

      // A file of exactly the limit is read.
      const atLimit = Buffer.concat([fileOf(id), Buffer.alloc(PACKAGE_MAX_BYTES - fileOf(id).length, 0x20)]);
      expect((await send(admin, 'post', ROOT, atLimit)).status).toBe(201);
    } finally {
      read.mockRestore();
    }
  });

  it('refuses an id that is installed, and leaves the installed package as it is', async () => {
    const id = await imported();
    const again = await send(admin, 'post', ROOT, fileOf(id, (pkg) => { pkg.version = '3.0.0'; }));
    expect(again.status).toBe(409);
    expect(again.body).toEqual({ error: 'Conflict', message: 'A game system with this id is already installed. Update it instead.' });
    expect(await stored(id)).toMatchObject({ version: '1.0.0' });
  });

  it('two imports of one id at once: one is imported, one is refused', async () => {
    const said = jest.spyOn(logger, 'log');
    try {
      // Several pairs, so that some meet in the database and not at the first look for the id.
      for (let round = 0; round < 6; round++) {
        const id = newId();
        const results = await Promise.all([send(admin, 'post', ROOT, fileOf(id)), send(secondAdmin, 'post', ROOT, fileOf(id))]);
        expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
        expect(results.find((res) => res.status === 409)?.body).toEqual({ error: 'Conflict', message: 'A game system with this id is already installed. Update it instead.' });
        expect(await prisma.installedGameSystem.count({ where: { id } })).toBe(1);
        expect((await logged(id)).length).toBe(1);
      }
      // The one refused is an ordinary refusal: the server log holds no error for it.
      expect(said.mock.calls.filter(([level]) => String(level) === 'error')).toEqual([]);
    } finally {
      said.mockRestore();
    }
  });

  it('refuses a file that names a system CozyVTT ships', async () => {
    for (const id of [builtIn, builtIn.toLowerCase()]) {
      const res = await send(admin, 'post', ROOT, fileOf(id));
      expect(res.status).toBe(400);
      expect(res.body.issues).toEqual([{ path: 'id', place: 'id', reason: expect.any(String) }]);
    }
    expect(await stored(builtIn)).toMatchObject({ builtIn: true, definition: null, name: null });
  });
});

describe('PUT /api/admin/game-systems/:id', () => {
  const NEXT = (pkg: Json): void => { pkg.version = '1.1.0'; };

  it('replaces the package and keeps the one it replaced', async () => {
    const id = await imported();
    const before = await stored(id);
    const res = await send(admin, 'put', `${ROOT}/${id}`, fileOf(id, (pkg) => {
      NEXT(pkg);
      pkg.name = 'Brine and Bellows, second printing';
      sections(pkg).push({ id: 'oaths', type: 'list', title: 'Oaths' });
    }));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      message: 'Game system updated',
      system: expect.objectContaining({ id, version: '1.1.0', name: 'Brine and Bellows, second printing' }),
      changes: { added: [{ id: 'oaths', type: 'list', label: 'Oaths', section: null }], removed: [], changed: [], widened: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] } },
      characters: 0,
      characterTemplates: 0,
      creatures: null,
      tokenTemplates: null,
      creatureTokens: null,
      retiredValues: NONE_MOVED,
      creatureValues: NO_CREATURE_VALUES_WRITTEN,
    });

    const after = await stored(id);
    expect(after).toMatchObject({ version: '1.1.0', name: 'Brine and Bellows, second printing', enabled: true, importedById: adminId });
    expect(after?.previousDefinition).toEqual(before?.definition);
    expect(after?.checksum).not.toBe(before?.checksum);
    expect(definitionChecksum(after?.definition as object)).toBe(after?.checksum);
    expect(res.body.system.checksum).toBe(after?.checksum);
  });

  it('an update that only adds goes through with a character and a template on the system', async () => {
    const id = await imported();
    const sheet = { name: 'Maren Tolk', motto: 'Read the water first.', luck: 12 };
    const character = await prisma.character.create({ data: { userId: playerId, name: 'Maren Tolk', gameSystem: id, data: sheet } });
    await prisma.characterTemplate.create({ data: { name: 'Start', gameSystem: id, data: sheet } });
    const before = await stored(id);

    const res = await send(admin, 'put', `${ROOT}/${id}`, fileOf(id, (pkg) => {
      NEXT(pkg);
      part(pkg, 'motto').label = 'Saying';
      part(pkg, 'luck').max = 200;
      (part(pkg, 'calling').options as Json[]).push({ id: 'cooper', label: 'Cooper' });
      (sections(pkg)[0].fields as Json[]).push({ id: 'berth', label: 'Berth', type: 'text' });
    }));

    expect(res.status).toBe(200);
    expect(res.body.changes).toEqual({
      added: [{ id: 'berth', type: 'text', label: 'Berth', section: 'Identity' }],
      removed: [],
      changed: [],
      widened: [
        { id: 'calling', type: 'select', label: 'Calling', section: 'Identity', widenings: [{ kind: 'optionsAdded', options: [{ id: 'cooper', label: 'Cooper' }] }] },
        { id: 'luck', type: 'number', label: 'Luck', section: 'Wear', widenings: [{ kind: 'bounds', min: 0, max: 200, integer: true }] },
      ],
      gmOnlyChanged: [],
      creatures: { added: [], removed: [], changed: [] },
    });
    expect(res.body).toMatchObject({ characters: 1, characterTemplates: 1 });
    expect((await stored(id))?.previousDefinition).toEqual(before?.definition);
    expect((await prisma.character.findUnique({ where: { id: character.id } }))?.data).toEqual(sheet);
  });

  describe('goes through while a character is on the system, with what it changes', () => {
    const cases: [string, (pkg: Json) => void, object][] = [
      ['a part taken away', (pkg) => removePart(pkg, 'motto'), { removed: [{ id: 'motto', type: 'text', label: 'Motto', section: 'Identity', stored: true }], changed: [] }],
      [
        'a part of another type',
        (pkg) => { const luck = part(pkg, 'luck'); delete luck.min; delete luck.max; delete luck.integer; luck.type = 'text'; },
        { removed: [], changed: [{ id: 'luck', type: 'number', label: 'Luck', section: 'Wear', changes: [{ kind: 'type', from: 'number', to: 'text' }] }] },
      ],
      [
        'an option taken away',
        (pkg) => { (part(pkg, 'calling').options as Json[]).splice(0, 1); },
        { removed: [], changed: [{ id: 'calling', type: 'select', label: 'Calling', section: 'Identity', changes: [{ kind: 'optionsRemoved', options: [{ id: 'shipwright', label: 'Shipwright' }] }] }] },
      ],
      [
        'a narrowed bound',
        (pkg) => { part(pkg, 'luck').max = 50; },
        { removed: [], changed: [{ id: 'luck', type: 'number', label: 'Luck', section: 'Wear', changes: [{ kind: 'bounds', min: 0, max: 50, integer: true }] }] },
      ],
    ];

    it.each(cases)('%s', async (_name, change, changes) => {
      const id = await imported();
      await prisma.character.create({ data: { userId: playerId, name: 'On it', gameSystem: id, data: {} } });
      const before = await stored(id);
      const file = fileOf(id, (pkg) => { NEXT(pkg); change(pkg); });

      const res = await send(admin, 'put', `${ROOT}/${id}`, file);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        message: 'Game system updated',
        system: expect.objectContaining({ id, version: '1.1.0' }),
        changes: { added: [], widened: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] }, ...changes },
        characters: 1,
        characterTemplates: 0,
        creatures: null,
        tokenTemplates: null,
        creatureTokens: null,
        retiredValues: NONE_MOVED,
        creatureValues: NO_CREATURE_VALUES_WRITTEN,
      });
      expect(await stored(id)).toMatchObject({ version: '1.1.0', previousDefinition: before?.definition });
    });

    it('and while only a character template is', async () => {
      const id = await imported();
      await prisma.characterTemplate.create({ data: { name: 'Start', gameSystem: id, data: {} } });
      const res = await send(admin, 'put', `${ROOT}/${id}`, fileOf(id, (pkg) => { NEXT(pkg); removePart(pkg, 'motto'); }));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ characters: 0, characterTemplates: 1 });
      expect(await stored(id)).toMatchObject({ version: '1.1.0' });
    });

    it('a part of the GM\'s that everyone would read: its values move to the record as the GM\'s and the part starts empty; a part made the GM\'s keeps its values', async () => {
      const id = await imported();
      const character = await prisma.character.create({ data: { userId: playerId, name: 'On it', gameSystem: id, data: { gm_notes: 'For the GM alone.', debts: 'Owes the cooper.' } } });
      const openedFile = fileOf(id, (pkg) => { NEXT(pkg); delete part(pkg, 'gm_notes').gmOnly; });

      const preview = await send(admin, 'post', `${ROOT}/preview`, openedFile);
      expect(preview.body.summary.installed).toMatchObject({
        updateRefused: false, refusal: null, changes: { gmOnlyChanged: [{ id: 'gm_notes', label: "GM's notes", section: null, gmOnly: false }] }, retiredValues: { characters: { moved: 1, back: 0 } },
      });

      const res = await send(admin, 'put', `${ROOT}/${id}`, openedFile);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ message: 'Game system updated', changes: { gmOnlyChanged: [{ id: 'gm_notes', label: "GM's notes", section: null, gmOnly: false }] }, retiredValues: { characters: { moved: 1, back: 0 } } });
      const sheet = (await prisma.character.findUniqueOrThrow({ where: { id: character.id } })).data as Record<string, unknown>;
      expect(sheet).not.toHaveProperty('gm_notes');
      expect(sheet).toMatchObject({ debts: 'Owes the cooper.', retired: { gm_notes: { label: "GM's notes", value: 'For the GM alone.', version: '1.0.0', gmOnly: true, type: 'longtext' } } });

      const closed = await send(admin, 'put', `${ROOT}/${id}`, fileOf(id, (pkg) => { pkg.version = '1.2.0'; delete part(pkg, 'gm_notes').gmOnly; part(pkg, 'debts').gmOnly = true; }));
      expect(closed.status).toBe(200);
      expect(closed.body.changes.gmOnlyChanged).toEqual([{ id: 'debts', label: 'Debts', section: 'Wear', gmOnly: true }]);
      expect((await prisma.character.findUniqueOrThrow({ where: { id: character.id } })).data).toMatchObject({ debts: 'Owes the cooper.' });
    });

    it('but not for a campaign or a creature, which hold no sheet', async () => {
      const id = await imported();
      await prisma.campaign.create({ data: { name: 'On the package', ownerId: adminId, vibeSettings: {}, gameSystem: id } });
      await prisma.creatureTemplate.create({ data: { name: 'Gull', gameSystem: id, statBlock: {} } });
      const res = await send(admin, 'put', `${ROOT}/${id}`, fileOf(id, (pkg) => { NEXT(pkg); removePart(pkg, 'motto'); }));
      expect(res.status).toBe(200);
    });
  });

  describe('goes through while creatures of the system are stored, when the file changes what a creature stores, and counts them', () => {
    const creatureSections = (pkg: Json): Json[] => (pkg.creatures as Json).sections as Json[];
    const grit = (pkg: Json): Json => ((creatureSections(pkg)[0].fields as Json[]).find((field) => field.id === 'grit'))!;
    /** The creatures' Grit made narrower, and their table of knacks taken away. */
    const narrowed = (pkg: Json): void => { NEXT(pkg); grit(pkg).max = 100; (pkg.creatures as Json).sections = [creatureSections(pkg)[0]]; };
    const narrowedReport = {
      added: [],
      removed: [{ id: 'knacks', type: 'table', label: 'Knacks', section: null, stored: true }],
      changed: [{ id: 'grit', type: 'number', label: 'Grit', section: 'Makings', changes: [{ kind: 'bounds', min: 1, max: 100, integer: true }] }],
    };
    const eel = (gameSystem: string | undefined, values?: Json) => ({
      ...(gameSystem === undefined ? {} : { gameSystem }), ac: 0, speed: '', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      ...(values === undefined ? {} : { values }),
    });
    const tokenOf = (n: number, statBlock: object | null) => ({
      id: `token-${n}`, name: `Eel ${n}`, imageUrl: '', position: { x: n % 30, y: Math.floor(n / 30) % 30 }, size: { width: 1, height: 1 },
      rotation: 0, layer: 'token', visible: true, conditions: [], controlledBy: null, characterId: null, type: 'npc', statBlock,
    });
    async function campaignOn(gameSystem: string | null): Promise<string> {
      const made = await prisma.campaign.create({ data: { name: 'Quay', ownerId: adminId, vibeSettings: {}, gameSystem } });
      campaigns.push(made.id);
      return made.id;
    }
    async function mapWith(onCampaign: string, tokens: unknown): Promise<void> {
      await prisma.map.create({
        data: {
          campaignId: onCampaign, name: 'Quay', imageUrl: '/api/assets/maps/placeholder', baseLayerUrl: '/api/assets/maps/placeholder',
          width: 30, height: 30, gridSize: 50, annotations: [], wallSegments: [], tokens: tokens as object,
        },
      });
    }

    it('a creature template on the system: the preview and the update count it, and its values that no longer fit are written into its notes', async () => {
      const id = await imported();
      const creature = await prisma.creatureTemplate.create({ data: { name: 'Eel', gameSystem: id, statBlock: eel(id, { grit: 150, nerve: 40 }) } });
      const before = await stored(id);
      const file = fileOf(id, narrowed);
      const written = { ...NO_CREATURE_VALUES_WRITTEN, creatures: { moved: 1, cut: 0 } };

      const preview = await send(admin, 'post', `${ROOT}/preview`, file);
      expect(preview.body.summary.installed).toMatchObject({
        creatures: 1, tokenTemplates: 0, creatureTokens: 0, creatureValues: written, updateRefused: false, refusal: null, changes: { creatures: narrowedReport },
      });

      const res = await send(admin, 'put', `${ROOT}/${id}`, file);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        message: 'Game system updated',
        system: expect.objectContaining({ id, version: '1.1.0' }),
        changes: { added: [], removed: [], changed: [], widened: [], gmOnlyChanged: [], creatures: narrowedReport },
        characters: 0,
        characterTemplates: 0,
        creatures: 1,
        tokenTemplates: 0,
        creatureTokens: 0,
        retiredValues: NONE_MOVED,
        creatureValues: written,
      });
      expect((await stored(id))?.previousDefinition).toEqual(before?.definition);
      expect((await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: creature.id } })).statBlock).toEqual({ ...eel(id, { nerve: 40 }), notes: `${valuesMovedLine('1.0.0', '1.1.0', new Date().toISOString())}\nGrit: 150` });
    });

    it('a token labelled with the system on a map of a campaign on it: counted, and the update goes through', async () => {
      const id = await imported();
      await mapWith(await campaignOn(id), [tokenOf(1, eel(id)), tokenOf(2, null)]);
      const res = await send(admin, 'put', `${ROOT}/${id}`, fileOf(id, narrowed));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ creatures: 0, tokenTemplates: 0, creatureTokens: 1, creatureValues: NO_CREATURE_VALUES_WRITTEN });
      expect(await stored(id)).toMatchObject({ version: '1.1.0' });
    });

    it('a creature shape left alone, or only added to, goes through with creatures and tokens on the system', async () => {
      const id = await imported();
      await prisma.creatureTemplate.create({ data: { name: 'Eel', gameSystem: id, statBlock: eel(id) } });
      await mapWith(await campaignOn(id), [tokenOf(1, eel(id))]);
      const res = await send(admin, 'put', `${ROOT}/${id}`, fileOf(id, (pkg) => {
        NEXT(pkg);
        grit(pkg).label = 'Sinew';
        grit(pkg).max = 400;
        (creatureSections(pkg)[0].fields as Json[]).push({ id: 'heft', label: 'Heft', type: 'number' });
      }));
      expect(res.status).toBe(200);
      // Nothing a creature stores changes, so the creatures are not walked or counted.
      expect(res.body).toMatchObject({
        creatures: null, tokenTemplates: null, creatureTokens: null, creatureValues: NO_CREATURE_VALUES_WRITTEN,
        changes: { creatures: { added: [{ id: 'heft', type: 'number', label: 'Heft', section: 'Makings' }], removed: [], changed: [] } },
      });
    });

    it('creatures whose stat block does not name the system are not counted: unlabelled, of another system or another package', async () => {
      const id = await imported();
      const onIt = await campaignOn(id);
      await mapWith(onIt, [tokenOf(1, eel(undefined)), tokenOf(2, eel('FIFTH_EDITION')), tokenOf(3, eel(`${id}-other`)), tokenOf(4, null)]);
      await mapWith(await campaignOn(id), {});
      await prisma.creatureTemplate.create({ data: { name: 'Gull', gameSystem: null, statBlock: eel('FIFTH_EDITION'), campaignId: onIt } });
      await prisma.tokenTemplate.create({ data: { name: 'Gull', type: 'npc', statBlock: eel(undefined), campaignId: onIt } });
      await prisma.tokenTemplate.create({ data: { name: 'Crate', type: 'object', campaignId: onIt } });
      const res = await send(admin, 'put', `${ROOT}/${id}`, fileOf(id, narrowed));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ creatures: 0, tokenTemplates: 0, creatureTokens: 0 });
    });

    // A stat block is read by its label (statBlockEntry), wherever it is kept.
    it.each<[string, (system: string, elsewhere: string) => Promise<unknown>, Record<string, number>]>([
      [
        'a creature with no game system of its own whose stat block names the system, as an archive imports one',
        (system, elsewhere) => prisma.creatureTemplate.create({ data: { name: 'Eel', gameSystem: null, statBlock: eel(system), campaignId: elsewhere } }),
        { creatures: 1, tokenTemplates: 0, creatureTokens: 0 },
      ],
      [
        'a token template whose stat block names the system',
        (system, elsewhere) => prisma.tokenTemplate.create({ data: { name: 'Eel', type: 'npc', statBlock: eel(system), campaignId: elsewhere } }),
        { creatures: 0, tokenTemplates: 1, creatureTokens: 0 },
      ],
      [
        'a token labelled with the system in a campaign on another system',
        (system, elsewhere) => mapWith(elsewhere, [tokenOf(1, eel(system))]),
        { creatures: 0, tokenTemplates: 0, creatureTokens: 1 },
      ],
    ])('%s: counted, and the update goes through', async (_name, store, counts) => {
      const id = await imported();
      await store(id, await campaignOn(null));
      const res = await send(admin, 'put', `${ROOT}/${id}`, fileOf(id, narrowed));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject(counts);
      expect(await stored(id)).toMatchObject({ version: '1.1.0' });
    });

    it('counts every labelled token of full maps', async () => {
      const id = await imported();
      const onIt = await campaignOn(id);
      const full = Array.from({ length: 1000 }, (_, n) => tokenOf(n, n % 5 === 0 ? eel(id) : n % 5 === 1 ? eel('FIFTH_EDITION') : null));
      await mapWith(onIt, full);
      await mapWith(onIt, full);
      await mapWith(onIt, Array.from({ length: 1000 }, (_, n) => tokenOf(n, null)));
      const preview = await send(admin, 'post', `${ROOT}/preview`, fileOf(id, narrowed));
      expect(preview.status).toBe(200);
      expect(preview.body.summary.installed).toMatchObject({ creatures: 0, tokenTemplates: 0, creatureTokens: 400, updateRefused: false });
    });
  });

  it('refuses a file of another id', async () => {
    const [id, other] = [await imported(), newId()];
    const res = await send(admin, 'put', `${ROOT}/${id}`, fileOf(other, NEXT));
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Validation Error', message: 'This file is a different game system: its id is not the one being updated. Nothing was changed.' });
    expect(await stored(id)).toMatchObject({ version: '1.0.0', previousDefinition: null });
    expect(await stored(other)).toBeNull();
  });

  it('refuses a file the reader refuses, with its issues', async () => {
    const id = await imported();
    const res = await send(admin, 'put', `${ROOT}/${id}`, fileOf(id, (pkg) => { pkg.surprise = 1; }));
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: 'Invalid Package',
      message: 'This file is not a game system package CozyVTT can read. Nothing was changed.',
      issues: [{ path: 'surprise', place: 'surprise', reason: 'The format has no key of this name.' }],
    });
    expect(await stored(id)).toMatchObject({ previousDefinition: null });
  });

  it('answers 404 for an id that is not installed, and installs nothing', async () => {
    const id = newId();
    for (const url of [`${ROOT}/${id}`, `${ROOT}/Not%20An%20Id`, `${ROOT}/${'a'.repeat(300)}`]) {
      const res = await send(admin, 'put', url, fileOf(id));
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: 'Not Found', message: 'Game system not found' });
    }
    expect(await stored(id)).toBeNull();
  });

  it('the same file again changes nothing, and keeps the earlier package', async () => {
    const id = await imported();
    const next = fileOf(id, NEXT);
    expect((await send(admin, 'put', `${ROOT}/${id}`, next)).status).toBe(200);
    const before = await stored(id);

    const res = await send(admin, 'put', `${ROOT}/${id}`, next);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ message: 'This is the package already installed. Nothing was changed.', changes: { added: [], removed: [], changed: [], gmOnlyChanged: [] } });
    expect(await stored(id)).toEqual(before);
    expect((await logged(id)).length).toBe(2);
  });

  it('a package whose file was at the limit is still read from its row: the same file is answered as installed, and a new one updates it', async () => {
    const id = newId();
    expect((await send(admin, 'post', ROOT, largePackageFile(id))).status).toBe(201);
    const row = await stored(id);
    expect(Buffer.byteLength(JSON.stringify(row?.definition))).toBeGreaterThan(PACKAGE_MAX_BYTES);
    await prisma.character.create({ data: { userId: playerId, name: 'On it', gameSystem: id, data: {} } });

    const same = await send(admin, 'put', `${ROOT}/${id}`, largePackageFile(id));
    expect(same.status).toBe(200);
    expect(same.body.message).toBe('This is the package already installed. Nothing was changed.');

    const preview = await send(admin, 'post', `${ROOT}/preview`, largePackageFile(id, '1.0.1'));
    expect(preview.body.summary.installed).toMatchObject({ changes: { added: [], removed: [], changed: [], gmOnlyChanged: [] }, updateRefused: false });

    const next = await send(admin, 'put', `${ROOT}/${id}`, largePackageFile(id, '1.0.1'));
    expect(next.status).toBe(200);
    expect(next.body).toMatchObject({ message: 'Game system updated', changes: { added: [], removed: [], changed: [], gmOnlyChanged: [] }, characters: 1 });
  });

  it('the file already installed is answered as such even when the installed package cannot be read', async () => {
    const id = await imported();
    const { checksum } = (await stored(id))!;
    await prisma.installedGameSystem.update({ where: { id }, data: { definition: { id, broken: true } } });
    await prisma.character.create({ data: { userId: playerId, name: 'On it', gameSystem: id, data: {} } });

    const res = await send(admin, 'put', `${ROOT}/${id}`, fileOf(id));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ message: 'This is the package already installed. Nothing was changed.', changes: { added: [], removed: [], changed: [], gmOnlyChanged: [], creatures: { added: [], removed: [], changed: [] } } });
    expect(await stored(id)).toMatchObject({ checksum, definition: { id, broken: true }, previousDefinition: null });
  });

  it('an installed package that can no longer be read is replaced with sheets on it, compared with nothing', async () => {
    const id = await imported();
    await prisma.installedGameSystem.update({ where: { id }, data: { definition: { id, broken: true } } });
    await prisma.character.create({ data: { userId: playerId, name: 'On it', gameSystem: id, data: {} } });

    const allowed = await send(admin, 'put', `${ROOT}/${id}`, fileOf(id, NEXT));
    expect(allowed.status).toBe(200);
    expect(allowed.body).toMatchObject({ message: 'Game system updated', changes: null, characters: 1 });
    expect((await stored(id))?.previousDefinition).toEqual({ id, broken: true });
  });
});

describe('a file as large as a package can be', () => {
  /**
   * The most a request that carries the largest legal file may take, and the
   * most the heap may grow across it. The slowest, an update, takes about
   * 1.2 s on a developer's machine and up to 3.3 s with every core busy and
   * coverage on; its heap grows by up to 60 MB.
   */
  const TIME_MS = 10_000;
  const HEAP_BYTES = 200 * 1024 * 1024;

  const files: [string, (id: string, version?: string) => Buffer][] = [
    ['four tables of 500 fixed rows with 50 labels each', fixedTablesPackage],
    ['starting sheets that fill a table of 49 columns', fullPresetsPackage],
    ['creatures as full as the format lets them be', fullCreaturesPackage],
  ];

  it.each(files)('%s: previewed, imported, previewed as an update and updated, each in bounded time and memory', async (_name, make) => {
    const id = newId();
    const steps: [string, () => request.Test, number][] = [
      ['preview', () => send(admin, 'post', `${ROOT}/preview`, make(id)), 200],
      ['import', () => send(admin, 'post', ROOT, make(id)), 201],
      // The installed package is read from its row, and compared.
      ['preview of an update', () => send(admin, 'post', `${ROOT}/preview`, make(id, '1.0.1')), 200],
      ['update', () => send(admin, 'put', `${ROOT}/${id}`, make(id, '1.0.1')), 200],
    ];
    const bodies: Record<string, Json> = {};
    for (const [step, call, status] of steps) {
      // The heap's growth across the request, whatever a collection inside it
      // freed: a reading can be too low, and never too high.
      const heapBefore = process.memoryUsage().heapUsed;
      const started = Date.now();
      const res = await call();
      const took = Date.now() - started;
      const grew = process.memoryUsage().heapUsed - heapBefore;
      expect({ step, status: res.status }).toEqual({ step, status });
      expect({ step, inTime: took < TIME_MS, took }).toEqual({ step, inTime: true, took });
      // A preview with nothing installed is the reading of the file alone, which the time an update is given leaves room for.
      if (step === 'preview') expect({ step, read: took < PACKAGE_FILE_READ_MS, took }).toEqual({ step, read: true, took });
      expect({ step, inMemory: grew < HEAP_BYTES, grew }).toEqual({ step, inMemory: true, grew });
      bodies[step] = res.body as Json;
    }
    expect(bodies.preview).toMatchObject({ ok: true, summary: { id, version: '1.0.0', installed: null } });
    const none = { added: [], removed: [], changed: [], gmOnlyChanged: [] };
    expect(bodies['preview of an update']).toMatchObject({ ok: true, summary: { version: '1.0.1', installed: { version: '1.0.0', changes: none, updateRefused: false } } });
    expect(bodies.update).toMatchObject({ message: 'Game system updated', changes: none, system: { id, version: '1.0.1' } });
    expect((await stored(id))?.version).toBe('1.0.1');
  });
});

describe('PATCH /api/admin/game-systems/:id', () => {
  it('disables and enables a package', async () => {
    const id = await imported();

    const off = await admin.patch(`${ROOT}/${id}`).send({ enabled: false });
    expect(off.status).toBe(200);
    expect(off.body).toEqual({ message: 'Game system disabled', system: expect.objectContaining({ id, enabled: false, name: example.name, authors: example.authors }) });
    expect(await stored(id)).toMatchObject({ enabled: false });

    const on = await admin.patch(`${ROOT}/${id}`).send({ enabled: true });
    expect(on.status).toBe(200);
    expect(on.body).toEqual({ message: 'Game system enabled', system: expect.objectContaining({ id, enabled: true }) });
    expect(await stored(id)).toMatchObject({ enabled: true });
  });

  it('takes only { enabled }', async () => {
    const id = await imported();
    for (const body of [{}, { enabled: 'no' }, { enabled: 0 }, { enabled: false, builtIn: true }, { enabled: false, name: 'Mine' }, []]) {
      const res = await admin.patch(`${ROOT}/${id}`).send(body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'Validation Error', message: 'Send { "enabled": true } or { "enabled": false }.' });
    }
    expect(await stored(id)).toMatchObject({ enabled: true, builtIn: false, name: example.name });
  });

  it('answers 404 for an id that is not installed', async () => {
    const res = await admin.patch(`${ROOT}/${newId()}`).send({ enabled: false });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Not Found', message: 'Game system not found' });
  });
});

/** What a removal refused for something on the system says, without the id to confirm. */
const IN_USE = 'This game system is in use. Nothing was removed. To convert everything on it and remove it, send its id as confirmId.';

/** The counts of a removal with nothing on the system (packageRemoval.e2e.test.ts has the conversion). */
const none = {
  campaigns: 0, characters: 0, characterTemplates: 0, creatureTemplates: 0, tokenTemplates: 0, tokens: 0,
  gmOnlyToNotes: 0, gmOnlyDropped: 0, creatureValuesCut: 0, restToGmNotes: 0, restToFurtherSheets: 0, everyValueToGmNotes: 0,
  notesCreated: 0, furtherCharactersCreated: 0, furtherTemplatesCreated: 0,
};

describe('DELETE /api/admin/game-systems/:id', () => {
  const references: [keyof typeof none, (id: string) => Promise<() => Promise<unknown>>][] = [
    ['campaigns', async (id) => {
      const made = await prisma.campaign.create({ data: { name: 'On the package', ownerId: adminId, vibeSettings: {}, gameSystem: id } });
      return () => prisma.campaign.delete({ where: { id: made.id } });
    }],
    ['characters', async (id) => {
      const made = await prisma.character.create({ data: { userId: playerId, name: 'On it', gameSystem: id, data: {} } });
      return () => prisma.character.delete({ where: { id: made.id } });
    }],
    ['characterTemplates', async (id) => {
      const made = await prisma.characterTemplate.create({ data: { name: 'Start', gameSystem: id, data: {} } });
      return () => prisma.characterTemplate.delete({ where: { id: made.id } });
    }],
    ['creatureTemplates', async (id) => {
      const made = await prisma.creatureTemplate.create({ data: { name: 'Gull', gameSystem: id, statBlock: {}, campaignId } });
      return () => prisma.creatureTemplate.delete({ where: { id: made.id } });
    }],
  ];

  it.each(references)('is refused with the counts while one of the %s names the system and no id confirms it, then removes it', async (kind, make) => {
    const id = await imported();
    const unmake = await make(id);

    const refused = await admin.delete(`${ROOT}/${id}`);
    expect(refused.status).toBe(409);
    expect(refused.body).toEqual({ error: 'Conflict', message: IN_USE, counts: { ...none, [kind]: 1 } });
    expect(await stored(id)).not.toBeNull();

    await unmake();
    const removed = await admin.delete(`${ROOT}/${id}`);
    expect(removed.status).toBe(204);
    expect(removed.text).toBe('');
    expect(await stored(id)).toBeNull();
    expect((await admin.delete(`${ROOT}/${id}`)).status).toBe(404);
  });

  it('a character made while the system is being removed is never left without it', async () => {
    const id = await imported();
    const [removed, made] = await Promise.all([
      admin.delete(`${ROOT}/${id}`),
      prisma.character.create({ data: { userId: playerId, name: 'Racing', gameSystem: id, data: {} } }).then(() => true, () => false),
    ]);
    // Either the character came first and the system stays, or the system went and the character was refused.
    expect([204, 409]).toContain(removed.status);
    expect(removed.status === 409).toBe(made);
    expect((await stored(id)) !== null).toBe(made);
    if (removed.status === 409) expect(removed.body.counts).toEqual({ ...none, characters: 1 });
  });
});

/**
 * A transaction left open with a character it has made on the system and
 * not yet saved, as a slow import or a save in flight holds one. Answers
 * with the way to end it, which takes the character back.
 */
async function openWriteOn(system: string): Promise<() => Promise<void>> {
  let end: () => void = () => {};
  const ended = new Promise<void>((resolve) => { end = resolve; });
  let made: () => void = () => {};
  const inserted = new Promise<void>((resolve) => { made = resolve; });
  const UNDO = new Error('taken back');
  const running = prisma.$transaction(async (tx) => {
    await tx.character.create({ data: { userId: playerId, name: 'Not saved yet', gameSystem: system, data: {} } });
    made();
    await ended;
    throw UNDO;
  }, { timeout: 60_000 }).catch((error: unknown) => {
    if (error !== UNDO) throw error;
  });
  await inserted;
  return async () => {
    end();
    await running;
  };
}

describe('while something on the system is being saved', () => {
  const busy = { error: 'Conflict', message: 'Something on this game system is being saved right now. Nothing was changed. Try again in a moment.' };

  it('an update, a disable and a removal wait a moment, then say to try again, and change nothing', async () => {
    expect(SYSTEM_LOCK.waitMs).toBe(3_000);
    const id = await imported();
    const before = await stored(id);
    const close = await openWriteOn(id);
    const shorter = jest.replaceProperty(SYSTEM_LOCK, 'waitMs', 300);
    try {
      const updated = await send(admin, 'put', `${ROOT}/${id}`, fileOf(id, (pkg) => { pkg.version = '1.1.0'; }));
      expect({ status: updated.status, body: updated.body }).toEqual({ status: 409, body: busy });

      const patched = await admin.patch(`${ROOT}/${id}`).send({ enabled: false });
      expect({ status: patched.status, body: patched.body }).toEqual({ status: 409, body: busy });

      const removed = await admin.delete(`${ROOT}/${id}`);
      expect({ status: removed.status, body: removed.body }).toEqual({ status: 409, body: busy });

      expect(await stored(id)).toEqual(before);
      expect((await logged(id)).length).toBe(1);
    } finally {
      shorter.restore();
      await close();
    }

    // Once it has ended, each goes through.
    expect((await send(admin, 'put', `${ROOT}/${id}`, fileOf(id, (pkg) => { pkg.version = '1.1.0'; }))).status).toBe(200);
    expect((await admin.patch(`${ROOT}/${id}`).send({ enabled: false })).status).toBe(200);
    expect((await admin.delete(`${ROOT}/${id}`)).status).toBe(204);
  });

  it('a system CozyVTT ships is refused at once, and its row is never locked', async () => {
    const close = await openWriteOn(builtIn);
    try {
      const started = Date.now();
      const answers = await Promise.all([
        send(admin, 'put', `${ROOT}/${builtIn}`, fileOf(newId())),
        admin.patch(`${ROOT}/${builtIn}`).send({ enabled: false }),
        admin.delete(`${ROOT}/${builtIn}`),
      ]);
      for (const res of answers) {
        expect(res.status).toBe(409);
        expect(res.body.message).toBe('This game system is part of CozyVTT and cannot be changed or removed.');
      }
      expect(Date.now() - started).toBeLessThan(2000);
    } finally {
      await close();
    }
  });

  it('a list, a preview and an import of another id do not wait', async () => {
    const id = await imported();
    const close = await openWriteOn(id);
    try {
      expect((await admin.get(ROOT)).status).toBe(200);
      expect((await send(admin, 'post', `${ROOT}/preview`, fileOf(id, (pkg) => { pkg.version = '1.1.0'; }))).status).toBe(200);
      expect((await send(admin, 'post', ROOT, fileOf(newId()))).status).toBe(201);
    } finally {
      await close();
    }
  });
});

describe('the id is answered before any file is read', () => {
  it('an update of an id that is not installed is 404 with no file, a file over the limit, or a refused one', async () => {
    const read = jest.spyOn(reader, 'readSystemPackage');
    try {
      const url = `${ROOT}/${newId()}`;
      const answers = [
        await admin.put(url),
        await admin.put(url).send({ file: 'not a file' }),
        await send(admin, 'put', url, Buffer.alloc(2 * PACKAGE_MAX_BYTES, 0x20)),
        await send(admin, 'put', url, Buffer.from('not json')),
        await admin.put(`${ROOT}/Not%20An%20Id`),
      ];
      for (const res of answers) expect({ status: res.status, body: res.body }).toEqual({ status: 404, body: { error: 'Not Found', message: 'Game system not found' } });
      expect(read).not.toHaveBeenCalled();
    } finally {
      read.mockRestore();
    }
  });

  it('a disable of an id that is not installed is 404 whatever its body', async () => {
    const res = await admin.patch(`${ROOT}/${newId()}`).send({ nothing: 'right' });
    expect(res.status).toBe(404);
  });
});

describe('a system CozyVTT ships', () => {
  const fixed = { error: 'Conflict', message: 'This game system is part of CozyVTT and cannot be changed or removed.' };

  it.each([...BUILT_IN_SYSTEM_IDS])('%s is never updated, disabled, enabled or removed', async (system) => {
    const before = await stored(system);
    expect(before).toMatchObject({ builtIn: true });

    for (const update of [send(admin, 'put', `${ROOT}/${system}`, fileOf(newId())), admin.put(`${ROOT}/${system}`)]) {
      const updated = await update;
      expect(updated.status).toBe(409);
      expect(updated.body).toEqual(fixed);
    }

    for (const body of [{ enabled: false }, { enabled: true }, {}]) {
      const patched = await admin.patch(`${ROOT}/${system}`).send(body);
      expect(patched.status).toBe(409);
      expect(patched.body).toEqual(fixed);
    }

    const removed = await admin.delete(`${ROOT}/${system}`);
    expect(removed.status).toBe(409);
    expect(removed.body).toEqual(fixed);

    expect(await stored(system)).toEqual(before);
    expect(await logged(system)).toEqual([]);
  });

  it.each([...BUILT_IN_SYSTEM_IDS])('a file that names %s is refused on import and on preview', async (system) => {
    const imported = await send(admin, 'post', ROOT, fileOf(system));
    expect(imported.status).toBe(400);
    expect(imported.body.issues).toEqual([{ path: 'id', place: 'id', reason: expect.any(String) }]);
    const preview = await send(admin, 'post', `${ROOT}/preview`, fileOf(system.toLowerCase()));
    expect(preview.body).toEqual({ ok: false, issues: [{ path: 'id', place: 'id', reason: expect.any(String) }] });
    expect(await stored(system)).toMatchObject({ builtIn: true, definition: null, name: null });
  });
});

describe('what stands in front of the routes', () => {
  it('one file of an administrator\'s is read at a time: a second sent while the first is still arriving is answered 429', async () => {
    const server = app.listen(0, '127.0.0.1');
    // A first upload that says it is long and sends only its beginning.
    let socket: net.Socket | undefined;
    try {
      await new Promise<void>((resolve) => { server.once('listening', resolve); });
      const { port } = server.address() as AddressInfo;
      const user = await createTestUser({ role: 'ADMIN', displayName: 'Slow package admin' });
      users.push(user.id);
      const login = await request(server).post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD });
      const cookie = String((login.headers['set-cookie'] as unknown as string[])[0]).split(';')[0];
      const preview = () => request(server).post(`${ROOT}/preview`).set('Cookie', cookie).attach('file', fileOf(newId()), 'package.json');
      /** Asks until the answer is `status`, for ten seconds at most. */
      const until = async (status: number, between: () => Promise<void> = async () => {}): Promise<request.Response> => {
        for (let tries = 0; ; tries++) {
          const res = await preview();
          if (res.status === status || tries >= 200) return res;
          await between();
          await new Promise((resolve) => { setTimeout(resolve, 50); });
        }
      };
      /** Opens an upload that says it is long and sends only its beginning. `answered` turns true once the server answers it. */
      const stall = async (): Promise<{ upload: net.Socket; answered: boolean }> => {
        const upload = net.connect(port, '127.0.0.1');
        socket = upload;
        const state = { upload, answered: false };
        upload.on('data', () => { state.answered = true; });
        await new Promise<void>((resolve) => { upload.once('connect', resolve); });
        upload.write([
          `POST ${ROOT}/preview HTTP/1.1`, 'Host: 127.0.0.1', `Cookie: ${cookie}`, 'Content-Type: multipart/form-data; boundary=cut', 'Content-Length: 100000', '',
          '--cut', 'Content-Disposition: form-data; name="file"; filename="package.json"', 'Content-Type: application/json', '', '{',
        ].join('\r\n'));
        return state;
      };

      // The stalled upload and the first question after it reach the server together, and either can
      // be the one being read. Where the question was, the upload has been answered 429 and holds
      // nothing, so another is opened.
      let stalled = await stall();
      const second = await until(429, async () => {
        if (!stalled.answered) return;
        stalled.upload.destroy();
        stalled = await stall();
      });
      expect(second.status).toBe(429);
      expect(second.body).toEqual({ error: 'Too Many Requests', message: 'Another game system package of yours is still being read. Try again when it has finished.' });
      // Another administrator is not held back by it.
      expect((await send(admin, 'post', `${ROOT}/preview`, fileOf(newId()))).status).toBe(200);

      stalled.upload.destroy();
      // The first has ended, so the next is read.
      expect((await until(200)).status).toBe(200);
    } finally {
      // Whatever failed above, the upload that never ends and the server go, or the file's run would wait on them.
      socket?.destroy();
      server.closeAllConnections();
      await new Promise((resolve) => { server.close(resolve); });
    }
  });

  it('a form that holds the null character is refused once it is read', async () => {
    const id = newId();
    const res = await admin.post(ROOT).field('note', 'a\u0000b').attach('file', fileOf(id), 'package.json');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Validation Error', message: 'Text cannot contain the null character (U+0000).' });
    expect(await stored(id)).toBeNull();
  });

  it('a request a browser sent from another site is refused, as on every route', async () => {
    const id = newId();
    const fromElsewhere = { 'Sec-Fetch-Site': 'same-site', Origin: 'http://localhost:8666' };
    const res = await admin.post(ROOT).set(fromElsewhere).attach('file', fileOf(id), 'package.json');
    expect(res.status).toBe(403);
    expect(await stored(id)).toBeNull();
    const installed = await imported();
    expect((await admin.delete(`${ROOT}/${installed}`).set(fromElsewhere)).status).toBe(403);
    expect(await stored(installed)).not.toBeNull();
  });

  it('nothing is imported while a restore replaces the database', async () => {
    const id = newId();
    expect(startRestore()).toBe(true);
    startReplacingDatabase();
    try {
      const res = await send(admin, 'post', ROOT, fileOf(id));
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: 'Service Unavailable', message: RESTORING_MESSAGE });
      expect((await admin.get(ROOT)).status).toBe(503);
    } finally {
      endRestore();
    }
    expect(await stored(id)).toBeNull();
  });

  it('a removal the database refuses for a row that names the system is answered 409 at once, as something being saved, never 500', async () => {
    const id = await imported();
    const refusal = Object.assign(new Error('Foreign key constraint violated'), { code: 'P2003', meta: { field_name: 'Character_gameSystem_fkey (index)' } });
    const transaction = jest.spyOn(appPrisma, '$transaction').mockRejectedValueOnce(refusal);
    try {
      const res = await admin.delete(`${ROOT}/${id}`);
      // The removal's transaction alone: no second one counts what is on the system, which could take the answer past the proxy.
      expect(transaction).toHaveBeenCalledTimes(1);
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: 'Conflict', message: 'Something on this game system is being saved right now. Nothing was changed. Try again in a moment.' });
      expect(await stored(id)).not.toBeNull();
    } finally {
      transaction.mockRestore();
    }
  });
});

describe('a change the database gives no more time', () => {
  const busy = { error: 'Conflict', message: 'Something on this game system is being saved right now. Nothing was changed. Try again in a moment.' };

  it.each([['at its next query', false], ['when it would be kept', true]])('a transaction that runs past its time is ended %s with the code P2028, and nothing it wrote is kept', async (_when, atCommit) => {
    const id = await imported();
    const failure: unknown = await appPrisma.$transaction(async (tx) => {
      await tx.installedGameSystem.update({ where: { id }, data: { enabled: false } });
      await new Promise((resolve) => { setTimeout(resolve, 400); });
      if (atCommit) return;
      await tx.installedGameSystem.count();
    }, { timeout: 100 }).then(() => null, (error: unknown) => error);
    expect((failure as { code?: unknown } | null)?.code).toBe('P2028');
    expect((await stored(id))?.enabled).toBe(true);
  });

  // The real one needs a database slower than the time a change is given, so the client's error is stood in for.
  it('an update, a restore, a disable and a removal are answered 409, never 500, and change nothing: an update and a restore say they took too long', async () => {
    const id = await imported();
    await send(admin, 'put', `${ROOT}/${id}`, fileOf(id, (pkg) => { pkg.version = '1.1.0'; }));
    const before = await stored(id);
    const timedOut = () => Object.assign(new Error('Transaction API error: Transaction already closed'), { code: 'P2028', meta: {} });
    // Nothing is on the package, so the timeout names no account; counting them is a second transaction.
    const tooLong = { error: 'Conflict', message: 'Bringing the characters, character templates and creatures on this game system to this version took longer than the server allows. Nothing was changed.', heaviestAccounts: [] };
    const calls: [string, () => request.Test, object, number][] = [
      ['update', () => send(admin, 'put', `${ROOT}/${id}`, fileOf(id, (pkg) => { pkg.version = '1.2.0'; })), tooLong, 2],
      ['restore', () => admin.post(`${ROOT}/${id}/restore`), tooLong, 2],
      ['disable', () => admin.patch(`${ROOT}/${id}`).send({ enabled: false }), busy, 1],
      ['removal', () => admin.delete(`${ROOT}/${id}`), busy, 1],
    ];
    for (const [name, call, answer, transactions] of calls) {
      const transaction = jest.spyOn(appPrisma, '$transaction').mockRejectedValueOnce(timedOut());
      try {
        const res = await call();
        expect({ name, transactions: transaction.mock.calls.length }).toEqual({ name, transactions });
        expect({ name, status: res.status, body: res.body }).toEqual({ name, status: 409, body: answer });
      } finally {
        transaction.mockRestore();
      }
    }
    expect(await stored(id)).toEqual(before);
    expect((await logged(id)).length).toBe(2);
  });

  it('any other failure of the database is still an error', async () => {
    const id = await imported();
    const transaction = jest.spyOn(appPrisma, '$transaction').mockRejectedValueOnce(Object.assign(new Error('Server has closed the connection'), { code: 'P1017' }));
    const error = jest.spyOn(logger, 'error').mockImplementation(() => logger);
    try {
      expect((await admin.patch(`${ROOT}/${id}`).send({ enabled: false })).status).toBe(500);
    } finally {
      transaction.mockRestore();
      error.mockRestore();
    }
  });
});

describe('the activity log', () => {
  it('holds each import, update, disable, enable and removal, with the administrator, the id, the version and the checksum', async () => {
    const id = await imported();
    const first = exampleChecksum(id);
    await send(admin, 'put', `${ROOT}/${id}`, fileOf(id, (pkg) => { pkg.version = '1.1.0'; }));
    const second = (await stored(id))?.checksum;
    await admin.patch(`${ROOT}/${id}`).send({ enabled: false });
    await admin.patch(`${ROOT}/${id}`).send({ enabled: false });
    await admin.patch(`${ROOT}/${id}`).send({ enabled: true });
    await admin.delete(`${ROOT}/${id}`);

    expect(await logged(id)).toEqual([
      { level: 'INFO', userId: adminId, message: `Imported the game system package ${id}, version 1.0.0`, context: { packageId: id, version: '1.0.0', checksum: first } },
      {
        level: 'INFO',
        userId: adminId,
        message: `Updated the game system package ${id} from version 1.0.0 to 1.1.0`,
        context: {
          packageId: id, version: '1.1.0', checksum: second, previousVersion: '1.0.0', previousChecksum: first, added: 0, removed: 0, changed: 0,
          charactersMoved: 0, charactersBack: 0, templatesMoved: 0, templatesBack: 0, creaturesMoved: 0, tokenTemplatesMoved: 0, tokensMoved: 0, creatureValuesCut: 0,
        },
      },
      { level: 'INFO', userId: adminId, message: `Disabled the game system package ${id}, version 1.1.0`, context: { packageId: id, version: '1.1.0', checksum: second } },
      { level: 'INFO', userId: adminId, message: `Enabled the game system package ${id}, version 1.1.0`, context: { packageId: id, version: '1.1.0', checksum: second } },
      { level: 'WARNING', userId: adminId, message: `Removed the game system package ${id}, version 1.1.0`, context: { packageId: id, version: '1.1.0', checksum: second } },
    ]);
  });

  it('holds nothing of a refused file, and the server log only where it was refused', async () => {
    const warned = jest.spyOn(logger, 'warn');
    try {
      const marker = 'SECRET-TEXT-OF-THE-FILE';
      const before = await prisma.systemLog.count({ where: { userId: adminId } });
      const res = await send(admin, 'post', ROOT, fileOf(newId(), (pkg) => { pkg.description = marker; pkg.name = `${marker}\u202e`; }));
      expect(res.status).toBe(400);

      expect(await prisma.systemLog.count({ where: { userId: adminId } })).toBe(before);
      const calls = warned.mock.calls.filter(([message]) => String(message) === 'Game system package refused');
      expect(calls).toEqual([['Game system package refused', { userId: adminId, action: 'import', issues: 1, paths: ['name'] }]]);
      expect(JSON.stringify(warned.mock.calls)).not.toContain(marker);
      expect(JSON.stringify(res.body)).not.toContain(marker);
    } finally {
      warned.mockRestore();
    }
  });
});
