/**
 * Every walk over the sheets and creatures on a package, the previews'
 * included, runs in a transaction given the time an update is given, stops
 * at that time's end, and gives the server's thread back after each row so
 * other requests are answered meanwhile. A walk past its time answers 409
 * and changes nothing.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomBytes } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { bytesOf, exampleCopy } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { ADMIN_MFA_POLICY_MESSAGE, resetAdminMfaPolicyCache } from '../../services/adminMfaPolicy';
import * as walkPace from '../../services/walkPace';
import { toJson } from '../../utils/prisma-json';

jest.setTimeout(120_000);

const app = createTestApp();
const DAY = 24 * 60 * 60 * 1000;
const ROOT = '/api/admin/game-systems';
const SHEETS = 30;
const users: string[] = [];
const systems: string[] = [];
let admin: ReturnType<typeof request.agent>;
let ownerId = '';
let ownerEmail = '';

const send = (method: 'post' | 'put', url: string, bytes: Buffer): request.Test =>
  admin[method](url).attach('file', bytes, { filename: 'package.json', contentType: 'application/json' });

function file(id: string, version: string): Buffer {
  const pkg = exampleCopy();
  pkg.id = id;
  pkg.version = version;
  const identity = ((pkg.sheet as { sections: { fields?: { id: string }[] }[] }).sections[0].fields) ?? [];
  if (version !== '1.0.0') identity.splice(identity.findIndex((field) => field.id === 'motto'), 1);
  return bytesOf(pkg);
}

/** A package with SHEETS characters on it, updated once so it has a version to restore. */
async function packageWithSheets(): Promise<string> {
  const id = `walk-${randomBytes(6).toString('hex')}`;
  systems.push(id);
  expect((await send('post', ROOT, file(id, '1.0.0'))).status).toBe(201);
  await prisma.character.createMany({
    data: Array.from({ length: SHEETS }, (_, at) => ({ userId: ownerId, name: `Hand ${at}`, gameSystem: id, data: toJson({ name: `Hand ${at}`, motto: 'Steady' }) })),
  });
  return id;
}

beforeAll(async () => {
  await prisma.systemLog.updateMany({ where: { message: ADMIN_MFA_POLICY_MESSAGE }, data: { createdAt: new Date(Date.now() - 30 * DAY) } });
  if ((await prisma.systemLog.count({ where: { message: ADMIN_MFA_POLICY_MESSAGE } })) === 0) {
    await prisma.systemLog.create({ data: { level: 'INFO', message: ADMIN_MFA_POLICY_MESSAGE, createdAt: new Date(Date.now() - 30 * DAY) } });
  }
  resetAdminMfaPolicyCache();
  const adminUser = await createTestUser({ role: 'ADMIN', displayName: 'Walk admin' });
  const owner = await createTestUser({ displayName: 'Walk owner' });
  users.push(adminUser.id, owner.id);
  ownerId = owner.id;
  ownerEmail = owner.email;
  admin = request.agent(app);
  expect((await admin.post('/api/auth/login').send({ email: adminUser.email, password: TEST_PASSWORD })).status).toBe(200);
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

describe('a walk past its time', () => {
  it('ends every preview, update, restore and removal with 409, nothing changed', async () => {
    const id = await packageWithSheets();
    expect((await send('put', `${ROOT}/${id}`, file(id, '2.0.0'))).status).toBe(200);
    const before = await prisma.character.findMany({ where: { gameSystem: id }, orderBy: { id: 'asc' } });
    const row = await prisma.installedGameSystem.findUniqueOrThrow({ where: { id } });
    // Every walk's time has already run out when it starts.
    const deadline = jest.spyOn(walkPace, 'walkDeadline').mockImplementation(() => Date.now() - 1);
    try {
      // Who holds the most on the package, so the administrator knows whom to ask.
      const heaviestAccounts = [{ displayName: 'Walk owner', email: ownerEmail, sheets: SHEETS, bytes: expect.any(Number) }];
      const preview = { error: 'Conflict', message: 'Working out what this would change for the characters, character templates and creatures on this game system took longer than the server allows. Nothing was changed.', heaviestAccounts };
      const answers = [
        await send('post', `${ROOT}/preview`, file(id, '3.0.0')),
        await admin.get(`${ROOT}/${id}/restore`),
        await admin.get(`${ROOT}/${id}/removal`),
        await send('put', `${ROOT}/${id}`, file(id, '3.0.0')),
        await admin.post(`${ROOT}/${id}/restore`),
        await admin.delete(`${ROOT}/${id}`).send({ confirmId: id }),
      ].map((res) => ({ status: res.status, body: res.body as unknown }));
      expect(answers).toEqual([
        { status: 409, body: preview },
        { status: 409, body: preview },
        { status: 409, body: { error: 'Conflict', message: 'Counting what is on this game system took longer than the server allows.', heaviestAccounts } },
        { status: 409, body: expect.objectContaining({ error: 'Conflict', message: 'Bringing the characters, character templates and creatures on this game system to this version took longer than the server allows. Nothing was changed.', heaviestAccounts }) },
        { status: 409, body: expect.objectContaining({ error: 'Conflict', message: 'Bringing the characters, character templates and creatures on this game system to this version took longer than the server allows. Nothing was changed.', heaviestAccounts }) },
        { status: 409, body: expect.objectContaining({ error: 'Conflict', message: 'Converting what is on this game system took longer than the server allows. Nothing was changed.', heaviestAccounts }) },
      ]);
    } finally {
      deadline.mockRestore();
    }
    expect(await prisma.character.findMany({ where: { gameSystem: id }, orderBy: { id: 'asc' } })).toEqual(before);
    expect(await prisma.installedGameSystem.findUniqueOrThrow({ where: { id } })).toEqual(row);
  });
});

describe('a walk in its time', () => {
  it('gives the thread back after every sheet of every preview, update and removal', async () => {
    const id = await packageWithSheets();
    let rows = 0;
    const real = walkPace.paceUntil;
    const pace = jest.spyOn(walkPace, 'paceUntil').mockImplementation((deadline) => {
      const inner = real(deadline);
      return { row: async () => { rows++; await inner.row(); } };
    });
    try {
      const counted: Record<string, number> = {};
      const step = async (name: string, run: () => Promise<request.Response>, status: number): Promise<void> => {
        rows = 0;
        expect((await run()).status).toBe(status);
        counted[name] = rows;
      };
      await step('preview', () => send('post', `${ROOT}/preview`, file(id, '2.0.0')), 200);
      await step('update', () => send('put', `${ROOT}/${id}`, file(id, '2.0.0')), 200);
      await step('restore preview', () => admin.get(`${ROOT}/${id}/restore`), 200);
      await step('removal preview', () => admin.get(`${ROOT}/${id}/removal`), 200);
      await step('removal', () => admin.delete(`${ROOT}/${id}`).send({ confirmId: id }), 200);
      for (const name of Object.keys(counted)) expect([name, counted[name]]).toEqual([name, SHEETS]);
    } finally {
      pace.mockRestore();
    }
  });
});
