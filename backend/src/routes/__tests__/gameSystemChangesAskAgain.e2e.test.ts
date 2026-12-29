/**
 * What an administrator changes of the installed game systems is made only if
 * they still are one by then, and in the database it was asked of.
 *
 * An update, a restore, a switch and a removal can wait for the system's row
 * and then go through everything on it. Each of these is asked for by an
 * administrator, waits for the row while they lose the role, and must answer
 * as the route answers anyone else, with nothing changed. One that waits while
 * a backup is restored must change nothing of what was restored.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import type { Prisma } from '@prisma/client';
import logger from '../../utils/logger';
import { prisma as appPrisma } from '../../config/database';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { installPackage, packageOf, uninstallPackage, type PackageFile } from '../../__tests__/helpers/installedPackage';
import { takeRows } from '../../__tests__/helpers/lockWaits';
import { restored } from '../../__tests__/helpers/restored';
import { NOT_SIGNED_IN, signedIn } from '../../__tests__/helpers/signedIn';
import * as gameSystems from '../../services/installedGameSystems';
import * as permissions from '../../services/permissions';
import * as platformAdmins from '../../services/platformAdmins';
import { RESTORING_MESSAGE } from '../../services/restoreState';
import * as retiredSheetValues from '../../services/retiredSheetValues';
import { waitAtMost } from '../../services/changeThatWaits';
import { SIGN_IN_ASKED } from '../../services/signedIn';
import { toJson } from '../../utils/prisma-json';

const app = createTestApp();
const SYSTEM = `asked-again-${randomUUID().slice(0, 8)}`;
const ROOT = '/api/admin/game-systems';
const REFUSED = { status: 403, body: { error: 'Forbidden', message: platformAdmins.NOT_AN_ADMIN_MESSAGE } };
const RESTORED = { status: 503, body: { error: 'Service Unavailable', message: RESTORING_MESSAGE } };

let admin: request.Agent;
let adminEmail = '';
const ids = { admin: '', owner: '', character: '' };

/** The example package with no motto on its sheet, so that bringing a character to it writes the character. */
const withoutMotto = (version: string) => (pkg: PackageFile): void => {
  pkg.version = version;
  const { sections } = pkg.sheet as { sections: { fields: { id: string }[] }[] };
  sections[0].fields = sections[0].fields.filter(({ id }) => id !== 'motto');
};
const file = Buffer.from(JSON.stringify(packageOf(SYSTEM, withoutMotto('1.2.0')).definition));
const role = (platformRole: 'ADMIN' | 'USER') => prisma.user.update({ where: { id: ids.admin }, data: { platformRole } });
const stored = async () => ({
  system: await prisma.installedGameSystem.findUnique({ where: { id: SYSTEM } }),
  character: await prisma.character.findUnique({ where: { id: ids.character } }),
});

beforeAll(async () => {
  const asker = await createTestUser({ displayName: 'Keeper', role: 'ADMIN' });
  const owner = await createTestUser({ displayName: 'Ferrier' });
  [ids.admin, ids.owner] = [asker.id, owner.id];
  adminEmail = asker.email;
  admin = request.agent(app);
  expect((await admin.post('/api/auth/login').send({ email: asker.email, password: TEST_PASSWORD })).status).toBe(200);
});

beforeEach(async () => {
  await role('ADMIN');
  await installPackage(SYSTEM, { change: (pkg) => { pkg.version = '1.1.0'; } });
  await prisma.installedGameSystem.update({
    where: { id: SYSTEM },
    data: { previousDefinition: toJson(packageOf(SYSTEM, withoutMotto('1.0.0')).definition) },
  });
  ids.character = (await prisma.character.create({
    data: { userId: ids.owner, name: 'Tally', gameSystem: SYSTEM, data: { name: 'Tally', motto: 'Steady' } },
  })).id;
});

afterEach(async () => {
  jest.restoreAllMocks();
  await uninstallPackage(SYSTEM);
});

afterAll(async () => {
  await prisma.systemLog.deleteMany({ where: { userId: ids.admin } });
  await cleanupUsers([ids.admin, ids.owner]);
  await prisma.$disconnect();
});

const CHANGES = [
  ['an update', 'updateGameSystem', (agent = admin) => agent.put(`${ROOT}/${SYSTEM}`).attach('file', file, 'package.json')],
  ['a restore', 'restoreGameSystem', (agent = admin) => agent.post(`${ROOT}/${SYSTEM}/restore`)],
  ['a switch', 'setGameSystemEnabled', (agent = admin) => agent.patch(`${ROOT}/${SYSTEM}`).send({ enabled: false })],
  ['a removal', 'removeGameSystem', (agent = admin) => agent.delete(`${ROOT}/${SYSTEM}`).send({ confirmId: SYSTEM })],
] as const;

