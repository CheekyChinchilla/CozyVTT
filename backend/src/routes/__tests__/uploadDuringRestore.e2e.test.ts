/**
 * A file still being sent as a restore replaces the database is not stored in
 * the restored one: its request passed the gate before the load and is asked
 * again once the file is here.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs/promises';
import http from 'http';
import net from 'net';
import request from 'supertest';
import { createApp } from '../../app';
import { sessionOptions } from '../../config/sessionOptions';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { mountedRoutes } from '../../__tests__/helpers/routeInventory';
import * as restoreGate from '../../middleware/restoreGate';
import { databaseWasReplaced, endRestore, RESTORING_MESSAGE, startReplacingDatabase, startRestore } from '../../services/restoreState';
import { refuseNulCharacters } from '../../middleware/nulCharacter';
import { getUploadsDirectory } from '../../utils/fileUtils';

const app = createTestApp();
let userId: string;
let cookie: string;

beforeAll(async () => {
  const user = await createTestUser();
  userId = user.id;
  const res = await request(app).post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD });
  [cookie] = res.headers['set-cookie'][0].split(';');
});

afterAll(async () => { await cleanupUsers([userId]); });

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const FORM = [
  Buffer.from(['--edge', 'Content-Disposition: form-data; name="type"', '', 'TOKEN', '--edge', 'Content-Disposition: form-data; name="scope"', '', 'USER',
    '--edge', 'Content-Disposition: form-data; name="file"; filename="owl.png"', 'Content-Type: image/png', '', ''].join('\r\n')),
  PNG.subarray(0, 20),
  PNG.subarray(20),
  Buffer.from('\r\n--edge--\r\n'),
] as const;

const filesThere = async () => (await fs.readdir(getUploadsDirectory(), { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => entry.name).sort();

/** Upload a picture over a connection of its own, with `meanwhile` done once part of it is on the server's disk: the whole answer as it came. */
async function uploadWhile(meanwhile: () => void, once: () => void): Promise<string> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  try {
    const before = await filesThere();
    const caller = net.connect((server.address() as net.AddressInfo).port, '127.0.0.1');
    let answer = '';
    const answered = new Promise<void>((resolve) => { caller.on('data', (part) => { answer += part.toString(); }); caller.once('close', () => { resolve(); }); });
    const [fields, start, rest, end] = FORM;
    caller.write([
      'POST /api/assets/upload HTTP/1.1', 'Host: 127.0.0.1', `Cookie: ${cookie}`, 'Connection: close', 'Content-Type: multipart/form-data; boundary=edge',
      `Content-Length: ${FORM.reduce((all, part) => all + part.length, 0)}`, '', '',
    ].join('\r\n'));
    caller.write(Buffer.concat([fields, start]));
    for (let tries = 0; tries < 100 && (await filesThere()).length === before.length; tries++) await new Promise((resolve) => setTimeout(resolve, 10));
    expect((await filesThere()).length).toBe(before.length + 1);
    meanwhile();
    caller.write(Buffer.concat([rest, end]));
    await answered;
    once();
    return answer;
  } finally {
    server.close();
  }
}

it('stores a picture sent slowly with no restore', async () => {
  const answer = await uploadWhile(() => {}, () => {});
  expect(answer).toMatch(/^HTTP\/1\.1 201 /);
  expect(await prisma.asset.count({ where: { uploadedById: userId } })).toBe(1);
  await prisma.asset.deleteMany({ where: { uploadedById: userId } });
});

const begin = () => { expect(startRestore()).toBe(true); startReplacingDatabase(); };

it.each<[string, () => void, () => void]>([
  ['during the load', begin, endRestore],
  ['once the restore has ended', () => { begin(); databaseWasReplaced(); endRestore(); }, () => {}],
])('refuses one whose last part comes %s, and keeps nothing of it', async (_when, meanwhile, once) => {
  const files = await filesThere();
  const answer = await uploadWhile(meanwhile, once).finally(endRestore);
  expect(answer).toMatch(/^HTTP\/1\.1 503 /);
  expect(answer).toMatch(/\r\nRetry-After: 60\r\n/);
  expect(JSON.parse(answer.slice(answer.indexOf('\r\n\r\n') + 4))).toEqual({ error: 'Service Unavailable', message: RESTORING_MESSAGE });
  expect(await prisma.asset.count({ where: { uploadedById: userId } })).toBe(0);
  expect(await filesThere()).toEqual(files);
});

it('asks so of every route that changes something with a file sent to it', () => {
  // Each reads the form's fields itself, after everything the app reads for the others.
  const routes = mountedRoutes(createApp({ session: { ...sessionOptions, secret: 'test-secret-do-not-use-in-production' } }));
  const takingAFile = routes.filter(({ handlers }) => handlers.includes(refuseNulCharacters));
  expect(takingAFile.length).toBeGreaterThan(4);
  const unasked = takingAFile.filter(({ handlers }) => {
    const asked = handlers.indexOf(restoreGate.refuseWhereDatabaseWasReplaced);
    return asked < 1 || asked > handlers.indexOf(refuseNulCharacters);
  });
  expect(unasked.map(({ method, path }) => `${method} ${path}`)).toEqual([]);
});
