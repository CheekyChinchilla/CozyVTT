/**
 * What the server is given to store is not kept once it is stored.
 *
 * The database client keeps the last hundred statements it made, and kept their
 * values with them: a map's tokens or a long sheet each time one was saved.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { setFlagsFromString } from 'v8';
import { runInNewContext } from 'vm';
import { createPrismaClient } from '../prismaClient';

const prisma = createPrismaClient();

afterAll(async () => { await prisma.$disconnect(); });

const heapNow = (): number => {
  runInNewContext('gc()');
  return process.memoryUsage().heapUsed;
};

/** Half a megabyte, another each time. */
const text = (n: number): string => `${n}${'x'.repeat(500_000)}`;

it.each([
  ['by itself', async (name: string) => { await prisma.campaign.findFirst({ where: { name }, select: { id: true } }); }],
  ['in a transaction', async (name: string) => { await prisma.$transaction((tx) => tx.campaign.updateMany({ where: { name }, data: { name } })); }],
])('of one made %s', async (_how, make) => {
  setFlagsFromString('--expose-gc');
  // The first has the client read what it keeps.
  await make(text(0));
  const before = heapNow();
  for (let n = 1; n <= 16; n += 1) await make(text(n));
  expect(heapNow() - before).toBeLessThan(1_500_000);
});