const theSystem = (tx: Prisma.TransactionClient) => tx.$queryRaw`SELECT id FROM "InstalledGameSystem" WHERE id = ${SYSTEM} FOR UPDATE`;

/** What `ask` is answered where someone has the system's row until it waits for that and `meanwhile` is done. */
async function answeredAfter(change: (typeof CHANGES)[number][1], ask: (typeof CHANGES)[number][2], meanwhile: () => Promise<unknown>): Promise<{ status: number; body: unknown }> {
  const reached = jest.spyOn(gameSystems, change);
  const hold = takeRows(prisma, theSystem);
  await hold.taken();
  try {
    const asked = ask().then(({ status, body }) => ({ status, body: body as unknown }));
    for (let tries = 0; reached.mock.calls.length === 0 && tries < 200; tries += 1) await new Promise((resolve) => { setTimeout(resolve, 10); });
    expect(reached).toHaveBeenCalled();
    await meanwhile();
    await hold.letGo();
    return await asked;
  } finally {
    await hold.letGo();
  }
}

/** How many lines of the activity log say that the system was changed. */
const logged = () => prisma.systemLog.count({ where: { userId: ids.admin, message: { contains: SYSTEM } } });

it.each(CHANGES)('refuses %s of one who is no administrator once it has the system, and changes nothing', async (_what, change, ask) => {
  const was = await stored();
  expect(await answeredAfter(change, ask, () => role('USER'))).toEqual(REFUSED);
  expect(await stored()).toEqual(was);
  expect(await logged()).toBe(0);
});

it.each(CHANGES)('changes nothing by %s in a database restored while it waited for the system, whoever is its administrator', async (_what, change, ask) => {
  const was = await stored();
  expect(await answeredAfter(change, ask, async () => { await restored(); await role('USER'); })).toEqual(RESTORED);
  expect(await stored()).toEqual(was);
  expect(await logged()).toBe(0);
});

it.each(CHANGES)('answers %s that the system is in use where someone has the administrator\'s account for longer than it waits', async (_what, _change, ask) => {
  const was = await stored();
  const { holdToAdmin } = platformAdmins;
  const waits: unknown[] = [];
  jest.spyOn(platformAdmins, 'holdToAdmin').mockImplementationOnce(async (tx, adminId) => {
    waits.push(...await tx.$queryRaw<{ lock_timeout: string }[]>`SHOW lock_timeout`);
    await waitAtMost(tx, 20);
    await holdToAdmin(tx, adminId);
  });
  const hold = takeRows(prisma, (tx) => tx.$queryRaw`SELECT id FROM "User" WHERE id = ${ids.admin} FOR UPDATE`);
  await hold.taken();
  try {
    expect((await ask()).status).toBe(409);
  } finally {
    await hold.letGo();
  }
  expect(waits).toEqual([{ lock_timeout: '5s' }]);
  expect(await stored()).toEqual(was);
});

/** What answers `outcome` once `meanwhile` is done. */
const after = <T>(meanwhile: () => Promise<unknown>, outcome: T) => async (): Promise<T> => {
  await meanwhile();
  return outcome;
};

/** Each request that can run out of time, what does the work of it, and what that answers then. */
const RUNS_OUT = [
  ['an update', CHANGES[0][2], (meanwhile: () => Promise<unknown>) => jest.spyOn(gameSystems, 'updateGameSystem').mockImplementationOnce(after(meanwhile, { kind: 'timedOut' }))],
  ['a restore', CHANGES[1][2], (meanwhile: () => Promise<unknown>) => jest.spyOn(gameSystems, 'restoreGameSystem').mockImplementationOnce(after(meanwhile, { kind: 'timedOut' }))],
  ['a removal', CHANGES[3][2], (meanwhile: () => Promise<unknown>) => jest.spyOn(gameSystems, 'removeGameSystem').mockImplementationOnce(after(meanwhile, { kind: 'timedOut' }))],
  ['a preview of a restore', (agent = admin) => agent.get(`${ROOT}/${SYSTEM}/restore`), (meanwhile: () => Promise<unknown>) => jest.spyOn(gameSystems, 'compareWithInstalled').mockImplementationOnce(after(meanwhile, 'timedOut'))],
  ['a preview of a removal', (agent = admin) => agent.get(`${ROOT}/${SYSTEM}/removal`), (meanwhile: () => Promise<unknown>) => jest.spyOn(gameSystems, 'previewRemoval').mockImplementationOnce(after(meanwhile, 'timedOut'))],
] as const;

