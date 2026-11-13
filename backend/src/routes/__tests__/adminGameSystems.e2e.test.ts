/**
 * The administrator's routes for game system packages: list, preview,
 * import, update, enable and disable, remove.
 *
 * Only a platform administrator reaches any of them. A package file is
 * hostile whoever uploads it: it is held to its size before it is read
 * whole, and a refused one is answered with where and why. An update that
 * would drop or refuse a value some stored sheet may hold is refused while
 * a character or a character template is on the system. A system that
 * CozyVTT ships is never changed or removed.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomBytes } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import example from '../../validators/systemPackage/__fixtures__/examplePackage.json';
import { REFUSED, bytesOf, exampleCopy } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { largePackageFile } from '../../validators/systemPackage/__fixtures__/largePackage';
import type { JsonValue } from '../../validators/systemPackage/canonical';
import { canonicalJson, definitionChecksum, packageChecksum } from '../../validators/systemPackage/canonical';
import * as reader from '../../validators/systemPackage/read';
import { PACKAGE_MAX_BYTES } from '../../validators/game-systems/sheetLimits';
import { BUILT_IN_SYSTEM_IDS } from '../../utils/rules/systemRules';
import { ADMIN_MFA_POLICY_MESSAGE, resetAdminMfaPolicyCache } from '../../services/adminMfaPolicy';
import { MFA_ENROLMENT_REQUIRED } from '../../middleware/adminMfa';
import logger from '../../utils/logger';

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

const exampleChecksum = (id: string): string => packageChecksum(canonicalJson(JSON.parse(fileOf(id).toString('utf8')) as JsonValue));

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
    });

    for (const system of BUILT_IN_SYSTEM_IDS) {
      expect(res.body.systems.find((entry: { id: string }) => entry.id === system)).toMatchObject({
        id: system, builtIn: true, enabled: true, name: null, version: null, authors: [], licenceName: null, description: null, checksum: null, importedBy: null,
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

describe('POST /api/admin/game-systems/preview', () => {
  it('answers with what the file holds, and installs nothing', async () => {
    const id = newId();
    const before = await prisma.installedGameSystem.count();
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
          { key: 'blank', name: 'Blank sheet', description: '', data: { grit: 50, knack: 50, nerve: 50 } },
          { key: 'pilot', name: 'Harbour pilot', description: 'Quick hands and a steady eye for weather.', data: { calling: 'pilot', grit: 40, knack: 65, nerve: 55 } },
        ],
        installed: null,
      },
    });
    expect(await stored(id)).toBeNull();
    expect(await prisma.installedGameSystem.count()).toBe(before);
    expect(await logged(id)).toEqual([]);
  });

  it('answers a file it refuses with where and why, as 200', async () => {
    const res = await send(admin, 'post', `${ROOT}/preview`, fileOf(newId(), (pkg) => { pkg.surprise = true; delete pkg.name; }));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      ok: false,
      issues: [
        { path: 'name', reason: expect.any(String) },
        { path: 'surprise', reason: 'The format has no key of this name.' },
      ],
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
        added: [{ id: 'oaths', type: 'list' }],
        removed: [{ id: 'motto', type: 'text', stored: true }],
        changed: [],
        gmOnlyChanged: [],
      },
      characters: 1,
      characterTemplates: 1,
      updateRefused: true,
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
    expect(row?.definition).toEqual({ ...example, id });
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
    const before = await prisma.installedGameSystem.count({ where: { builtIn: false, id: { notIn: systems } } });
    expect(REFUSED.length).toBeGreaterThan(50);
    for (const refused of REFUSED) {
      const res = await send(admin, 'post', ROOT, refused.bytes);
      expect({ name: refused.name, status: res.status, body: res.body }).toEqual({
        name: refused.name,
        status: 400,
        body: { error: 'Invalid Package', message: 'This file is not a game system package CozyVTT can read. Nothing was imported.', issues: refused.issues },
      });
    }
    expect(await stored(example.id)).toBeNull();
    expect(await prisma.installedGameSystem.count({ where: { builtIn: false, id: { notIn: systems } } })).toBe(before);
  });

  it('refuses a file over 1 MB before it is read whole, and never hands it to the reader', async () => {
    const read = jest.spyOn(reader, 'readSystemPackage');
    try {
      const tooLarge = { path: '', reason: 'The file is larger than 1 MB, the most a package can be.' };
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
    const id = newId();
    const results = await Promise.all([send(admin, 'post', ROOT, fileOf(id)), send(secondAdmin, 'post', ROOT, fileOf(id))]);
    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
    expect(await prisma.installedGameSystem.count({ where: { id } })).toBe(1);
    expect((await logged(id)).length).toBe(1);
  });

  it('reads one file of an administrator\'s at a time', async () => {
    const [first, second] = [newId(), newId()];
    const results = await Promise.all([send(admin, 'post', ROOT, fileOf(first)), send(admin, 'post', ROOT, fileOf(second))]);
    const statuses = results.map((res) => res.status).sort();
    // Sent together, the second may arrive while the first is still being read.
    expect([[201, 201], [201, 429]]).toContainEqual(statuses);
  });

  it('refuses a file that names a system CozyVTT ships', async () => {
    for (const id of [builtIn, builtIn.toLowerCase()]) {
      const res = await send(admin, 'post', ROOT, fileOf(id));
      expect(res.status).toBe(400);
      expect(res.body.issues).toEqual([{ path: 'id', reason: expect.any(String) }]);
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
      changes: { added: [{ id: 'oaths', type: 'list' }], removed: [], changed: [], gmOnlyChanged: [] },
      characters: 0,
      characterTemplates: 0,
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
    expect(res.body.changes).toEqual({ added: [{ id: 'berth', type: 'text' }], removed: [], changed: [], gmOnlyChanged: [] });
    expect(res.body).toMatchObject({ characters: 1, characterTemplates: 1 });
    expect((await stored(id))?.previousDefinition).toEqual(before?.definition);
    expect((await prisma.character.findUnique({ where: { id: character.id } }))?.data).toEqual(sheet);
  });

  describe('is refused while a character is on the system, with what it would change', () => {
    const cases: [string, (pkg: Json) => void, object][] = [
      ['a part taken away', (pkg) => removePart(pkg, 'motto'), { removed: [{ id: 'motto', type: 'text', stored: true }], changed: [] }],
      [
        'a part of another type',
        (pkg) => { const luck = part(pkg, 'luck'); delete luck.min; delete luck.max; delete luck.integer; luck.type = 'text'; },
        { removed: [], changed: [{ id: 'luck', type: 'number', changes: [{ kind: 'type', from: 'number', to: 'text' }] }] },
      ],
      [
        'an option taken away',
        (pkg) => { (part(pkg, 'calling').options as Json[]).splice(0, 1); },
        { removed: [], changed: [{ id: 'calling', type: 'select', changes: [{ kind: 'optionsRemoved', options: ['shipwright'] }] }] },
      ],
      [
        'a narrowed bound',
        (pkg) => { part(pkg, 'luck').max = 50; },
        { removed: [], changed: [{ id: 'luck', type: 'number', changes: [{ kind: 'bounds' }] }] },
      ],
    ];

    it.each(cases)('%s', async (_name, change, changes) => {
      const id = await imported();
      const character = await prisma.character.create({ data: { userId: playerId, name: 'On it', gameSystem: id, data: {} } });
      const before = await stored(id);
      const file = fileOf(id, (pkg) => { NEXT(pkg); change(pkg); });

      const res = await send(admin, 'put', `${ROOT}/${id}`, file);
      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        error: 'Conflict',
        message: 'This update takes away or changes parts of the sheet that characters or character templates on this game system may hold values for. Nothing was changed.',
        changes: { added: [], gmOnlyChanged: [], ...changes },
        characters: 1,
        characterTemplates: 0,
      });
      expect(await stored(id)).toEqual(before);
      expect((await logged(id)).map((entry) => entry.message)).toEqual([expect.stringContaining('Imported')]);

      // With no character on it, the same file goes through, and says the same.
      await prisma.character.delete({ where: { id: character.id } });
      const allowed = await send(admin, 'put', `${ROOT}/${id}`, file);
      expect(allowed.status).toBe(200);
      expect(allowed.body.changes).toEqual({ added: [], gmOnlyChanged: [], ...changes });
      expect(await stored(id)).toMatchObject({ version: '1.1.0' });
    });

    it('and while only a character template is', async () => {
      const id = await imported();
      await prisma.characterTemplate.create({ data: { name: 'Start', gameSystem: id, data: {} } });
      const res = await send(admin, 'put', `${ROOT}/${id}`, fileOf(id, (pkg) => { NEXT(pkg); removePart(pkg, 'motto'); }));
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ characters: 0, characterTemplates: 1 });
      expect(await stored(id)).toMatchObject({ version: '1.0.0', previousDefinition: null });
    });

    it('but not for a campaign or a creature, which hold no sheet', async () => {
      const id = await imported();
      await prisma.campaign.create({ data: { name: 'On the package', ownerId: adminId, vibeSettings: {}, gameSystem: id } });
      await prisma.creatureTemplate.create({ data: { name: 'Gull', gameSystem: id, statBlock: {} } });
      const res = await send(admin, 'put', `${ROOT}/${id}`, fileOf(id, (pkg) => { NEXT(pkg); removePart(pkg, 'motto'); }));
      expect(res.status).toBe(200);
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
      issues: [{ path: 'surprise', reason: 'The format has no key of this name.' }],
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
    expect(res.body).toMatchObject({ message: 'This is the package already installed. Nothing was changed.', changes: { added: [], removed: [], changed: [], gmOnlyChanged: [] } });
    expect(await stored(id)).toMatchObject({ checksum, definition: { id, broken: true }, previousDefinition: null });
  });

  it('an installed package that can no longer be read is replaced only while no sheet is on it', async () => {
    const id = await imported();
    await prisma.installedGameSystem.update({ where: { id }, data: { definition: { id, broken: true } } });
    const character = await prisma.character.create({ data: { userId: playerId, name: 'On it', gameSystem: id, data: {} } });

    const refused = await send(admin, 'put', `${ROOT}/${id}`, fileOf(id, NEXT));
    expect(refused.status).toBe(409);
    expect(refused.body).toEqual({
      error: 'Conflict',
      message: 'The installed package cannot be read, so what this update would change for the sheets on this game system cannot be worked out. Nothing was changed.',
      changes: null,
      characters: 1,
      characterTemplates: 0,
    });

    await prisma.character.delete({ where: { id: character.id } });
    const allowed = await send(admin, 'put', `${ROOT}/${id}`, fileOf(id, NEXT));
    expect(allowed.status).toBe(200);
    expect(allowed.body.changes).toBeNull();
    expect((await stored(id))?.previousDefinition).toEqual({ id, broken: true });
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

describe('DELETE /api/admin/game-systems/:id', () => {
  const none = { campaigns: 0, characters: 0, characterTemplates: 0, creatures: 0 };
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
    ['creatures', async (id) => {
      const made = await prisma.creatureTemplate.create({ data: { name: 'Gull', gameSystem: id, statBlock: {}, campaignId } });
      return () => prisma.creatureTemplate.delete({ where: { id: made.id } });
    }],
  ];

  it.each(references)('is refused with the counts while one of the %s names the system, then removes it', async (kind, make) => {
    const id = await imported();
    const unmake = await make(id);

    const refused = await admin.delete(`${ROOT}/${id}`);
    expect(refused.status).toBe(409);
    expect(refused.body).toEqual({
      error: 'Conflict',
      message: 'This game system is still in use. Nothing was removed.',
      counts: { ...none, [kind]: 1 },
    });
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

describe('a system CozyVTT ships', () => {
  const fixed = { error: 'Conflict', message: 'This game system is part of CozyVTT and cannot be changed or removed.' };

  it('is never updated, disabled, enabled or removed', async () => {
    const before = await stored(builtIn);

    const updated = await send(admin, 'put', `${ROOT}/${builtIn}`, fileOf(newId()));
    expect(updated.status).toBe(409);
    expect(updated.body).toEqual(fixed);

    for (const enabled of [false, true]) {
      const patched = await admin.patch(`${ROOT}/${builtIn}`).send({ enabled });
      expect(patched.status).toBe(409);
      expect(patched.body).toEqual(fixed);
    }

    const removed = await admin.delete(`${ROOT}/${builtIn}`);
    expect(removed.status).toBe(409);
    expect(removed.body).toEqual(fixed);

    expect(await stored(builtIn)).toEqual(before);
    expect(await logged(builtIn)).toEqual([]);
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
        context: { packageId: id, version: '1.1.0', checksum: second, previousVersion: '1.0.0', previousChecksum: first, added: 0, removed: 0, changed: 0 },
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
