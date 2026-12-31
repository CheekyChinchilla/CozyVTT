/**
 * Runs the whole test file that imports this in a PostgreSQL schema of its own
 * (isolatedSchema.ts), with the rows of the built-in game systems in it.
 *
 * For a file that does to a whole table, or to the settings every file shares,
 * what the files running beside it would notice: a trigger put on a table
 * waits for everybody using it and holds up everybody after it, and API keys
 * turned off are off for the whole instance.
 *
 * Import it before anything of the app or the other helpers: they read
 * DATABASE_URL as they load, and importing this changes it. The file's last
 * afterAll ends with `await dropOwnSchema()`.
 */

import path from 'path';
import { createIsolatedSchema } from './isolatedSchema';
import { endTestFile } from './testFileEnd';

const { testPath } = expect.getState();
if (!testPath) throw new Error('A schema of its own is named after the test file, and jest gave no path for it');

/** `signedOutWhileWaiting.e2e.test.ts` runs in `own_signed_out_while_waiting`. */
const name = `own_${path.basename(testPath).split('.')[0].replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}`;
const sharedUrl = process.env.DATABASE_URL;
const schema = createIsolatedSchema(name);
process.env.DATABASE_URL = schema.url;

beforeAll(async () => {
  const { prisma: helpers } = require('./db') as typeof import('./db');
  const { prisma: app } = require('../../config/database') as typeof import('../../config/database');
  for (const client of [helpers, app]) {
    const [{ used }] = await client.$queryRaw<{ used: string }[]>`SELECT current_schema()::text AS used`;
    if (used !== name) throw new Error(`Import onOwnSchema first: a database client was made before it, on the schema "${used}"`);
  }
  const { ensureBuiltInSystems } = require('../../services/builtInSystems') as typeof import('../../services/builtInSystems');
  await ensureBuiltInSystems(helpers);
});

/** Lets the file's work and its database clients end, and removes the schema. */
export async function dropOwnSchema(): Promise<void> {
  try {
    await endTestFile();
  } finally {
    schema.drop();
    process.env.DATABASE_URL = sharedUrl;
  }
}