it.each(RUNS_OUT)('names no account to one who is no administrator once %s has run out of time', async (_what, ask, runOut) => {
  const ranOut = runOut(() => role('USER'));
  const { status, body } = await ask();
  expect(ranOut).toHaveBeenCalled();
  expect({ status, body: body as unknown }).toEqual(REFUSED);
});

it.each(RUNS_OUT)('names no account to one who has signed out once %s has run out of time', async (_what, ask, runOut) => {
  jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0);
  const { agent, signOut } = await signedIn(app, adminEmail);
  const ranOut = runOut(signOut);
  const { status, body } = await ask(agent);
  expect(ranOut).toHaveBeenCalled();
  expect({ status, body: body as unknown }).toEqual(NOT_SIGNED_IN);
});

describe('a removal that ran out of time, asked for by one who still is an administrator', () => {
  const remove = CHANGES[3][2];
  const TOO_LONG = { error: 'Conflict', message: 'Converting what is on this game system took longer than the server allows. Nothing was changed.' };
  beforeEach(() => { jest.spyOn(gameSystems, 'removeGameSystem').mockResolvedValueOnce({ kind: 'timedOut' }); });

  it('names who holds the most on the system', async () => {
    const { status, body } = await remove();
    expect({ status, body: body as unknown }).toEqual({
      status: 409, body: { ...TOO_LONG, heaviestAccounts: [expect.objectContaining({ displayName: 'Ferrier', sheets: 1 })] },
    });
  });

  it.each([
    ['cannot be read', () => jest.spyOn(permissions, 'isAdminNow')],
    ['cannot be asked for lack of a connection', () => jest.spyOn(appPrisma, '$transaction')],
  ])('says that it ran out of time and names nobody where whether they are one %s, and logs it', async (_why, reading) => {
    const err = new Error('the connection has gone');
    const read = reading().mockRejectedValueOnce(err);
    const logged = jest.spyOn(logger, 'error').mockImplementation(() => logger);
    const { status, body } = await remove();
    expect(read).toHaveBeenCalledTimes(1);
    expect({ status, body: body as unknown }).toEqual({ status: 409, body: TOO_LONG });
    expect(logged.mock.calls).toEqual([[expect.stringContaining('still is an administrator'), { userId: ids.admin, err }]]);
  });

  it('refuses one found to be none, also where the reading fails after that', async () => {
    jest.spyOn(permissions, 'isAdminNow').mockResolvedValueOnce(false);
    const transaction = appPrisma.$transaction.bind(appPrisma);
    jest.spyOn(appPrisma, '$transaction').mockImplementationOnce(async (read, options) => {
      await transaction(read, options);
      throw new Error('the connection has gone');
    });
    const { status, body } = await remove();
    expect({ status, body: body as unknown }).toEqual(REFUSED);
  });

  it('names nobody where reading it took all the time there was for both', async () => {
    const now = Date.now;
    const read = jest.spyOn(permissions, 'isAdminNow').mockImplementationOnce(() => {
      jest.spyOn(Date, 'now').mockImplementation(() => now() + gameSystems.HEAVIEST_ACCOUNTS_QUERY_MS);
      return Promise.resolve(true);
    });
    const { status, body } = await remove();
    expect(read).toHaveBeenCalledTimes(1);
    expect({ status, body: body as unknown }).toEqual({ status: 409, body: TOO_LONG });
  });
});

it.each([CHANGES[0], CHANGES[1]].flatMap(([what, , ask]) => [
  [what, 'one who is no administrator', ask, () => role('USER'), REFUSED],
  [what, 'one whose database was replaced', ask, () => restored(), RESTORED],
] as const))('counts nothing where %s is held back by full sheets, for %s by then', async (_what, _whom, ask, meanwhile, answer) => {
  const was = await stored();
  const walked = jest.spyOn(retiredSheetValues, 'retireStoredSheets').mockImplementationOnce(async () => {
    await meanwhile();
    return { ...retiredSheetValues.NO_VALUES_MOVED(), overLimit: 1 };
  });
  const { status, body } = await ask();
  expect(walked).toHaveBeenCalled();
  expect({ status, body: body as unknown }).toEqual(answer);
  expect(await stored()).toEqual(was);
});
