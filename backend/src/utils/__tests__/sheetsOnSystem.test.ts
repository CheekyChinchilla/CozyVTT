/**
 * The sheets of a game system, gone over in one transaction while people go on
 * using them: no more are read together than their sizes allow, whatever has
 * become of them since the first was read.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomBytes } from 'crypto';
import type { Prisma } from '@prisma/client';
import { createTestUser, cleanupUsers, prisma } from '../../__tests__/helpers/db';
import { sheetsOnSystem } from '../rowsAtOnce';

const system = `walk-${randomBytes(6).toString('hex')}`;
/** More than are sized at once. */
const SHEETS = 150;
const idOf = (n: number): string => `${system}-${String(n).padStart(3, '0')}`;
const ids = Array.from({ length: SHEETS }, (_, n) => idOf(n));
const LONG = 'x'.repeat(300_000);
let userId = '';

beforeAll(async () => {
  userId = (await createTestUser({ displayName: 'Walked over' })).id;
  await prisma.installedGameSystem.create({ data: { id: system, builtIn: false, enabled: true, name: 'Walked over' } });
});
beforeEach(async () => {
  await prisma.character.createMany({ data: ids.map((id) => ({ id, userId, name: id, gameSystem: system, data: { story: 'Short' } })) });
});
afterEach(async () => {
  await prisma.character.deleteMany({ where: { userId } });
});
afterAll(async () => {
  await prisma.installedGameSystem.delete({ where: { id: system } });
  await cleanupUsers([userId]);
  await prisma.$disconnect();
});

const grow = (db: Prisma.TransactionClient, which: string[]) => db.character.updateMany({ where: { id: { in: which } }, data: { data: { story: LONG } } });

/** Goes over them all, with `meanwhile` done once the first has been read: which were read, and together in what batches. */
async function walked(isLocked: boolean, meanwhile: () => Promise<unknown>): Promise<{ read: string[]; batches: string[][] }> {
  const [read, batches]: [string[], string[][]] = [[], []];
  await prisma.$transaction(async (tx) => {
    const sheets = sheetsOnSystem(tx, 'Character', system, isLocked, (batch) => {
      batches.push(batch);
      return tx.character.findMany({ where: { id: { in: batch } }, select: { id: true, data: true } });
    });
    for await (const { id } of sheets) {
      if (read.length === 0) await meanwhile();
      read.push(id);
    }
  }, { timeout: 20_000 });
  return { read, batches };
}

it.each([['locked', true], ['only read', false]])('reads those that have grown since the first by what they are by then: %s', async (_how, isLocked) => {
  const grown = [idOf(120), idOf(121), idOf(122)];
  const { read, batches } = await walked(isLocked, () => grow(prisma, grown));
  expect(read).toEqual(ids);
  expect(batches.filter((batch) => batch.some((id) => grown.includes(id))).map((batch) => batch.filter((id) => grown.includes(id)))).toEqual(grown.map((id) => [id]));
});

it('has the lock of each before it is sized, so that none it is to read next can grow', async () => {
  const growing = (id: string) => prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL lock_timeout = '50ms'`;
    return grow(tx, [id]);
  });
  await walked(true, async () => {
    await expect(growing(idOf(1))).rejects.toThrow('lock timeout');
    await expect(growing(idOf(120))).resolves.toEqual({ count: 1 });
  });
});

it('leaves out one deleted and one taken off the system meanwhile, and reads every other once', async () => {
  const { read } = await walked(true, async () => {
    await prisma.character.delete({ where: { id: idOf(120) } });
    await prisma.character.update({ where: { id: idOf(130) }, data: { gameSystem: null } });
  });
  expect(read).toEqual(ids.filter((id) => ![idOf(120), idOf(130)].includes(id)));
});
