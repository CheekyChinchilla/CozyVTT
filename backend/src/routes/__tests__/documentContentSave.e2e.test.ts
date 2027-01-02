/**
 * Saving the text of a document.
 *
 * The save wrote the new text straight over the file. Opening the file for
 * writing empties it first, so a save that stopped partway left the document
 * empty or cut off, with the earlier text gone. A delete that landed during a
 * save left the file the save had written with no row naming it, and the
 * save answered 500; a delete now waits for the save. Two saves at once each wrote the whole file, but their
 * size updates could land the other way round, recording the size of the
 * text that lost; each document's saves now take turns.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';

const UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-document-save-'));
process.env.UPLOAD_DIR = UPLOAD_DIR;

import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { prisma as appPrisma } from '../../config/database';

const app = createTestApp();
const userIds: string[] = [];

async function signedIn() {
  const user = await createTestUser({ displayName: 'Document Saver' });
  userIds.push(user.id);
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  return agent;
}

async function documentWith(agent: ReturnType<typeof request.agent>, content: string) {
  const res = await agent.post('/api/assets/documents').send({ name: 'Session notes', format: 'md', content, scope: 'USER' });
  expect(res.status).toBe(201);
  const id: string = res.body.asset.id;
  const { filePath } = await prisma.asset.findUniqueOrThrow({ where: { id }, select: { filePath: true } });
  return { id, filePath };
}

afterEach(() => {
  jest.restoreAllMocks();
});

afterAll(async () => {
  await prisma.asset.deleteMany({ where: { uploadedById: { in: userIds } } });
  await cleanupUsers(userIds);
  await prisma.$disconnect();
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
});

it('keeps the previous text when a save stops partway through writing', async () => {
  const agent = await signedIn();
  const before = '# Session one\n\nThe party met in a tavern.\n';
  const { id, filePath } = await documentWith(agent, before);
  const filesBefore = fs.readdirSync(path.dirname(filePath)).sort();

  // What a crash inside writeFile looks like on disk: the file it was writing
  // is opened, emptied, given part of the new text, and then nothing more.
  const realWriteFile = fs.promises.writeFile.bind(fs.promises);
  jest.spyOn(fs.promises, 'writeFile').mockImplementationOnce(async (target, data) => {
    const text = typeof data === 'string' ? data : Buffer.from(data as Uint8Array).toString('utf8');
    await realWriteFile(target as string, text.slice(0, 5));
    throw new Error('simulated crash mid-write');
  });

  const res = await agent.put(`/api/assets/documents/${id}/content`).send({ content: '# Session two\n\nA dragon arrived.\n' });
  expect(res.status).toBe(500);

  expect(fs.readFileSync(filePath, 'utf8')).toBe(before);
  // Nothing half-written is left beside it either.
  expect(fs.readdirSync(path.dirname(filePath)).sort()).toEqual(filesBefore);
});

it('replaces the text whole on a save that completes', async () => {
  const agent = await signedIn();
  const { id, filePath } = await documentWith(agent, 'first');

  const after = 'x'.repeat(600 * 1024);
  const res = await agent.put(`/api/assets/documents/${id}/content`).send({ content: after });
  expect(res.status).toBe(200);
  expect(res.body.asset.fileSize).toBe(after.length);
  expect(fs.readFileSync(filePath, 'utf8')).toBe(after);
});

it('leaves no file behind when the document is deleted while the save is writing', async () => {
  const agent = await signedIn();
  const { id, filePath } = await documentWith(agent, 'about to go');
  const others = fs.readdirSync(path.dirname(filePath)).filter((name) => name !== path.basename(filePath)).sort();

  // The delete is made as the save writes, before the save has the row: the
  // save then finds no document, and takes away what it wrote.
  const realWriteFile = fs.promises.writeFile.bind(fs.promises);
  let deleted: request.Response | undefined;
  jest.spyOn(fs.promises, 'writeFile').mockImplementationOnce(async (target, data, options) => {
    deleted = await agent.delete(`/api/assets/${id}`);
    return realWriteFile(target, data, options);
  });

  const res = await agent.put(`/api/assets/documents/${id}/content`).send({ content: 'written before the delete' });
  expect(deleted?.status).toBe(200);
  expect(res.status).toBe(404);
  expect(await prisma.asset.findUnique({ where: { id } })).toBeNull();
  expect(fs.readdirSync(path.dirname(filePath)).sort()).toEqual(others);
});

it('records the size of the text that is kept when two saves overlap', async () => {
  const agent = await signedIn();
  const { id, filePath } = await documentWith(agent, 'start');

  // The first save's change waits until the second save has had every
  // chance to run, as a slow database would make it.
  let releaseFirst!: () => void;
  const firstHeld = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const real = appPrisma.$transaction.bind(appPrisma) as (...args: unknown[]) => Promise<unknown>;
  let changes = 0;
  jest.spyOn(appPrisma, '$transaction').mockImplementation((async (...args: unknown[]) => {
    changes += 1;
    if (changes === 1) await firstHeld;
    return real(...args);
  }) as never);

  const first = agent.put(`/api/assets/documents/${id}/content`).send({ content: 'a much longer first text' }).then((r) => r);
  await new Promise((resolve) => setTimeout(resolve, 150));
  const second = agent.put(`/api/assets/documents/${id}/content`).send({ content: 'short' }).then((r) => r);
  await new Promise((resolve) => setTimeout(resolve, 300));
  releaseFirst();
  expect((await first).status).toBe(200);
  expect((await second).status).toBe(200);

  const onDisk = fs.readFileSync(filePath);
  const row = await prisma.asset.findUniqueOrThrow({ where: { id }, select: { fileSize: true } });
  expect(onDisk.toString('utf8')).toBe('short');
  expect(row.fileSize).toBe(onDisk.length);
});

