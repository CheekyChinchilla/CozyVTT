/**
 * Every migration after 1.8.0's first holds all its statements in one DO
 * block, so a failure of any of them leaves none applied.
 *
 * `prisma migrate deploy` may send a file's statements to the database one
 * at a time, outside any transaction: a file that fails part-way then keeps
 * its first statements, and running it again after the failure is marked
 * rolled back fails on them. A DO block is one statement, which the database
 * undoes as a whole. An explicit `BEGIN;` and `COMMIT;` undo it too, but
 * Prisma then reports the failure as `current transaction is aborted`,
 * without the database's message or the migration's name, which the start
 * script and the recovery steps in docs/DEPLOYMENT.md read; so the check
 * refuses them.
 *
 * The migrations up to and including 1.8.0's first were released before the
 * rule; databases everywhere have applied them, so they stay as they are.
 *
 * Reads the files only.
 */

import fs from 'fs';
import path from 'path';

const MIGRATIONS = path.resolve(__dirname, '../../prisma/migrations');
const ALL = fs.readdirSync(MIGRATIONS, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
const LAST_EXEMPT = '20261113200959_add_installed_game_systems';

/** The SQL without its comments. */
function withoutComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
}

/**
 * Why a migration's SQL is not one DO block holding all its work, or null
 * when it is.
 */
function notOneBlock(sql: string): string | null {
  const text = withoutComments(sql).trim();
  const open = /^DO\s+(\$[A-Za-z_]*\$)/i.exec(text);
  if (!open) return 'it does not start with a DO block';
  const tag = open[1];
  const close = text.indexOf(tag, open[0].length);
  if (close < 0) return `its DO block is never closed with ${tag}`;
  if (!/^\s*;?\s*$/.test(text.slice(close + tag.length))) return 'a statement follows its DO block';
  const body = text.slice(open[0].length, close);
  if (/\b(COMMIT|ROLLBACK)\b/i.test(body)) return 'its DO block ends the transaction part-way';
  return null;
}

describe('every migration after 1.8.0\'s first', () => {
  it('exists after the last one exempt', () => {
    expect(ALL).toContain(LAST_EXEMPT);
  });

  const checked = ALL.filter((name) => name > LAST_EXEMPT);
  it.each(checked.length ? checked : ['(none yet)'])('%s holds all its statements in one DO block', (name) => {
    if (!checked.length) return;
    expect(notOneBlock(fs.readFileSync(path.join(MIGRATIONS, name, 'migration.sql'), 'utf8'))).toBeNull();
  });
});

describe('the check', () => {
  const block = 'DO $$\nBEGIN\n  -- AlterTable\n  ALTER TABLE "User" ADD COLUMN "flag" BOOLEAN NOT NULL DEFAULT false;\n  CREATE TABLE "Thing" ("id" TEXT NOT NULL);\nEND $$;\n';

  it('accepts one DO block, with comments around and in it, under any tag', () => {
    expect(notOneBlock(`-- What it adds.\n\n${block}`)).toBeNull();
    expect(notOneBlock(block.replace(/\$\$/g, '$body$'))).toBeNull();
  });

  it('refuses a file as Prisma generates it', () => {
    expect(notOneBlock('-- AlterTable\nALTER TABLE "User" ADD COLUMN "flag" BOOLEAN NOT NULL DEFAULT false;\n\n-- CreateTable\nCREATE TABLE "Thing" ("id" TEXT NOT NULL);\n'))
      .toBe('it does not start with a DO block');
  });

  it('refuses an explicit transaction', () => {
    expect(notOneBlock('BEGIN;\nALTER TABLE "User" ADD COLUMN "flag" BOOLEAN;\nCOMMIT;\n')).toBe('it does not start with a DO block');
  });

  it('refuses a statement after the block, a second block, and a block left open', () => {
    expect(notOneBlock(`${block}CREATE INDEX "Thing_id_idx" ON "Thing"("id");\n`)).toBe('a statement follows its DO block');
    expect(notOneBlock(`${block}${block}`)).toBe('a statement follows its DO block');
    expect(notOneBlock('DO $$\nBEGIN\n  CREATE TABLE "Thing" ("id" TEXT);\nEND;\n')).toBe('its DO block is never closed with $$');
  });

  it('refuses a block that commits part-way', () => {
    expect(notOneBlock(block.replace('  CREATE TABLE', '  COMMIT;\n  CREATE TABLE'))).toBe('its DO block ends the transaction part-way');
  });
});
