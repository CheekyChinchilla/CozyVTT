/**
 * An update of a package with 5,000 characters on it, each holding values
 * the new version moves to its record, and a restore back: both finish
 * well inside the time their transaction is given, every sheet is brought
 * to the new version, and the preview counts them all.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomBytes, randomUUID } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { bytesOf, exampleCopy } from '../../validators/systemPackage/__fixtures__/refused/cases';
import type { JsonValue } from '../../validators/systemPackage/canonical';
import { ADMIN_MFA_POLICY_MESSAGE, resetAdminMfaPolicyCache } from '../../services/adminMfaPolicy';
import { REPLACING_TRANSACTION } from '../../services/installedGameSystems';
import { timeBudgetWithin } from '../../__tests__/helpers/timeBudget';

/** The characters on the package. */
const CHARACTERS = 5000;

jest.setTimeout(600_000);

type Json = { [key: string]: JsonValue };
type Agent = ReturnType<typeof request.agent>;

const app = createTestApp();
const DAY = 24 * 60 * 60 * 1000;
const ROOT = '/api/admin/game-systems';
const id = `pkg-${randomBytes(8).toString('hex')}`;
const users: string[] = [];
let admin: Agent;

const sections = (pkg: Json): Json[] => (pkg.sheet as Json).sections as Json[];

/** Version 2.0.0 of the example: the motto taken away and Grit no higher than 30. */
function nextVersion(): Buffer {
  const pkg = exampleCopy();
  pkg.id = id;
  pkg.version = '2.0.0';
  const identity = sections(pkg)[0].fields as Json[];
  identity.splice(identity.findIndex((field) => field.id === 'motto'), 1);
  const grit = (sections(pkg)[1].fields as Json[]).find((field) => field.id === 'grit') as Json;
  grit.max = 30;
  delete grit.default;
  for (const preset of pkg.presets as Json[]) delete (preset.data as Json).grit;
  return bytesOf(pkg);
}

const send = (method: 'post' | 'put', url: string, bytes: Buffer): request.Test =>
  admin[method](url).attach('file', bytes, { filename: 'package.json', contentType: 'application/json' });

/** The sheet each character holds: every part of the example filled in, a few hundred bytes. */
const sheetOf = (n: number) => ({
  name: `Hand ${n}`, calling: 'pilot', motto: `Motto ${n}`, veteran: n % 2 === 0, grit: 40 + (n % 50), knack: 65, nerve: 55,
  strain: { current: 3 }, luck: 12, debts: 'Owes the harbourmaster a barrel.', stamina: { current: 6 },
  trades: { caulk: { value: 40, practised: true }, swim: { value: 25 } },
  tools: [{ id: 'row-1', tool: 'Adze', condition: 'sound', edge: 3 }],
  cargo: [{ id: 'entry-1', text: 'Rope', checked: true }],
  story: 'Came ashore in the spring.',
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
  const user = await createTestUser({ role: 'ADMIN', displayName: 'Many sheets admin' });
  users.push(user.id);
  admin = request.agent(app);
  expect((await admin.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  const pkg = exampleCopy();
  pkg.id = id;
  expect((await send('post', ROOT, bytesOf(pkg))).status).toBe(201);
  for (let from = 0; from < CHARACTERS; from += 1000) {
    await prisma.character.createMany({
      data: Array.from({ length: Math.min(1000, CHARACTERS - from) }, (_, at) => ({
        id: randomUUID(), userId: user.id, name: `Hand ${from + at}`, gameSystem: id, data: sheetOf(from + at),
      })),
    });
  }
});

afterAll(async () => {
  try {
    await prisma.character.deleteMany({ where: { gameSystem: id } });
    await prisma.installedGameSystem.deleteMany({ where: { id } });
    await prisma.systemLog.deleteMany({ where: { userId: { in: users } } });
    await cleanupUsers(users);
  } finally {
    await prisma.$disconnect();
  }
});

it(`brings ${CHARACTERS.toLocaleString('en-US')} characters to a new version and back, well inside the time a change is given`, async () => {
  const file = nextVersion();
  const preview = await timed(() => send('post', `${ROOT}/preview`, file));
  expect(preview.value.status).toBe(200);
  expect(preview.value.body.summary.installed.retiredValues).toEqual({ characters: { moved: CHARACTERS, back: 0 }, characterTemplates: { moved: 0, back: 0 }, overLimit: 0, overLimitSheets: [] });

  const update = await timed(() => send('put', `${ROOT}/${id}`, file));
  expect(update.value.status).toBe(200);
  expect(update.value.body.retiredValues.characters).toEqual({ moved: CHARACTERS, back: 0 });
  const holdingMotto = await prisma.$queryRaw<{ count: bigint }[]>`SELECT COUNT(*)::bigint AS count FROM "Character" WHERE "gameSystem" = ${id} AND "data" ? 'motto'`;
  expect(Number(holdingMotto[0].count)).toBe(0);
  expect(await prisma.character.count({ where: { gameSystem: id, data: { path: ['retired', 'motto', 'version'], equals: '1.0.0' } } })).toBe(CHARACTERS);

  const restore = await timed(() => admin.post(`${ROOT}/${id}/restore`));
  expect(restore.value.status).toBe(200);
  expect(restore.value.body.retiredValues.characters).toEqual({ moved: 0, back: CHARACTERS });

  process.stdout.write(`${CHARACTERS} characters: preview ${preview.ms} ms, update ${update.ms} ms, restore ${restore.ms} ms\n`);
  // Room to spare for a slower server: a third of the time given on a developer's machine, and all of it in a slow run.
  for (const ms of [update.ms, restore.ms]) expect(ms).toBeLessThan(timeBudgetWithin(REPLACING_TRANSACTION.timeout / 3, REPLACING_TRANSACTION.timeout));
});
