/**
 * The files of deleted accounts that nobody was told of: a server stopped
 * between an account's deletion and the removal of its files leaves them with
 * no owner, and only an administrator is shown one.
 *
 * Everything runs in a transaction that is taken back, on the database as it
 * stood when it began, so the files of other suites neither count nor change.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import path from 'path';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../config/database';
import { FILES_IN_A_LINE, nameFilesWithNoOwner } from '../filesWithNoOwner';

class TakenBack extends Error {}

afterAll(async () => {
  await prisma.$disconnect();
});

/** Run a test in a transaction where every file with no owner so far has been named. */
async function onItsOwn(test: (tx: Prisma.TransactionClient) => Promise<void>): Promise<void> {
  await expect(
    prisma.$transaction(async (tx) => {
      const others = await tx.asset.findMany({ where: { uploadedById: null, scope: 'USER' }, select: { id: true } });
      await tx.systemLog.create({ data: { level: 'INFO', message: 'Others', context: { assetIds: others.map(({ id }) => id) } } });
      await test(tx);
      throw new TakenBack();
    }, { isolationLevel: 'RepeatableRead' }),
  ).rejects.toThrow(TakenBack);
}

async function file(tx: Prisma.TransactionClient, name: string, other: Partial<Prisma.AssetUncheckedCreateInput> = {}): Promise<string> {
  return (await tx.asset.create({
    data: { type: 'MAP', scope: 'USER', uploadedById: null, filename: name, originalName: name, mimeType: 'image/png', fileSize: 9, filePath: `/nowhere/${name}`, name, ...other },
  })).id;
}

const lines = (tx: Prisma.TransactionClient) =>
  tx.systemLog.findMany({ where: { message: { startsWith: 'Personal files left' } }, orderBy: { createdAt: 'asc' }, select: { level: true, message: true, userId: true, context: true } });
const START = 'Personal files left with no owner by deleted accounts, not named here before';
const WHERE = 'Only an admin can see such a file, on the Assets tab under No Uploader (account deleted)';

describe('nameFilesWithNoOwner', () => {
  it('names in one line the personal files with no owner that no line has named, once', () => onItsOwn(async (tx) => {
    const kept = await file(tx, 'Kept');
    await tx.systemLog.create({ data: { level: 'WARNING', message: 'Kept "Kept"', context: { assetId: kept } } });
    await file(tx, 'Everyone', { scope: 'GLOBAL' });
    const older = await file(tx, 'Cellar', { createdAt: new Date('2026-01-01') });
    const newer = await file(tx, 'Portrait', { type: 'AVATAR' });

    await nameFilesWithNoOwner(tx);
    await nameFilesWithNoOwner(tx);

    expect(await lines(tx)).toEqual([{
      level: 'WARNING',
      message: `${START} (2): "Portrait", "Cellar". ${WHERE}`,
      userId: null,
      context: { assetIds: [newer, older] },
    }]);
  }));

  it('writes nothing where there is none', () => onItsOwn(async (tx) => {
    await nameFilesWithNoOwner(tx);
    expect(await lines(tx)).toEqual([]);
  }));

  it('counts those a line has no room for, and names them the next time', () => onItsOwn(async (tx) => {
    const many = FILES_IN_A_LINE + 1;
    await tx.asset.createMany({
      data: Array.from({ length: many }, (_, n) => ({
        type: 'MAP' as const, scope: 'USER' as const, filename: `${n}`, originalName: `${n}`, mimeType: 'image/png', fileSize: 9, filePath: `/nowhere/${n}`, name: `File ${n}`,
      })),
    });
    await nameFilesWithNoOwner(tx);
    await nameFilesWithNoOwner(tx);
    await nameFilesWithNoOwner(tx);

    const written = await lines(tx);
    expect(written.map(({ message }) => message.replace(/"File \d+"/g, 'F'))).toEqual([
      `${START} (${many}): F, F, F, F, F, F, F, F, F, F and ${many - 10} more. ${WHERE}`,
      `${START} (1): F. ${WHERE}`,
    ]);
  }));

  it('is done as the server starts', () => {
    const server = fs.readFileSync(path.join(__dirname, '../../server.ts'), 'utf8');
    expect(server.slice(server.indexOf('httpServer.listen('))).toContain('void nameFilesWithNoOwner();');
  });
});
