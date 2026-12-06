/**
 * Runs once, before any test file.
 *
 * Stops the run when the database is not a test database; see
 * testDatabaseGuard.ts for why and what passes. The sign-in table the suites
 * write to when they end an account's sign-ins is part of schema.prisma, so
 * `prisma db push` lays it out with everything else. The rows of the
 * built-in game systems are not, so they are inserted here.
 */

import path from 'path';
import { createPrismaClient } from '../../config/prismaClient';
import { ensureBuiltInSystems } from '../../services/builtInSystems';
import { effectiveDatabaseUrl, testDatabaseRefusal } from './testDatabaseGuard';

export default async function globalSetup(globalConfig?: { collectCoverage?: boolean }): Promise<void> {
  const url = effectiveDatabaseUrl(process.env, path.resolve(__dirname, '..', '..', '..'));
  const refusal = testDatabaseRefusal(url);
  if (refusal) throw new Error(refusal);
  // `prisma db push` runs no migration, so a database it laid out has no row
  // for the built-in game systems, and nothing could be given one.
  const db = createPrismaClient(url);
  try {
    await ensureBuiltInSystems(db);
  } finally {
    await db.$disconnect();
  }
  // Names this run's temporary uploads folders (jest.setup.ts); the workers
  // inherit it.
  process.env.COZYVTT_TEST_RUN = String(process.pid);
  // Whether the run collects coverage, which gives the work a test measures
  // more time (timeBudget.ts); the workers inherit it too. Jest always
  // passes its configuration; a test calling this leaves the run's value.
  if (globalConfig !== undefined) process.env.COZYVTT_TEST_COVERAGE = globalConfig.collectCoverage ? '1' : '0';
}
