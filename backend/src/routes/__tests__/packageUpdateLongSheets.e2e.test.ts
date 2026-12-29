/**
 * An update of a package and its removal, with long sheets on it: the sheets
 * are read as their sizes allow, so that no more than about half a megabyte
 * of them, or one longer, is held at once, and every one is brought to the
 * new version, or converted.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomBytes, randomUUID } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { largestAnswerDuring } from '../../__tests__/helpers/statements';
import { bytesOf, exampleCopy } from '../../validators/systemPackage/__fixtures__/refused/cases';
import type { JsonValue } from '../../validators/systemPackage/canonical';
import { ADMIN_MFA_POLICY_MESSAGE, resetAdminMfaPolicyCache } from '../../services/adminMfaPolicy';

type Json = { [key: string]: JsonValue };
type Agent = ReturnType<typeof request.agent>;

const ROOT = '/api/admin/game-systems';
const DAY = 24 * 60 * 60 * 1000;
/** Sheets in each table, and how long one's story is: together they are far more than is read at once. */
const SHEETS = 7;
const STORY = 'Came ashore in the spring. '.repeat(5000);
const HELD_AT_MOST = 600_000;

const app = createTestApp();
const id = `pkg-${randomBytes(8).toString('hex')}`;
const users: string[] = [];
let admin: Agent;

/** The example package without its motto, which every sheet here holds. */
function nextVersion(): Buffer {
  const pkg = exampleCopy();
  pkg.id = id;
  pkg.version = '2.0.0';
  const identity = ((pkg.sheet as Json).sections as Json[])[0].fields as Json[];
  identity.splice(identity.findIndex((field) => field.id === 'motto'), 1);
  return bytesOf(pkg);
}

const send = (method: 'post' | 'put', url: string, bytes: Buffer): request.Test =>
  admin[method](url).attach('file', bytes, { filename: 'package.json', contentType: 'application/json' });

beforeAll(async () => {
  await prisma.systemLog.updateMany({ where: { message: ADMIN_MFA_POLICY_MESSAGE }, data: { createdAt: new Date(Date.now() - 30 * DAY) } });
  if ((await prisma.systemLog.count({ where: { message: ADMIN_MFA_POLICY_MESSAGE } })) === 0) {
    await prisma.systemLog.create({ data: { level: 'INFO', message: ADMIN_MFA_POLICY_MESSAGE, createdAt: new Date(Date.now() - 30 * DAY) } });
  }
  resetAdminMfaPolicyCache();
  const user = await createTestUser({ role: 'ADMIN', displayName: 'Long sheets admin' });
  users.push(user.id);
  admin = request.agent(app);
  await admin.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD }).expect(200);
  const pkg = exampleCopy();
  pkg.id = id;
  await send('post', ROOT, bytesOf(pkg)).expect(201);
  const sheets = Array.from({ length: SHEETS }, (_, n) => ({
    id: randomUUID(), name: `Hand ${n}`, gameSystem: id, data: { name: `Hand ${n}`, motto: `Motto ${n}`, grit: 40, story: STORY },
  }));
  await prisma.character.createMany({ data: sheets.map((sheet) => ({ ...sheet, userId: user.id })) });
  await prisma.characterTemplate.createMany({ data: sheets.map((sheet) => ({ ...sheet, createdById: user.id })) });
});

afterAll(async () => {
  try {
    await prisma.character.deleteMany({ where: { userId: { in: users } } });
    await prisma.characterTemplate.deleteMany({ where: { createdById: { in: users } } });
    await prisma.installedGameSystem.deleteMany({ where: { id } });
    await prisma.systemLog.deleteMany({ where: { userId: { in: users } } });
    await cleanupUsers(users);
  } finally {
    await prisma.$disconnect();
  }
});

it('brings long sheets to a new version a few at a time, counted first and then written', async () => {
  const preview = await largestAnswerDuring(() => send('post', `${ROOT}/preview`, nextVersion()).expect(200));
  const moved = { moved: SHEETS, back: 0 };
  expect(preview.result.body.summary.installed.retiredValues).toMatchObject({ characters: moved, characterTemplates: moved });

  const update = await largestAnswerDuring(() => send('put', `${ROOT}/${id}`, nextVersion()).expect(200));
  expect(update.result.body.retiredValues).toMatchObject({ characters: moved, characterTemplates: moved });
  const kept = await prisma.character.count({ where: { gameSystem: id, data: { path: ['retired', 'motto', 'version'], equals: '1.0.0' } } });
  expect(kept).toBe(SHEETS);

  expect(preview.largest).toBeLessThan(HELD_AT_MOST);
  expect(update.largest).toBeLessThan(HELD_AT_MOST);
});

it('converts long sheets a few at a time as the package is removed, counted first and then written', async () => {
  const preview = await largestAnswerDuring(() => admin.get(`${ROOT}/${id}/removal`).expect(200));
  expect(preview.result.body).toMatchObject({ counts: { characters: SHEETS, characterTemplates: SHEETS } });

  const removal = await largestAnswerDuring(() => admin.delete(`${ROOT}/${id}`).send({ confirmId: id }).expect(200));
  expect(await prisma.character.count({ where: { userId: users[0], gameSystem: null } })).toBeGreaterThanOrEqual(SHEETS);
  expect(await prisma.characterTemplate.count({ where: { createdById: users[0], gameSystem: null } })).toBeGreaterThanOrEqual(SHEETS);
  expect(await prisma.character.count({ where: { gameSystem: id } })).toBe(0);

  expect(preview.largest).toBeLessThan(HELD_AT_MOST);
  expect(removal.largest).toBeLessThan(HELD_AT_MOST);
});
