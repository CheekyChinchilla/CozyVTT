/**
 * Each change an administrator makes to an installed game system package
 * is the registry's as soon as its route has answered: no restart loads it.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomBytes } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { bytesOf, exampleCopy, put } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { NO_SYSTEM, heldPackage, systemEntry, systemIsHeld, systemIsOffered } from '../../game-systems/registry';
import { sheetUnavailable } from '../../utils/gmNotes';
import { PACKAGE_RETIRED_MAX_BYTES } from '../../game-systems/retiredValues';

jest.setTimeout(60_000);

const app = createTestApp();
const ROOT = '/api/admin/game-systems';
const systems: string[] = [];
let adminId: string;
let admin: request.Agent;
let user: request.Agent;
let userId: string;

type Pkg = ReturnType<typeof exampleCopy>;

function newId(): string {
  const id = `pkg-reg-${randomBytes(6).toString('hex')}`;
  systems.push(id);
  return id;
}

function fileOf(id: string, change: (pkg: Pkg) => void = () => {}): Buffer {
  const pkg = exampleCopy();
  put(pkg, 'id', id);
  change(pkg);
  return bytesOf(pkg);
}

const send = (method: 'post' | 'put', url: string, bytes: Buffer): request.Test =>
  admin[method](url).attach('file', bytes, { filename: 'package.json', contentType: 'application/json' });

beforeAll(async () => {
  const adminUser = await createTestUser({ role: 'ADMIN', displayName: 'Administrator' });
  // An administrator has a week to set up two-step sign-in; this one was made just now.
  adminId = adminUser.id;
  admin = request.agent(app);
  expect((await admin.post('/api/auth/login').send({ email: adminUser.email, password: TEST_PASSWORD })).status).toBe(200);
  const plain = await createTestUser({ displayName: 'Maren\'s Player' });
  userId = plain.id;
  user = request.agent(app);
  expect((await user.post('/api/auth/login').send({ email: plain.email, password: TEST_PASSWORD })).status).toBe(200);
});

afterAll(async () => {
  await prisma.character.deleteMany({ where: { gameSystem: { in: systems } } });
  await prisma.installedGameSystem.deleteMany({ where: { id: { in: systems } } });
  await cleanupUsers([adminId, userId]);
  await prisma.$disconnect();
});

describe('the registry, after each of the administrator\'s routes', () => {
  it('holds an imported package at once, and a character can be made on it', async () => {
    const id = newId();
    expect(systemIsHeld(id)).toBe(false);

    const res = await send('post', ROOT, fileOf(id));
    expect(res.status).toBe(201);

    const entry = systemEntry(id);
    expect(entry.kind).toBe('package');
    if (entry.kind !== 'package') throw new Error('not held');
    expect(entry.checksum).toBe(res.body.system.checksum);
    expect(heldPackage(id)?.rowChecksum).toBe(res.body.system.checksum);
    expect(systemIsOffered(id)).toBe(true);
    expect(sheetUnavailable(id)).toBe(false);
    const made = await user.post('/api/characters').send({ name: 'Maren Tolk', gameSystem: id, data: { grit: 40 } });
    expect(made.status).toBe(201);
  });

  it('holds nothing for a preview, or for a file that is refused', async () => {
    const id = newId();
    expect((await send('post', `${ROOT}/preview`, fileOf(id))).status).toBe(200);
    expect(systemIsHeld(id)).toBe(false);
    expect((await send('post', ROOT, fileOf(id, (pkg) => put(pkg, 'cozyVttPackage', 99)))).status).toBe(400);
    expect(systemIsHeld(id)).toBe(false);
  });

  it('stops offering a disabled package, keeps holding it, and offers it again when it is enabled', async () => {
    const id = newId();
    await send('post', ROOT, fileOf(id));
    const before = systemEntry(id);

    expect((await admin.patch(`${ROOT}/${id}`).send({ enabled: false })).status).toBe(200);
    expect(systemIsOffered(id)).toBe(false);
    expect(systemIsHeld(id)).toBe(true);
    expect(systemEntry(id).kind).toBe('package');
    const refused = await user.post('/api/characters').send({ name: 'Maren Tolk', gameSystem: id });
    expect(refused.status).toBe(400);

    expect((await admin.patch(`${ROOT}/${id}`).send({ enabled: true })).status).toBe(200);
    expect(systemIsOffered(id)).toBe(true);
    // The package is the same one: its schema is built once for a checksum.
    expect(systemEntry(id).sheetSchema).toBe(before.sheetSchema);
  });

  it('holds an updated package\'s new definition, and checks a sheet by it', async () => {
    const id = newId();
    await send('post', ROOT, fileOf(id));
    const withoutField = await user.post('/api/characters').send({ name: 'Maren Tolk', gameSystem: id, data: { renown: 3 } });
    expect(withoutField.status).toBe(201);
    expect(withoutField.body.character.data).not.toHaveProperty('renown');

    const res = await send('put', `${ROOT}/${id}`, fileOf(id, (pkg) => {
      put(pkg, 'version', '2.0.0');
      (pkg.sheet as { sections: { fields?: unknown[] }[] }).sections[0].fields?.push({ id: 'renown', label: 'Renown', type: 'number', min: 0, max: 10 });
    }));
    expect(res.status).toBe(200);

    const entry = systemEntry(id);
    if (entry.kind !== 'package') throw new Error('not held');
    expect(entry.definition.version).toBe('2.0.0');
    expect(entry.checksum).toBe(res.body.system.checksum);
    const withField = await user.put(`/api/characters/${withoutField.body.character.id as string}`).send({ data: { name: 'Maren Tolk', renown: 3 } });
    expect(withField.status).toBe(200);
    expect(withField.body.character.data.renown).toBe(3);
  });

  it('keeps the package it held when an update is refused', async () => {
    const id = newId();
    await send('post', ROOT, fileOf(id));
    const before = systemEntry(id);
    // A sheet whose record of values no longer on the sheet is a few bytes inside its limit, which any value that moves takes past it.
    const full = { label: 'Old', value: 'x'.repeat(PACKAGE_RETIRED_MAX_BYTES - 100), version: '0.9.0', retiredAt: '2026-01-01T00:00:00.000Z' };
    await prisma.character.create({ data: { userId, name: 'Maren Tolk', gameSystem: id, data: { name: 'Maren Tolk', motto: 'Steady', retired: { old: full } } } });
    const res = await send('put', `${ROOT}/${id}`, fileOf(id, (pkg) => {
      put(pkg, 'version', '2.0.0');
      const identity = ((pkg.sheet as { sections: { fields?: { id: string }[] }[] }).sections[0].fields) ?? [];
      identity.splice(identity.findIndex((field) => field.id === 'motto'), 1);
    }));
    expect(res.status).toBe(409);
    expect(res.body.retiredValues).toMatchObject({ overLimit: 1 });
    expect(systemEntry(id)).toBe(before);
  });

  it('holds nothing for a removed package, which no request may name from then on', async () => {
    const id = newId();
    await send('post', ROOT, fileOf(id));
    expect(systemIsHeld(id)).toBe(true);

    expect((await admin.delete(`${ROOT}/${id}`)).status).toBe(204);

    expect(systemIsHeld(id)).toBe(false);
    expect(systemEntry(id)).toBe(NO_SYSTEM);
    const res = await user.post('/api/characters').send({ name: 'Maren Tolk', gameSystem: id });
    expect(res.status).toBe(400);
  });
});
