/**
 * An asset's files are deleted once its row is. A restore that begins in
 * between may bring the row back, and put the files there, so they stay.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import type { AssetType } from '@prisma/client';
import request from 'supertest';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { restored } from '../../__tests__/helpers/restored';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma as appPrisma } from '../../config/database';
import { eventCameWith } from '../../utils/keptMeanwhile';
import { removePersonalFiles } from '../accountDeletion';
import { removeAvatars } from '../avatars';

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-deleted-rows-'));
const agent = request.agent(createTestApp());
let userId = '';

beforeAll(async () => {
  const user = await createTestUser({ displayName: 'Ada' });
  userId = user.id;
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
});

afterEach(() => { jest.restoreAllMocks(); });

afterAll(async () => {
  await prisma.asset.deleteMany({ where: { filePath: { startsWith: folder } } });
  await cleanupUsers([userId]);
  await prisma.$disconnect();
  fs.rmSync(folder, { recursive: true, force: true });
});

async function personalFile(type: AssetType, uploadedById: string | null) {
  const files = ['', 'thumb_'].map((before) => path.join(folder, `${before}${randomUUID()}.png`));
  for (const file of files) fs.writeFileSync(file, 'a picture');
  const [filePath, thumbnailPath] = files;
  const { id } = await prisma.asset.create({
    data: { type, scope: 'USER', uploadedById, filename: 'a.png', originalName: 'a.png', mimeType: 'image/png', fileSize: 9, filePath, thumbnailPath, name: 'Cellar' },
  });
  return { id, files };
}

const DELETIONS: [what: string, type: AssetType, isOwned: boolean, remove: (id: string) => Promise<unknown>][] = [
  ['a file deleted in the library', 'MAP', true, async (id) => { expect((await agent.delete(`/api/assets/${id}`)).status).toBe(200); }],
  ['an avatar that another replaces', 'AVATAR', true, () => eventCameWith([{}], () => removeAvatars(userId))],
  ['a file of a deleted account', 'MAP', false, (id) => eventCameWith([{}], () => removePersonalFiles([{ id, type: 'MAP' }]))],
];

describe.each(DELETIONS)('%s', (_what, type, isOwned, remove) => {
  it('goes from the disk with its thumbnail', async () => {
    const { id, files } = await personalFile(type, isOwned ? userId : null);
    await remove(id);
    expect(await prisma.asset.count({ where: { id } })).toBe(0);
    expect(files.filter((file) => fs.existsSync(file))).toEqual([]);
  });

  it('stays on the disk where a restore begins once its row is deleted', async () => {
    const { id, files } = await personalFile(type, isOwned ? userId : null);
    const real = appPrisma.$transaction.bind(appPrisma) as (...args: unknown[]) => Promise<unknown>;
    jest.spyOn(appPrisma, '$transaction').mockImplementationOnce((async (...args: unknown[]) => {
      const made = await real(...args);
      await restored();
      return made;
    }) as never);
    await remove(id);
    expect(await prisma.asset.count({ where: { id } })).toBe(0);
    expect(files.filter((file) => fs.existsSync(file))).toEqual(files);
  });
});
