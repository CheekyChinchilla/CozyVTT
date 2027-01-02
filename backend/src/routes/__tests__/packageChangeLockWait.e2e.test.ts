/**
 * An update, a restore or a removal of a package waits only so long for a
 * row something else holds: a character a slow save keeps locked does not
 * keep the administrator's request past the time the bundled proxy waits.
 * The change answers 409 as one something being saved holds back, to be
 * tried again in a moment, and changed nothing.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomBytes } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { bytesOf, exampleCopy } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { ADMIN_MFA_POLICY_MESSAGE, resetAdminMfaPolicyCache } from '../../services/adminMfaPolicy';
import { REPLACING_LOCK } from '../../services/installedGameSystems';
import { toJson } from '../../utils/prisma-json';

jest.setTimeout(120_000);

const app = createTestApp();
const DAY = 24 * 60 * 60 * 1000;
const ROOT = '/api/admin/game-systems';
const users: string[] = [];
const systems: string[] = [];
let admin: ReturnType<typeof request.agent>;
let ownerId = '';

/** How long a change waits for the row here, and how much longer it may take in all. */
const [WAITS_MS, AT_MOST_MS] = [500, 8_000];

const send = (method: 'post' | 'put', url: string, bytes: Buffer): request.Test =>
  admin[method](url).attach('file', bytes, { filename: 'package.json', contentType: 'application/json' });

/** A package of its own, with a character on it; answers its id and the character's. */
async function packageWithCharacter(): Promise<{ id: string; characterId: string }> {
  const id = `lock-${randomBytes(6).toString('hex')}`;
  systems.push(id);
  const pkg = exampleCopy();
  pkg.id = id;
  expect((await send('post', ROOT, bytesOf(pkg))).status).toBe(201);
  const character = await prisma.character.create({ data: { userId: ownerId, name: 'Held', gameSystem: id, data: toJson({ name: 'Held', motto: 'Slow to save' }) } });
  return { id, characterId: character.id };
}

/** The next version of that package: the motto taken away, so the character's sheet is written. */
function nextVersion(id: string): Buffer {
  const pkg = exampleCopy();
  pkg.id = id;
  pkg.version = '2.0.0';
  const sections = (pkg.sheet as { sections: { fields?: { id: string }[] }[] }).sections;
  const identity = sections[0].fields ?? [];
  identity.splice(identity.findIndex((field) => field.id === 'motto'), 1);
  return bytesOf(pkg);
}

/** Holds the character's row locked in a transaction of its own until it is let go, as a slow save would; resolves once the lock is taken. */
async function holdRow(characterId: string): Promise<{ letGo: () => Promise<void> }> {
  let taken: () => void = () => {};
  const isTaken = new Promise<void>((resolve) => { taken = resolve; });
  let end: () => void = () => {};
  const isOver = new Promise<void>((resolve) => { end = resolve; });
  const released = prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Character" WHERE id = ${characterId} FOR UPDATE`;
    taken();
    await isOver;
  }, { timeout: 60_000 });
  await isTaken;
  return { letGo: () => { end(); return released; } };
}

/** How long `work` takes, in milliseconds, with what it answers. */
async function timed<T>(work: () => Promise<T>): Promise<{ ms: number; value: T }> {
  const started = Date.now();
  const value = await work();
  return { ms: Date.now() - started, value };
}

beforeAll(async () => {
  await prisma.systemLog.updateMany({ where: { message: ADMIN_MFA_POLICY_MESSAGE }, data: { createdAt: new Date(Date.now() - 30 * DAY) } });
  if ((await prisma.systemLog.count({ where: { message: ADMIN_MFA_POLICY_MESSAGE } })) === 0) {
    await prisma.systemLog.create({ data: { level: 'INFO', message: ADMIN_MFA_POLICY_MESSAGE, createdAt: new Date(Date.now() - 30 * DAY) } });
  }
  resetAdminMfaPolicyCache();
  const user = await createTestUser({ role: 'ADMIN', displayName: 'Lock wait admin' });
  const owner = await createTestUser({ displayName: 'Lock wait owner' });
  users.push(user.id, owner.id);
  ownerId = owner.id;
  admin = request.agent(app);
  expect((await admin.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
});

afterAll(async () => {
  try {
    await prisma.character.deleteMany({ where: { userId: { in: users } } });
    await prisma.installedGameSystem.deleteMany({ where: { id: { in: systems } } });
    await prisma.systemLog.deleteMany({ where: { userId: { in: users } } });
    await cleanupUsers(users);
  } finally {
    await prisma.$disconnect();
  }
});

describe('a row another transaction holds', () => {
  const { waitMs } = REPLACING_LOCK;
  beforeEach(() => { jest.replaceProperty(REPLACING_LOCK, 'waitMs', WAITS_MS); });
  afterEach(() => { jest.restoreAllMocks(); });

  it('is waited for five seconds', () => { expect(waitMs).toBe(5_000); });

  it('ends an update in a few seconds as one something being saved holds back, nothing changed', async () => {
    const { id, characterId } = await packageWithCharacter();
    const before = await prisma.character.findUniqueOrThrow({ where: { id: characterId } });
    const { letGo } = await holdRow(characterId);
    const update = await timed(() => send('put', `${ROOT}/${id}`, nextVersion(id))).finally(letGo);
    expect({ status: update.value.status, body: update.value.body }).toEqual({
      status: 409,
      body: { error: 'Conflict', message: 'Something on this game system is being saved right now. Nothing was changed. Try again in a moment.' },
    });
    expect(update.ms).toBeGreaterThanOrEqual(WAITS_MS);
    expect(update.ms).toBeLessThan(AT_MOST_MS);
    expect(await prisma.character.findUniqueOrThrow({ where: { id: characterId } })).toEqual(before);
    expect((await prisma.installedGameSystem.findUniqueOrThrow({ where: { id } })).version).toBe('1.0.0');
  });

  it('ends a removal in a few seconds as one something being saved holds back, nothing changed', async () => {
    const { id, characterId } = await packageWithCharacter();
    const before = await prisma.character.findUniqueOrThrow({ where: { id: characterId } });
    const { letGo } = await holdRow(characterId);
    const removal = await timed(() => admin.delete(`${ROOT}/${id}`).send({ confirmId: id })).finally(letGo);
    expect({ status: removal.value.status, body: removal.value.body }).toEqual({
      status: 409,
      body: { error: 'Conflict', message: 'Something on this game system is being saved right now. Nothing was changed. Try again in a moment.' },
    });
    expect(removal.ms).toBeGreaterThanOrEqual(WAITS_MS);
    expect(removal.ms).toBeLessThan(AT_MOST_MS);
    expect(await prisma.character.findUniqueOrThrow({ where: { id: characterId } })).toEqual(before);
    expect(await prisma.installedGameSystem.findUnique({ where: { id } })).not.toBeNull();
  });
});
