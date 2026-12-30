/**
 * The restore route, with the database tools stubbed.
 *
 * pg_dump, psql and the migration run are child processes, so the test
 * replaces child_process.execFile and checks what the route hands them: a file
 * that is not a complete backup must reach none of them, a safety copy of the
 * database must be written before psql loads anything, psql must load the
 * prepared copy of the dump (schema replaced, the setting an older server
 * rejects removed), migrations must run after a successful load and never
 * after a failed one, and a failed load must leave the uploads alone. Live
 * connections end before the load, and no connection or API request is let
 * in until the restore ends. One restore runs at a time, and replaces nothing
 * unless whoever asked still is an administrator, and still signed in, by then.
 */

jest.mock('child_process', () => ({
  ...jest.requireActual('child_process'),
  execFile: jest.fn(),
}));
// The conversion of the stored Horror d100 sheets runs on the shared test
// database here, where other files keep old sheets on purpose; it is checked
// against a restored database of its own in
// legacy/__tests__/restoreConvertsHorrorD100.e2e.test.ts.
jest.mock('../../legacy/storedHorrorD100Sheets', () => ({
  ...jest.requireActual('../../legacy/storedHorrorD100Sheets'),
  convertStoredHorrorD100Sheets: jest.fn(),
}));

import { execFile } from 'child_process';
import { convertStoredHorrorD100Sheets } from '../../legacy/storedHorrorD100Sheets';
import crypto from 'crypto';
import fsSync from 'fs';
import fs, { type FileHandle } from 'fs/promises';
import os from 'os';
import path from 'path';

// A restore writes a safety backup and copies uploaded files, and a backup
// reads the uploads, so this file gives the app folders of its own, removed
// in afterAll however the tests went. Set before the app is imported: the
// admin routes read both when they load.
const SCRATCH = fsSync.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-backup-restore-'));
const BACKUP_DIR = path.join(SCRATCH, 'backups');
const UPLOAD_DIR = path.join(SCRATCH, 'uploads');
process.env.BACKUP_DIR = BACKUP_DIR;
process.env.UPLOAD_DIR = UPLOAD_DIR;

import http from 'http';
import net from 'net';
import { PassThrough } from 'stream';
import request from 'supertest';
import { randomUUID } from 'crypto';
import { PlatformRole } from '@prisma/client';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { createApp } from '../../app';
import { sessionConfig, sessionPool } from '../../config/session';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { NOT_SIGNED_IN, signedIn } from '../../__tests__/helpers/signedIn';
import { createWsTestServer, waitForEvent } from '../../__tests__/helpers/websocket-test-server';
import * as archive from '../../utils/archive';
import { databaseBeingReplaced, removeLeftoverRestoreUploads, restoreRunning } from '../../services/restoreState';
import { expectFileMode, expectModeBits } from '../../__tests__/helpers/fileModes';
import { zipBuffer, renameEntry, readZip } from '../../__tests__/helpers/zipFixtures';
import {
  clearState as clearCombatState,
  getState as getCombatState,
  setState as setCombatState,
} from '../../websocket/initiativeState';
import logger from '../../utils/logger';
import * as setupGate from '../../middleware/setup';
import * as adminMfaPolicy from '../../services/adminMfaPolicy';
import * as chat from '../../websocket/handlers/chat';
import * as exploration from '../../websocket/handlers/exploration';
import * as combatState from '../../websocket/initiativeState';
import { API_KEYS_AFTER_RESTORE, LEFT_OUT_OF_BACKUP, NAME_LEFT_OUT_OF_BACKUP, NOT_RESTORED, NOTHING_RESTORED } from '../admin';
import { getFilePath } from '../../utils/fileUtils';
import { installPackage, storePackageRow, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { systemEntry, systemIsHeld } from '../../game-systems/registry';
import * as loadedSystems from '../../services/loadedGameSystems';
import * as liveTable from '../../websocket/utils';
import * as restoreState from '../../services/restoreState';
import { destroyUserLoginSessions } from '../../services/sessionStore';
import * as signInOfRequest from '../../services/signInOfRequest';
import { rememberMeMaxAge } from '../../config/sessionDurations';
import { WAITING_TRANSACTION } from '../../services/changeThatWaits';
import { NOT_AN_ADMIN_MESSAGE } from '../../services/platformAdmins';
import * as sessions from '../../services/signedIn';
import { takeRows, type RowsTaken } from '../../__tests__/helpers/lockWaits';

/**
 * The migration run: the project's own Prisma, from the folder the backend
 * runs in. npx would want to write in the home folder, which the container's
 * read-only filesystem does not allow.
 */
const MIGRATE = 'node_modules/.bin/prisma';

const app = createTestApp();
/** The same with its sign-ins kept where the server keeps them, which is where a new password ends them. */
const servedApp = createApp({ session: sessionConfig, generalApiLimiter: false, setupGate: false });
const execFileMock = execFile as unknown as jest.Mock;
const convertSheets = jest.mocked(convertStoredHorrorD100Sheets);
const errorSpy = jest.spyOn(logger, 'error');

interface ToolCall {
  cmd: string;
  args: string[];
  /** What psql was given to load, read at the moment of the call (the file is deleted afterwards). */
  sqlLoaded?: string;
  /** The environment the tool was started with, when the route gave it one. */
  env?: Record<string, string>;
  /** The tool's `--file` once it has been written or read: its permission bits, its folder's, and what else that folder holds. */
  file?: { mode: number; dir: string; dirMode: number; beside: string[] };
}

type Done = (err: Error | null, out?: { stdout: string; stderr: string }) => void;

/**
 * Stand in for pg_dump, psql and the migration run; `fail` makes one of them
 * exit non-zero, and pg_dump writes `dump`.
 */
function stubTools(fail?: { cmd: string; stderr: string; ends?: { code: number | string | null; signal?: string; stdout?: string } }, dump = SAFETY_DUMP): ToolCall[] {
  const calls: ToolCall[] = [];
  execFileMock.mockImplementation((cmd: string, args: string[], ...rest: unknown[]) => {
    const done = rest[rest.length - 1] as Done;
    const options = rest.length > 1 ? (rest[0] as { env?: Record<string, string> }) : undefined;
    const call: ToolCall = { cmd, args, env: options?.env };
    const finish = () => {
      calls.push(call);
      if (fail && fail.cmd === cmd) {
        done(Object.assign(new Error(`${cmd} exited with code 3`), { code: 3, ...fail.ends, stderr: fail.stderr }));
      } else {
        done(null, { stdout: '', stderr: '' });
      }
    };
    const fileFlag = args.indexOf('--file');
    const file = fileFlag >= 0 ? args[fileFlag + 1] : undefined;
    const touch = async () => {
      if (file === undefined) return;
      // pg_dump creates its file with the default mode, as this does.
      if (cmd === 'pg_dump') await fs.writeFile(file, dump);
      else if (cmd === 'psql') call.sqlLoaded = await fs.readFile(file, 'utf8');
      else return;
      const dir = path.dirname(file);
      call.file = {
        mode: (await fs.stat(file)).mode & 0o777,
        dir,
        dirMode: (await fs.stat(dir)).mode & 0o777,
        beside: await fs.readdir(dir),
      };
    };
    touch().then(finish, finish);
  });
  return calls;
}

/**
 * Run with os.tmpdir() pointing at a folder every account on the machine can
 * read and write, as a shared host's /tmp is. What the route puts there while
 * it works is a copy of the whole database.
 */
async function withSharedTmp<T>(run: (tmp: string) => Promise<T>): Promise<T> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'cozyvtt-shared-tmp-'));
  await fs.chmod(tmp, 0o777);
  // Jest gives each test file its own copy of process.env, which os.tmpdir() does not read.
  const tmpdir = jest.spyOn(os, 'tmpdir').mockReturnValue(tmp);
  try {
    return await run(tmp);
  } finally {
    tmpdir.mockRestore();
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

/**
 * Hold `cmd` once it is called, on top of whatever stubTools set up, until
 * `release` is called: the restore then waits inside that step.
 */
function holdTool(cmd: string): { reached: Promise<void>; release: () => void } {
  const stub = execFileMock.getMockImplementation();
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let arrive = () => {};
  const reached = new Promise<void>((resolve) => { arrive = resolve; });
  execFileMock.mockImplementation((called: string, ...rest: unknown[]) => {
    if (called !== cmd) return stub?.(called, ...rest);
    arrive();
    void held.then(() => stub?.(called, ...rest));
  });
  return { reached, release };
}

/** What is left in `dir` once a restore's clean-up, which runs after it has answered, has had time to finish. */
async function leftIn(dir: string): Promise<string[]> {
  for (let tries = 0; tries < 50; tries++) {
    const left = await fs.readdir(dir);
    if (left.length === 0) return left;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return fs.readdir(dir);
}

/** Write each file under `root`, making the folders it needs. */
async function writeFiles(root: string, files: Record<string, string | Buffer>): Promise<void> {
  for (const [name, body] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), body);
  }
}

/** Every file under `root`, by its path from there with forward slashes, and what it holds. */
async function filesIn(root: string): Promise<Record<string, Buffer>> {
  const found: Record<string, Buffer> = {};
  for (const entry of await fs.readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    found[path.relative(root, file).split(path.sep).join('/')] = await fs.readFile(file);
  }
  return found;
}

/** The unfinished files in the backups folder. */
const partialsIn = async () => (await fs.readdir(BACKUP_DIR)).filter((f) => f.endsWith('.partial'));

/** What the stubbed pg_dump writes when the route takes its safety copy. */
const SAFETY_DUMP = '-- the database as it was before the restore\n';

/** A backup archive holding the given files. */
const backupZip = zipBuffer;

/** What pg_dump 18 writes for a PostgreSQL 15 database: the header names a setting 15 rejects. */
const DUMP_FROM_NEWER_CLIENT = [
  '--',
  '-- PostgreSQL database dump',
  '--',
  '',
  '-- Dumped from database version 15.19',
  '-- Dumped by pg_dump version 18.6',
  '',
  'SET statement_timeout = 0;',
  'SET transaction_timeout = 0;',
  "SET client_encoding = 'UTF8';",
  '',
  'DROP TABLE IF EXISTS public."Note";',
  'CREATE TABLE public."Note" (id text NOT NULL, body text);',
  'ALTER TABLE public."Note" OWNER TO "cozyvttAdmin";',
  'COPY public."Note" (id, body) FROM stdin;',
  'a1\tSET transaction_timeout = 0;',
  '\\.',
  'CREATE TABLE public."User" (',
  '    id text NOT NULL',
  ');',
  'CREATE TABLE public._prisma_migrations (',
  '    id character varying(36) NOT NULL',
  ');',
  '',
  '--',
  '-- PostgreSQL database dump complete',
  '--',
  '',
].join('\n');

let adminId: string;
let userId: string;
let admin: ReturnType<typeof request.agent>;
let user: ReturnType<typeof request.agent>;

async function login(email: string, to = app) {
  const agent = request.agent(to);
  const res = await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD });
  expect(res.status).toBe(200);
  return agent;
}

beforeAll(async () => {
  const stamp = Date.now();
  const a = await createTestUser({ email: `restore-admin-${stamp}@test.cozyvtt.local`, role: PlatformRole.ADMIN });
  const u = await createTestUser({ email: `restore-user-${stamp}@test.cozyvtt.local` });
  adminId = a.id;
  userId = u.id;
  admin = await login(a.email);
  user = await login(u.email);
});

afterAll(async () => {
  try {
    await cleanupUsers([adminId, userId]);
    await sessionPool.end();
  } finally {
    await fs.rm(SCRATCH, { recursive: true, force: true });
  }
});

beforeEach(() => {
  execFileMock.mockReset();
  errorSpy.mockClear();
  convertSheets.mockReset();
  convertSheets.mockResolvedValue({ converted: 0, kept: [], failed: [] });
});

const restore = (agent: ReturnType<typeof request.agent>, zip: Buffer) =>
  agent.post('/api/admin/backups/restore').attach('backup', zip, 'backup.zip');

describe('POST /api/admin/backups/restore', () => {
  it('loads the prepared dump, not the raw one, and then runs the migrations', async () => {
    const calls = stubTools();
    const zip = await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT });
    const database = restoreState.databaseNow();

    const res = await restore(admin, zip);

    expect(res.status).toBe(200);
    expect(restoreState.databaseNow()).toBe(database + 1);
    expect(res.body.message).toMatch(/^Restore complete\. .* Your session has ended\. Refresh the page and sign in again\.$/);
    expect(res.body.message).not.toMatch(/[–—]/);

    expect(calls.map((c) => c.cmd)).toEqual(['pg_dump', 'psql', MIGRATE]);
    const [, psql, migrate] = calls;
    expect(psql.args).toEqual(expect.arrayContaining(['--single-transaction', 'ON_ERROR_STOP=1']));
    expect(path.basename(psql.args[psql.args.indexOf('--file') + 1])).not.toBe('database.sql');
    expect(psql.sqlLoaded).toMatch(/^\\echo load-begins\n\\restrict [A-Za-z0-9]+\nDROP SCHEMA public CASCADE;\nCREATE SCHEMA public;\n/);
    expect(psql.sqlLoaded).not.toContain('\nSET transaction_timeout = 0;\n');
    expect(psql.sqlLoaded).toContain('CREATE TABLE public."Note"');
    expect(psql.sqlLoaded).not.toContain('OWNER TO');
    expect(psql.sqlLoaded).toContain('a1\tSET transaction_timeout = 0;\n');
    expect(migrate.args).toEqual(['migrate', 'deploy']);
  });

  it('writes a backup of the database as it is before loading anything, and names it', async () => {
    const calls = stubTools();
    const zip = await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT });

    const res = await restore(admin, zip);

    expect(res.status).toBe(200);
    const [dump] = calls;
    expect(dump.cmd).toBe('pg_dump');
    expect(dump.args).toEqual(expect.arrayContaining(['--clean', '--if-exists', '--no-owner', '--no-privileges']));
    const named = /(backup-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:-\d+)?\.zip)/.exec(res.body.message)?.[1];
    expect(named).toBeDefined();
    expect(res.body.safetyBackup).toBe(named);

    // It is an ordinary backup: listed with the others, and holding the dump pg_dump wrote.
    const list = await admin.get('/api/admin/backups');
    expect(list.body.backups.map((b: { filename: string }) => b.filename)).toContain(named);
    const file = path.join(BACKUP_DIR, named!);
    const entries = (await readZip(file)).map((f) => f.path);
    expect(entries).toEqual(['database.sql']);

    // Readable by the backend's user alone: it holds every credential on the instance.
    await expectFileMode(file, 0o777, 0o600);
  });

  // Reading a large backup and copying the database first take minutes, and
  // the administrator may sign out meanwhile.
  it.each([
    ['its backup was read, and copies nothing', 'mkdtemp', NOTHING_RESTORED.signIn, []],
    ['the database was copied', 'pg_dump', NOT_RESTORED.signIn, ['pg_dump']],
  ])('loads nothing for an administrator who signed out while %s', async (_when, during, message, ran) => {
    const { email } = await prisma.user.findUniqueOrThrow({ where: { id: adminId } });
    const { agent, signOut } = await signedIn(app, email);
    const calls = stubTools();
    const zip = await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT });
    const make = fs.mkdtemp;
    const making = jest.spyOn(fs, 'mkdtemp');
    if (during === 'mkdtemp') making.mockImplementationOnce((async (prefix: string) => { await signOut(); return make(prefix); }) as never);
    const held = holdTool('pg_dump');
    try {
      const answer = restore(agent, zip).then((res) => res);
      if (during === 'pg_dump') { await held.reached; await signOut(); }
      held.release();
      const { status, body } = await answer;
      expect({ status, body: body as unknown }).toEqual({ status: 401, body: { error: 'Unauthorized', code: 'NOT_SIGNED_IN', message } });
      expect(calls.map(({ cmd }) => cmd)).toEqual(ran);
    } finally {
      held.release();
      making.mockRestore();
    }
    // Nothing is left under way: another restore begins.
    expect((await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT }))).status).toBe(200);
  });

  it('copies nothing for one who is no administrator once its backup was read', async () => {
    const { id, email } = await createTestUser({ role: 'ADMIN' });
    const { agent } = await signedIn(app, email);
    const calls = stubTools();
    const before = await fs.readdir(BACKUP_DIR);
    const make = fs.mkdtemp;
    const making = jest.spyOn(fs, 'mkdtemp').mockImplementationOnce((async (prefix: string) => {
      await prisma.user.update({ where: { id }, data: { platformRole: PlatformRole.USER } });
      return make(prefix);
    }) as never);
    try {
      const { status, body } = await restore(agent, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT }));
      expect({ status, body: body as unknown }).toEqual({ status: 403, body: { error: 'Forbidden', message: NOTHING_RESTORED.role } });
      expect(calls).toEqual([]);
      expect(await fs.readdir(BACKUP_DIR)).toEqual(before);
      expect(restoreRunning()).toBe(false);
    } finally {
      making.mockRestore();
      await cleanupUsers([id]);
    }
  });

  it('keeps the database password off the command line of every tool it runs', async () => {
    const calls = stubTools();
    const zip = await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT });
    const password = /:\/\/[^:]+:([^@]+)@/.exec(process.env.DATABASE_URL ?? '')?.[1];
    expect(password).toBeDefined();

    expect((await restore(admin, zip)).status).toBe(200);

    const tools = calls.filter((c) => c.cmd === 'pg_dump' || c.cmd === 'psql');
    expect(tools.length).toBe(2);
    for (const call of tools) {
      // The address keeps its host and user but no `user:password@` part.
      const dbname = call.args[call.args.indexOf('--dbname') + 1];
      expect(dbname).toContain('@');
      expect(dbname).not.toMatch(/\/\/[^/@]*:[^/@]*@/);
      expect(call.env?.PGPASSWORD).toBe(decodeURIComponent(password!));
      expect(Object.keys(call.env ?? {}).sort()).toEqual(['PATH', 'PGPASSWORD']);
    }
  });

  it('refuses a file that is not a complete backup before any tool runs', async () => {
    const calls = stubTools();
    const zip = await backupZip({ 'database.sql': '' });

    const res = await restore(admin, zip);

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Invalid Backup');
    expect(res.body.message).toMatch(/cut short/);
    expect(res.body.message).toMatch(/Nothing was changed/);
    expect(calls).toEqual([]);
  });

  it('refuses a backup that would run a command, before any tool runs', async () => {
    const calls = stubTools();
    const zip = await backupZip({ 'database.sql': '\\! id > /tmp/pwned\n' + DUMP_FROM_NEWER_CLIENT });

    const res = await restore(admin, zip);

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Invalid Backup');
    expect(res.body.message).toMatch(/psql command/);
    expect(calls).toEqual([]);
  });

  it('stops before loading when the safety copy cannot be written', async () => {
    const calls = stubTools({ cmd: 'pg_dump', stderr: 'pg_dump: error: connection failed' });
    const zip = await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT });

    const res = await restore(admin, zip);

    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Restore Failed');
    expect(res.body.message).toMatch(/backup of the current database/i);
    expect(calls.map((c) => c.cmd)).toEqual(['pg_dump']);
  });

  // Linux only: the backup's own file is told apart by the name its handle
  // has in /proc/self/fd, since the restore unpacks the upload through the
  // same call.
  (process.platform === 'linux' ? it : it.skip)('answers the restore, instead of exiting the process, when the safety copy fails while being written', async () => {
    stubTools();
    const zip = await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT });
    // The zip's output stream fails once writing starts, as a full disk does.
    // A stream error with no listener is an uncaught exception, which took
    // the whole backend down in the middle of a restore.
    const probe = await fs.open(path.join(SCRATCH, 'stream-probe'), 'w');
    const proto = Object.getPrototypeOf(probe) as { createWriteStream(this: FileHandle): NodeJS.WritableStream };
    await probe.close();
    const realCreateWriteStream = proto.createWriteStream;
    const failing = jest.spyOn(proto, 'createWriteStream').mockImplementation(function (this: FileHandle) {
      if (!fsSync.readlinkSync(`/proc/self/fd/${this.fd}`).startsWith(fsSync.realpathSync(BACKUP_DIR) + path.sep)) return realCreateWriteStream.call(this);
      const stream = new PassThrough();
      // A real stream closes the file when it is destroyed; this stand-in
      // does the same, or the backup's handle is left open.
      stream.on('close', () => { void this.close(); });
      process.nextTick(() => stream.destroy(Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })));
      return stream;
    });
    try {
      const res = await restore(admin, zip);
      expect(res.status).toBe(500);
      expect(res.body.error).toBe('Restore Failed');
      expect(res.body.message).toMatch(/backup of the current database/i);
      // A full disk is the backups folder's problem, and freeing room there
      // keeps the undo; the command-line restore takes no safety copy.
      expect(res.body.message).toMatch(/backups folder/);
      expect(res.body.message).toMatch(/Nothing was restored/);
    } finally {
      failing.mockRestore();
    }
  });

  it('names the backups folder when a new backup fills its disk', async () => {
    stubTools();
    const probe = await fs.open(path.join(SCRATCH, 'stream-probe'), 'w');
    const proto = Object.getPrototypeOf(probe) as { createWriteStream(this: FileHandle): NodeJS.WritableStream };
    await probe.close();
    const failing = jest.spyOn(proto, 'createWriteStream').mockImplementation(function (this: FileHandle) {
      const stream = new PassThrough();
      stream.on('close', () => { void this.close(); });
      process.nextTick(() => stream.destroy(Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })));
      return stream;
    });
    try {
      const before = await fs.readdir(BACKUP_DIR).catch(() => []);
      const res = await admin.post('/api/admin/backups');
      expect(res.status).toBe(500);
      expect(res.body.message).toMatch(/backups folder/);
      // Nothing it wrote is left, under a backup's name or as an unfinished file.
      expect(await partialsIn()).toEqual([]);
      expect(await fs.readdir(BACKUP_DIR)).toEqual(before);
    } finally {
      failing.mockRestore();
    }
  });

  // The uploaded backup is saved into the backups folder before the route
  // runs, so a folder the backend cannot write to refused it there, and the
  // page said only "An unexpected error occurred".
  it('names the backups folder, and says nothing changed, when the uploaded backup cannot be saved there', async () => {
    const calls = stubTools();
    const zip = await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT });
    const original = fsSync.createWriteStream;
    const failing = jest.spyOn(fsSync, 'createWriteStream').mockImplementation((file, options) => {
      if (!String(file).includes('restore-temp-')) return original(file, options);
      const stream = original(path.join(SCRATCH, 'upload-probe'), options);
      process.nextTick(() => stream.destroy(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })));
      return stream;
    });
    try {
      const res = await restore(admin, zip);
      expect(res.status).toBe(500);
      expect(res.body.message).toMatch(/backups folder/);
      expect(res.body.message).toMatch(/Nothing was changed/);
      expect(calls).toEqual([]);
    } finally {
      failing.mockRestore();
    }
  });

  // The backup is unpacked into the temporary folder before anything else:
  // a folder that cannot be made there, or fills while unpacking, was
  // answered "An unexpected error occurred", with no word that nothing had
  // changed.
  it('says the temporary folder could not be used, and that nothing changed, when it cannot be made', async () => {
    const calls = stubTools();
    const zip = await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT });
    const original = fs.mkdtemp.bind(fs);
    const refused = jest.spyOn(fs, 'mkdtemp').mockImplementation(((prefix: string) =>
      prefix.includes('cozyvtt-restore-')
        ? Promise.reject(Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' }))
        : original(prefix)) as never);
    try {
      const res = await restore(admin, zip);
      expect(res.status).toBe(500);
      expect(res.body.message).toMatch(/temporary folder/);
      expect(res.body.message).toMatch(/Nothing was changed/);
      expect(calls).toEqual([]);
    } finally {
      refused.mockRestore();
    }
  });

  it('says the temporary folder could not take the working copy, and that nothing changed, when writing it fails', async () => {
    const calls = stubTools();
    const zip = await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT });
    // Only the file psql would load fails, as it does when the temporary
    // folder fills while the unpacked backup is copied into it.
    const original = fsSync.createWriteStream;
    const failing = jest.spyOn(fsSync, 'createWriteStream').mockImplementation((file, options) => {
      if (!String(file).endsWith('restore.sql')) return original(file, options);
      const stream = original(path.join(SCRATCH, 'restore-probe'), options);
      process.nextTick(() => stream.destroy(Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })));
      return stream;
    });
    try {
      const res = await restore(admin, zip);
      expect(res.status).toBe(500);
      expect(res.body.message).toMatch(/temporary folder/);
      expect(res.body.message).toMatch(/Nothing was changed/);
      expect(calls).toEqual([]);
    } finally {
      failing.mockRestore();
    }
  });

  it('says the database was restored but the files were not when copying them fails', async () => {
    const marker = `restore-test-${Date.now()}`;
    // A file where the archive has a directory: the copy cannot replace one with the other.
    await fs.mkdir(UPLOAD_DIR, { recursive: true });
    await fs.writeFile(path.join(UPLOAD_DIR, marker), 'in the way');
    const calls = stubTools();
    const zip = await backupZip({
      'database.sql': DUMP_FROM_NEWER_CLIENT,
      [`uploads/${marker}/marker.txt`]: 'cannot land',
    });

    try {
      const res = await restore(admin, zip);

      expect(res.status).toBe(500);
      expect(res.body.error).toBe('Restore Incomplete');
      expect(res.body.message).toMatch(/files/);
      // The database side still finishes, migrations included, so what was restored is usable.
      expect(calls.map((c) => c.cmd)).toEqual(['pg_dump', 'psql', MIGRATE]);
    } finally {
      await fs.rm(path.join(UPLOAD_DIR, marker), { force: true });
    }
  });

  it('answers 500 when the load fails, runs no migration, copies no uploads and leaves combat alone', async () => {
    const marker = `restore-test-${Date.now()}`;
    const campaignId = `restore-combat-${Date.now()}`;
    setCombatState(campaignId, { active: true, round: 3, currentTokenId: null, combatants: [] });
    const calls = stubTools({ cmd: 'psql', stderr: 'ERROR:  unrecognized configuration parameter "transaction_timeout"' });
    const zip = await backupZip({
      'database.sql': DUMP_FROM_NEWER_CLIENT,
      [`uploads/${marker}/marker.txt`]: 'must not be copied',
    });
    const database = restoreState.databaseNow();

    const res = await restore(admin, zip);

    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Restore Failed');
    // The database there was, so what came before the load goes on.
    expect(restoreState.databaseNow()).toBe(database);
    expect(calls.map((c) => c.cmd)).toEqual(['pg_dump', 'psql']);
    // The log carries psql's own words and never the command line, which holds the database URL and its password.
    const logged = JSON.stringify(errorSpy.mock.calls.filter((c) => String(c[0]).includes('psql restore error')));
    expect(logged).toContain('unrecognized configuration parameter');
    expect(logged).not.toContain('postgresql://');
    await expect(fs.access(path.join(UPLOAD_DIR, marker))).rejects.toBeDefined();
    expect(getCombatState(campaignId).active).toBe(true);
    clearCombatState(campaignId);
  });

  it('counts the database as the one there was when there is no psql to load the backup', async () => {
    stubTools({ cmd: 'psql', stderr: '', ends: { code: 'ENOENT' } });
    const database = restoreState.databaseNow();
    const res = await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT }));
    expect({ status: res.status, error: (res.body as { error: string }).error }).toEqual({ status: 500, error: 'Tool Not Available' });
    expect(restoreState.databaseNow()).toBe(database);
  });

  it('says that nothing changed, and counts the database as the one there was, when psql could not connect to it', async () => {
    const campaignId = `restore-combat-${randomUUID()}`;
    setCombatState(campaignId, { active: true, round: 3, currentTokenId: null, combatants: [] });
    stubTools({ cmd: 'psql', stderr: 'psql: error: connection to server at "database" failed: Connection refused', ends: { code: 2, stdout: '' } });
    const database = restoreState.databaseNow();
    const res = await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT }));
    const { error, message } = res.body as { error: string; message: string };
    expect({ status: res.status, error }).toEqual({ status: 500, error: 'Restore Failed' });
    expect(message).toMatch(/^Database restore failed and the existing database is unchanged\./);
    expect(restoreState.databaseNow()).toBe(database);
    expect(getCombatState(campaignId).active).toBe(true);
    clearCombatState(campaignId);
  });

  it.each([
    ['ends with an error of its own', { code: 1 }],
    ['loses its connection', { code: 2, stdout: 'load-begins\nDROP SCHEMA\n' }],
    ['is killed', { code: null, signal: 'SIGKILL' }],
    ['says more than is read of it', { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }],
  ])('counts the database as replaced, and says that it may be, when psql %s, which it may do once the load is committed', async (_how, ends) => {
    const marker = `restore-test-${randomUUID()}`;
    const campaignId = `restore-combat-${randomUUID()}`;
    setCombatState(campaignId, { active: true, round: 3, currentTokenId: null, combatants: [] });
    const calls = stubTools({ cmd: 'psql', stderr: 'psql: error: connection to server was lost', ends });
    const database = restoreState.databaseNow();
    const began = new Date();

    const res = await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT, [`uploads/${marker}/marker.txt`]: 'must not be copied' }));

    const { error, message } = res.body as { error: string; message: string };
    expect({ status: res.status, error }).toEqual({ status: 500, error: 'Restore Incomplete' });
    expect(message).toMatch(/may have been replaced.*docker compose restart backend/);
    // Which database is there is not known, so what came with the backup is said of the backup's only.
    expect(message).not.toContain(API_KEYS_AFTER_RESTORE);
    expect(message).toContain("If it is the backup's, its uploaded files were not copied, so restore it again to have them, and its API keys came with it, so review API keys on this instance in the Settings tab.");
    expect(message).toMatch(/The database as it was before is saved as backup-\S+\.zip in the backup list\.$/);
    // What came before the load is refused from here on, and nothing is kept of the database there was.
    expect(restoreState.databaseNow()).toBe(database + 1);
    expect(getCombatState(campaignId).active).toBe(false);
    expect([restoreRunning(), databaseBeingReplaced()]).toEqual([false, false]);
    expect(calls.map((c) => c.cmd)).toEqual(['pg_dump', 'psql']);
    await expect(fs.access(path.join(UPLOAD_DIR, marker))).rejects.toBeDefined();
    expect(await prisma.systemLog.findMany({ where: { userId: adminId, createdAt: { gte: began } }, select: { level: true, message: true } }))
      .toContainEqual({ level: 'WARNING', message: 'A restore from a backup failed, and may have replaced the database' });
  });

  it.each([
    ['is loaded', undefined, 200, true],
    ['may have been loaded', { code: 2 }, 500, true],
    ['was not loaded', { code: 3 }, 500, false],
  ])('counts an administrator\'s days to set up two-factor sign-in from the database there is once a backup %s', async (_how, ends, status, afresh) => {
    const { id } = await createTestUser({ displayName: 'Reeve', role: PlatformRole.ADMIN });
    try {
      // Another administrator reset theirs, which the backup knows nothing of.
      await adminMfaPolicy.restartAdminMfaGrace({ targetUserId: id, byUserId: adminId, level: 'WARNING', message: 'Reset the two-factor authentication of a reeve' });
      const deadline = () => adminMfaPolicy.adminMfaDeadline({ id, platformRole: 'ADMIN', mfaEnabled: false, createdAt: new Date(0) });
      const before = { start: adminMfaPolicy.adminMfaPolicyStart(), deadline: (await deadline())?.getTime() };
      await prisma.systemLog.deleteMany({ where: { context: { path: ['targetUserId'], equals: id } } });

      stubTools(ends && { cmd: 'psql', stderr: 'psql: error: connection to server was lost', ends });
      expect((await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT }))).status).toBe(status);

      const after = { start: adminMfaPolicy.adminMfaPolicyStart(), deadline: (await deadline())?.getTime() };
      expect([after.start !== before.start, after.deadline !== before.deadline]).toEqual([afresh, afresh]);
      if (afresh) expect(after.deadline).toBe((await after.start).getTime() + adminMfaPolicy.ADMIN_MFA_GRACE_MS);
    } finally {
      await cleanupUsers([id]);
    }
  });

  it('has the setup gate read the restored database again, and forgets what was seen of a map and not yet stored and which messages were sent, only once the load has succeeded', async () => {
    const forget = jest.spyOn(setupGate, 'forgetSetupComplete');
    const forgetSeen = jest.spyOn(exploration, 'forgetUnwrittenReveals');
    const forgetSent = jest.spyOn(chat, 'forgetSentMessages');
    try {
      stubTools({ cmd: 'psql', stderr: 'ERROR:  syntax error' });
      expect((await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT }))).status).toBe(500);
      expect(forget).not.toHaveBeenCalled();
      expect(forgetSeen).not.toHaveBeenCalled();
      expect(forgetSent).not.toHaveBeenCalled();

      stubTools();
      expect((await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT }))).status).toBe(200);
      expect(forget).toHaveBeenCalledTimes(1);
      expect(forgetSeen).toHaveBeenCalledTimes(1);
      expect(forgetSent).toHaveBeenCalledTimes(1);
    } finally {
      forget.mockRestore();
      forgetSeen.mockRestore();
      forgetSent.mockRestore();
    }
  });

  it('says the database was restored but not migrated when the migration run fails, and logs the restore', async () => {
    const calls = stubTools({ cmd: MIGRATE, stderr: 'Error: P1001' });
    const zip = await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT });
    const startedAt = new Date();

    const res = await restore(admin, zip);

    expect(res.status).toBe(500);
    expect(res.body.message).toMatch(/restart/i);
    expect(calls.map((c) => c.cmd)).toEqual(['pg_dump', 'psql', MIGRATE]);
    // The database was replaced, so the activity log says who did it.
    const logged = await prisma.systemLog.findMany({
      where: { userId: adminId, message: 'Restored instance from backup', createdAt: { gte: startedAt } },
    });
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ level: 'WARNING', context: expect.objectContaining({ migrationsFailed: true }) });
  });

  it('converts the stored Horror d100 sheets once the migrations have run, before it answers', async () => {
    const order: string[] = [];
    const calls = stubTools();
    const stub = execFileMock.getMockImplementation();
    execFileMock.mockImplementation((cmd: string, ...rest: unknown[]) => {
      order.push(cmd);
      return stub?.(cmd, ...rest);
    });
    convertSheets.mockImplementation(async () => {
      order.push('convert');
      return { converted: 2, kept: [], failed: [] };
    });
    const zip = await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT });

    const res = await restore(admin, zip);

    expect(res.status).toBe(200);
    expect(order).toEqual(['pg_dump', 'psql', MIGRATE, 'convert']);
    expect(calls.map((c) => c.cmd)).toEqual(['pg_dump', 'psql', MIGRATE]);
  });

  it('answers Restore Incomplete, as a failed migration run does, when the conversion of the sheets fails, and logs the restore', async () => {
    stubTools();
    convertSheets.mockRejectedValue(new Error('could not lock'));
    const zip = await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT });
    const startedAt = new Date();

    const res = await restore(admin, zip);

    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Restore Incomplete');
    expect(res.body.message).toMatch(/Horror d100/);
    expect(res.body.message).toMatch(/restart the backend/i);
    expect(res.body.message).toMatch(/saved as backup-/);
    const logged = await prisma.systemLog.findMany({
      where: { userId: adminId, message: 'Restored instance from backup', createdAt: { gte: startedAt } },
    });
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ level: 'WARNING', context: expect.objectContaining({ sheetConversionFailed: true }) });
  });

  it('answers Restore Incomplete with the count when some sheets could not be converted, logs it, and lets requests in again', async () => {
    stubTools();
    convertSheets.mockResolvedValue({ converted: 3, kept: [], failed: [{ id: 'a', error: 'x' }, { id: 'b', error: 'y' }] });
    const zip = await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT });
    const startedAt = new Date();

    const res = await restore(admin, zip);

    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Restore Incomplete');
    expect(res.body.message).toMatch(/^The backup was restored and brought up to this version, but 2 of its Horror d100 character sheets could not be converted/);
    expect(res.body.message).toMatch(/server log/);
    expect(res.body.message).toMatch(/saved as backup-/);
    const logged = await prisma.systemLog.findMany({
      where: { userId: adminId, message: 'Restored instance from backup', createdAt: { gte: startedAt } },
    });
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ level: 'WARNING', context: expect.objectContaining({ sheetsNotConverted: 2 }) });
    // The restore has ended: requests are answered again, not 503.
    expect((await admin.get('/api/admin/backups')).status).toBe(200);
  });

  describe('the installed game system packages', () => {
    const KEPT = 'restore-pkg-kept';
    const GONE = 'restore-pkg-gone';

    beforeEach(async () => {
      for (const id of [KEPT, GONE]) await uninstallPackage(id);
    });

    afterAll(async () => {
      for (const id of [KEPT, GONE]) await uninstallPackage(id);
    });

    it('are loaded from the restored database before it answers: a row the registry did not hold is held, and an entry with no row is not', async () => {
      // The database after the load is the test database as it stands: one
      // row the registry never loaded, and none for a package it holds.
      await storePackageRow(KEPT);
      await installPackage(GONE);
      await prisma.installedGameSystem.delete({ where: { id: GONE } });
      expect(systemIsHeld(KEPT)).toBe(false);
      expect(systemIsHeld(GONE)).toBe(true);
      stubTools();

      const res = await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT }));

      expect(res.status).toBe(200);
      expect(systemEntry(KEPT).kind).toBe('package');
      expect(systemIsHeld(GONE)).toBe(false);
    });

    it('are loaded after the migrations and the conversion of the sheets', async () => {
      const order: string[] = [];
      stubTools();
      const stub = execFileMock.getMockImplementation();
      execFileMock.mockImplementation((cmd: string, ...rest: unknown[]) => {
        order.push(cmd);
        return stub?.(cmd, ...rest);
      });
      convertSheets.mockImplementation(async () => {
        order.push('convert');
        return { converted: 0, kept: [], failed: [] };
      });
      const load = jest.spyOn(loadedSystems, 'loadInstalledSystems').mockImplementation(async () => {
        order.push('load');
        return { held: [], leftOut: [] };
      });
      try {
        expect((await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT }))).status).toBe(200);
      } finally {
        load.mockRestore();
      }
      expect(order).toEqual(['pg_dump', 'psql', MIGRATE, 'convert', 'load']);
    });

    it('are all forgotten once the database is replaced, so none of the old database answers when the migration run fails', async () => {
      await installPackage(KEPT);
      stubTools({ cmd: MIGRATE, stderr: 'Error: P1001' });

      const res = await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT }));

      expect(res.status).toBe(500);
      // Closed until the restart the answer asks for.
      expect(systemIsHeld(KEPT)).toBe(false);
    });

    it('stay as they were when the load of the backup fails: the database is unchanged', async () => {
      await installPackage(KEPT);
      stubTools({ cmd: 'psql', stderr: 'ERROR:  syntax error' });

      const res = await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT }));

      expect(res.status).toBe(500);
      expect(systemEntry(KEPT).kind).toBe('package');
    });

    it('answer Restore Incomplete when they cannot be loaded, and log the restore', async () => {
      await installPackage(KEPT);
      stubTools();
      const load = jest.spyOn(loadedSystems, 'loadInstalledSystems').mockRejectedValue(new Error('the database is away'));
      const startedAt = new Date();
      let res;
      try {
        res = await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT }));
      } finally {
        load.mockRestore();
      }

      expect(res.status).toBe(500);
      expect(res.body.error).toBe('Restore Incomplete');
      expect(res.body.message).toMatch(/installed game systems/);
      expect(res.body.message).toMatch(/restart the backend/i);
      expect(res.body.message).toMatch(/saved as backup-/);
      expect(systemIsHeld(KEPT)).toBe(false);
      const logged = await prisma.systemLog.findMany({
        where: { userId: adminId, message: 'Restored instance from backup', createdAt: { gte: startedAt } },
      });
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatchObject({ level: 'WARNING', context: expect.objectContaining({ gameSystemsNotLoaded: true }) });
    });
  });

  it('converts no sheet when the migration run fails', async () => {
    stubTools({ cmd: MIGRATE, stderr: 'Error: P1001' });
    const res = await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT }));
    expect(res.status).toBe(500);
    expect(convertSheets).not.toHaveBeenCalled();
  });

  it('ends every live connection when the database is replaced', async () => {
    // The restored database holds whatever accounts and memberships the
    // backup had, and no session at all; a socket that stayed open would keep
    // acting on the cached identity and role it had before.
    const ws = await createWsTestServer();
    try {
      const cookie = await ws.loginAs(userId);
      const client = await ws.connectClient(cookie);
      const told = waitForEvent<{ reason: string; message: string }>(client, 'campaign.access.revoked');
      const dropped = new Promise<string>((resolve) => client.on('disconnect', (reason: string) => resolve(reason)));
      const calls = stubTools();
      const zip = await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT });

      const res = await restore(admin, zip);

      expect(res.status).toBe(200);
      expect(calls.map((c) => c.cmd)).toEqual(['pg_dump', 'psql', MIGRATE]);
      expect(await told).toMatchObject({ reason: 'signed-out', message: 'The instance is being restored from a backup. Sign in again once it has finished.' });
      expect(await dropped).toBe('io server disconnect');
    } finally {
      await ws.close();
    }
  });

  it('still ends every live connection and forgets combat when the migration run fails after the load', async () => {
    // The load has committed by then, so the database is the backup's whether
    // or not the migrations succeed, and a socket left open would keep the
    // identity and role it cached from the database that was replaced.
    const ws = await createWsTestServer();
    const campaignId = `restore-combat-${Date.now()}`;
    setCombatState(campaignId, { active: true, round: 3, currentTokenId: null, combatants: [] });
    try {
      const cookie = await ws.loginAs(userId);
      const client = await ws.connectClient(cookie);
      const told = waitForEvent<{ reason: string; message: string }>(client, 'campaign.access.revoked');
      const dropped = new Promise<string>((resolve) => client.on('disconnect', (reason: string) => resolve(reason)));
      const calls = stubTools({ cmd: MIGRATE, stderr: 'Error: P1001' });
      const zip = await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT });

      const res = await restore(admin, zip);

      expect(res.status).toBe(500);
      expect(res.body.error).toBe('Restore Incomplete');
      expect(res.body.message).toMatch(/restart/i);
      expect(calls.map((c) => c.cmd)).toEqual(['pg_dump', 'psql', MIGRATE]);
      expect(await told).toMatchObject({ reason: 'signed-out', message: 'The instance is being restored from a backup. Sign in again once it has finished.' });
      expect(await dropped).toBe('io server disconnect');
      expect(getCombatState(campaignId).active).toBe(false);
    } finally {
      clearCombatState(campaignId);
      await ws.close();
    }
  });

  it('unpacks the backup and writes the file psql loads where no other account can read them, and removes both', async () => {
    await withSharedTmp(async (tmp) => {
      const calls = stubTools();
      const zip = await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT });

      const res = await restore(admin, zip);

      expect(res.status).toBe(200);
      const loaded = calls.find((c) => c.cmd === 'psql')?.file;
      expect(loaded).toBeDefined();
      expect(path.dirname(loaded!.dir)).toBe(tmp);
      expect(loaded!.beside).toEqual(expect.arrayContaining(['database.sql', 'restore.sql']));
      expectModeBits(loaded!.dirMode, 0o077, 0);
      expectModeBits(loaded!.mode, 0o077, 0);
      const dumped = calls.find((c) => c.cmd === 'pg_dump')?.file;
      expectModeBits(dumped!.dirMode, 0o077, 0);
      expect(await leftIn(tmp)).toEqual([]);
    });
  });

  it('removes the unpacked backup when it is refused', async () => {
    await withSharedTmp(async (tmp) => {
      stubTools();
      const res = await restore(admin, await backupZip({ 'database.sql': '' }));

      expect(res.status).toBe(400);
      expect(await leftIn(tmp)).toEqual([]);
    });
  });

  it('refuses anyone who is not a platform administrator', async () => {
    const calls = stubTools();
    const zip = await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT });

    const res = await restore(user, zip);

    expect(res.status).toBe(403);
    expect(calls).toEqual([]);
  });
});

// One restore at a time, and nothing else touches the database while it is
// replaced. Two restores at once each loaded their dump in turn and copied
// their uploads over each other's; live connections stayed open while psql
// replaced the schema, so a token moved during the load was written over the
// restored rows; and a refused file answered 500 "An unexpected error
// occurred" with no reason.
describe('while a restore runs', () => {
  // Held while it writes its safety copy, before the database is replaced.
  it('refuses a second restore with 409, and the first finishes', async () => {
    stubTools();
    const safetyCopy = holdTool('pg_dump');
    const zip = await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT });
    const first = restore(admin, zip).then((res) => res);
    let second: request.Response | undefined;
    try {
      await safetyCopy.reached;
      second = await restore(admin, zip);
    } finally {
      safetyCopy.release();
    }
    expect((await first).status).toBe(200);
    expect(second?.status).toBe(409);
    expect(second?.body.message).toMatch(/already running/);
  });

  it('refuses to make a backup with 409', async () => {
    stubTools();
    const safetyCopy = holdTool('pg_dump');
    const restoring = restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT })).then((res) => res);
    let backup: request.Response | undefined;
    try {
      await safetyCopy.reached;
      backup = await admin.post('/api/admin/backups');
    } finally {
      safetyCopy.release();
    }
    expect((await restoring).status).toBe(200);
    expect(backup?.status).toBe(409);
    expect(backup?.body.message).toMatch(/restore/i);
  });

  interface Asker { id: string; email: string; agent: ReturnType<typeof request.agent> }

  /** An administrator made for one test, signed in where the server keeps sign-ins. */
  async function withAsker<T>(run: (asker: Asker) => Promise<T>): Promise<T> {
    const { id, email } = await createTestUser({ displayName: 'Keeper', role: PlatformRole.ADMIN });
    try {
      return await run({ id, email, agent: await login(email, servedApp) });
    } finally {
      await destroyUserLoginSessions(id);
      await cleanupUsers([id]);
    }
  }

  /**
   * Restore a backup as an administrator made for it, who has `meanwhile` done to them as the safety copy is
   * written, and `afterwards` once it was answered: nothing is replaced and nobody disconnected, the safety copy
   * is all that is left of it, and the next restore goes through. What was answered, with its Retry-After.
   */
  const replacingNothing = (
    meanwhile: (asker: Asker) => Promise<unknown>, afterwards: () => Promise<unknown> = () => Promise.resolve(),
  ): Promise<{ status: number; body: unknown; again?: string }> => withAsker(async (asker) => {
    const ended = jest.spyOn(liveTable, 'endEveryLiveSocket');
    const map = 'maps/global/keep.png';
    await writeFiles(UPLOAD_DIR, { [map]: 'the picture there is' });
    const uploads = await filesIn(UPLOAD_DIR);
    const backups = await fs.readdir(BACKUP_DIR).catch((): string[] => []);
    try {
      const { status, body, headers } = await withSharedTmp(async (tmp) => {
        const calls = stubTools();
        const safetyCopy = holdTool('pg_dump');
        const zip = await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT, [`uploads/${map}`]: 'the picture in the backup' });
        const answer = restore(asker.agent, zip).then((res) => res);
        await safetyCopy.reached;
        await meanwhile(asker).finally(safetyCopy.release);

        const answered = await answer.finally(afterwards);
        expect(calls.map((c) => c.cmd)).toEqual(['pg_dump']);
        expect(await leftIn(tmp)).toEqual([]);
        return answered;
      });
      expect(ended).not.toHaveBeenCalled();
      expect([restoreRunning(), databaseBeingReplaced()]).toEqual([false, false]);
      expect(await filesIn(UPLOAD_DIR)).toEqual(uploads);
      expect((await fs.readdir(BACKUP_DIR)).filter((f) => !backups.includes(f))).toEqual([expect.stringMatching(/^backup-/)]);
      // The next restore is an administrator's, and is not held off by this one.
      stubTools();
      expect((await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT }))).status).toBe(200);
      return { status, body: body as unknown, again: (headers as Record<string, string | undefined>)['retry-after'] };
    } finally {
      ended.mockRestore();
      await fs.rm(path.join(UPLOAD_DIR, map), { force: true });
    }
  });

  it('replaces nothing for one who is no administrator once the backup is unpacked and the safety copy made', async () => {
    const answer = await replacingNothing(({ id }) => prisma.user.update({ where: { id }, data: { platformRole: PlatformRole.USER } }));
    expect(answer).toEqual({ status: 403, body: { error: 'Forbidden', message: NOT_RESTORED.role } });
  });

  it('replaces nothing where someone has the account of whoever asked for longer than the restore waits', async () => {
    const limit = jest.replaceProperty(WAITING_TRANSACTION, 'timeout', 400);
    let hold: RowsTaken | undefined;
    try {
      const answer = await replacingNothing(async ({ id }) => {
        hold = takeRows(prisma, (tx) => tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`);
        await hold.taken();
      }, async () => { await hold?.letGo(); });
      expect(answer).toEqual({ status: 503, body: { error: 'Service Unavailable', message: NOT_RESTORED.roleUnread }, again: '5' });
    } finally {
      limit.restore();
      await hold?.letGo();
    }
  });

  const NEW_PASSWORD = { currentPassword: TEST_PASSWORD, newPassword: 'An0ther-Str0ng-Passw0rd!' };
  const ENDINGS: [how: string, end: (asker: Asker) => Promise<request.Response>][] = [
    ['a new password was set in another browser', async ({ email }) => (await login(email, servedApp)).post('/api/auth/change-password').send(NEW_PASSWORD)],
    ['its owner signed out', ({ agent }) => agent.post('/api/auth/logout').then((res) => res)],
    ['the sign-in went past the longest one lasts', async ({ id, agent }) => {
      const answer = await agent.get('/api/auth/me').then((res) => res);
      const made = Date.now() - rememberMeMaxAge - 1000;
      await prisma.$executeRaw`UPDATE session SET sess = jsonb_set(sess::jsonb, '{signedInAt}', to_jsonb(${made}::float8))::json WHERE sess->>'userId' = ${id}`;
      return answer;
    }],
  ];

  it.each(ENDINGS)('replaces nothing where %s once the backup had been sent', async (_how, end) => {
    const answer = await replacingNothing(async (asker) => { expect((await end(asker)).status).toBe(200); });
    expect(answer).toEqual({ status: 401, body: { error: 'Unauthorized', code: 'NOT_SIGNED_IN', message: NOT_RESTORED.signIn } });
  });

  it('replaces nothing where the server cannot read whether whoever asked still is signed in', async () => {
    const { store } = sessionConfig;
    if (!store) throw new Error('The server names no session store');
    let unread: jest.SpyInstance | undefined;
    const answer = await replacingNothing(async () => {
      unread = jest.spyOn(store, 'get').mockImplementation((_sid, done) => { done(new Error('Connection lost')); });
    }, async () => { unread?.mockRestore(); });
    expect(answer).toEqual({ status: 503, body: { error: 'Service Unavailable', message: NOT_RESTORED.signInUnread }, again: '5' });
  });

  it('replaces nothing where the server does not hear in time whether whoever asked still is signed in', async () => {
    const { store } = sessionConfig;
    if (!store) throw new Error('The server names no session store');
    const read = store.get.bind(store);
    let undo: { restore: () => void }[] = [];
    const answer = await replacingNothing(async () => {
      const slow = jest.spyOn(store, 'get').mockImplementation((sid, done) => { setTimeout(() => { read(sid, done); }, 1_000); });
      // The restore's own time would run out before the store answers.
      undo = [
        { restore: () => { slow.mockRestore(); } },
        jest.replaceProperty(sessions.SIGN_IN_ASKED, 'atMostMs', 100),
        jest.replaceProperty(WAITING_TRANSACTION, 'timeout', 400),
        jest.replaceProperty(WAITING_TRANSACTION, 'workMs', 400),
      ];
    }, async () => { for (const each of undo) each.restore(); });
    expect(answer).toEqual({ status: 503, body: { error: 'Service Unavailable', message: NOT_RESTORED.signInUnread }, again: '5' });
  });

  it('goes through for one who set a new password in the same browser meanwhile', () => withAsker(async ({ agent }) => {
    const calls = stubTools();
    const safetyCopy = holdTool('pg_dump');
    const answer = restore(agent, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT })).then((res) => res);
    await safetyCopy.reached;
    const changed = await agent.post('/api/auth/change-password').send(NEW_PASSWORD).then((res) => res).finally(safetyCopy.release);

    expect([changed.status, (await answer).status]).toEqual([200, 200]);
    expect(calls.map((c) => c.cmd)).toEqual(['pg_dump', 'psql', MIGRATE]);
  }));

  // An upload alone may take as long as a sign-in lasts with no other request.
  it('goes through for one whose sign-in would have run out while the backup was sent, and renews no other of theirs', () => withAsker(async ({ id, email, agent }) => {
    await login(email, servedApp);
    const minutesLeft = async () => {
      const rows = await prisma.$queryRaw<{ left: number }[]>`SELECT (EXTRACT(EPOCH FROM expire - LOCALTIMESTAMP) / 60)::float8 AS "left" FROM session WHERE sess->>'userId' = ${id} ORDER BY expire`;
      return rows.map(({ left }) => left);
    };
    await prisma.$executeRaw`UPDATE session SET expire = LOCALTIMESTAMP + interval '1 minute' WHERE sess->>'userId' = ${id}`;
    stubTools();
    const safetyCopy = holdTool('pg_dump');
    const answer = restore(agent, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT })).then((res) => res);
    await safetyCopy.reached;
    const [other, its, ...more] = await minutesLeft().finally(safetyCopy.release);

    expect(other).toBeLessThan(1);
    expect(its).toBeGreaterThan(50);
    expect(more).toEqual([]);
    expect((await answer).status).toBe(200);
  }));

  it('brings back no sign-in that was ended by renewing it', () => withAsker(async ({ id, agent }) => {
    const { store } = sessionConfig;
    if (!store?.touch) throw new Error('The server names no session store that renews');
    const touch = store.touch.bind(store);
    const { keepSignInFromRunningOut } = signInOfRequest;
    let renewAgain = (): Promise<unknown> => Promise.reject(new Error('No restore was asked for'));
    const kept = jest.spyOn(signInOfRequest, 'keepSignInFromRunningOut').mockImplementationOnce((req) => {
      renewAgain = () => new Promise((renewed) => {
        jest.spyOn(store, 'touch').mockImplementationOnce((sid, sess) => { touch(sid, sess, () => { renewed(sid); }); });
        keepSignInFromRunningOut(req)();
      });
      return keepSignInFromRunningOut(req);
    });
    stubTools();
    const safetyCopy = holdTool('pg_dump');
    try {
      const answer = restore(agent, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT })).then((res) => res);
      await safetyCopy.reached;
      expect((await agent.post('/api/auth/logout')).status).toBe(200);
      await renewAgain();
      expect(await prisma.$queryRaw`SELECT sid FROM session WHERE sess->>'userId' = ${id}`).toEqual([]);
      safetyCopy.release();
      expect((await answer).status).toBe(401);
    } finally {
      safetyCopy.release();
      kept.mockRestore();
      jest.mocked(store.touch).mockRestore?.();
    }
  }));

  it('answers requests again where the restore fails after they were turned away and before anything was replaced', async () => {
    const { startReplacingDatabase } = restoreState;
    const turnedAway: boolean[] = [];
    const begin = jest.spyOn(restoreState, 'startReplacingDatabase').mockImplementationOnce(() => {
      startReplacingDatabase();
      turnedAway.push(databaseBeingReplaced());
      throw new Error('the connection has gone');
    });
    try {
      const { status, body } = await replacingNothing(() => Promise.resolve());
      expect({ status, turnedAway }).toEqual({ status: 500, turnedAway: [true] });
      expect(body).toEqual({ error: 'Restore Failed', message: expect.stringContaining('nothing was restored') });
      expect((await user.get('/api/auth/me')).status).toBe(200);
    } finally {
      begin.mockRestore();
    }
  });

  /** The start of a restore's request by whoever has the sign-in `cookie`, as Set-Cookie gave it. */
  const partOfABackup = (cookie: string): string => [
    'POST /api/admin/backups/restore HTTP/1.1', 'Host: 127.0.0.1', `Cookie: ${cookie.split(';')[0]}`, 'Content-Length: 5000',
    'Content-Type: multipart/form-data; boundary=edge', '', '--edge',
    'Content-Disposition: form-data; name="backup"; filename="backup.zip"', 'Content-Type: application/zip', '', 'PK',
  ].join('\r\n');

  /**
   * Ask for a restore over a connection of its own and hang up part way through the backup, while the server
   * is reading the sign-in; the server goes on with it once it knows the caller has gone.
   */
  async function hangUpWhileTheSignInIsRead(cookie: string): Promise<void> {
    const { store } = sessionConfig;
    if (!store) throw new Error('The server names no session store');
    const read = store.get.bind(store);
    let goOn = () => {};
    const reading = new Promise<void>((arrived) => {
      jest.spyOn(store, 'get').mockImplementationOnce((sid, done) => { goOn = () => read(sid, done); arrived(); });
    });
    const server = http.createServer(servedApp);
    try {
      await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
      const gone = new Promise<void>((resolve) => { server.once('connection', (socket) => { socket.once('close', () => { resolve(); }); }); });
      const caller = net.connect((server.address() as net.AddressInfo).port, '127.0.0.1');
      caller.write(partOfABackup(cookie));
      await reading;
      caller.destroy();
      await gone;
      goOn();
      // As long as the guards, which ask the database once, may need to let it on.
      for (let tries = 0; tries < 30 && !restoreRunning(); tries++) await new Promise((resolve) => setTimeout(resolve, 10));
    } finally {
      jest.mocked(store.get).mockRestore();
      server.close();
    }
  }

  it('does not hold off the next one for a caller who had hung up before it began', () => withAsker(async ({ email }) => {
    const signedIn = await request(servedApp).post('/api/auth/login').send({ email, password: TEST_PASSWORD });
    const [cookie] = signedIn.get('Set-Cookie') ?? [];
    stubTools();
    try {
      await hangUpWhileTheSignInIsRead(cookie);
      expect(restoreRunning()).toBe(false);
      expect((await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT }))).status).toBe(200);
    } finally {
      restoreState.endRestore();
    }
  }));

  /** Send part of a backup, and hang up once the restore has begun. */
  async function hangUpWhileTheBackupIsSent(): Promise<void> {
    const server = http.createServer(app);
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    try {
      const { email } = await prisma.user.findUniqueOrThrow({ where: { id: adminId }, select: { email: true } });
      const [cookie] = (await request(app).post('/api/auth/login').send({ email, password: TEST_PASSWORD })).get('Set-Cookie') ?? [];
      const gone = new Promise<void>((resolve) => { server.once('connection', (socket) => { socket.once('close', () => { resolve(); }); }); });
      const caller = net.connect((server.address() as net.AddressInfo).port, '127.0.0.1');
      caller.write(partOfABackup(cookie));
      for (let tries = 0; tries < 100 && !restoreRunning(); tries++) await new Promise((resolve) => setTimeout(resolve, 10));
      expect(restoreRunning()).toBe(true);
      caller.destroy();
      await gone;
    } finally {
      server.close();
    }
  }

  const goodZip = () => backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT });
  const EXITS: [how: string, status: number | undefined, run: () => Promise<request.Response | void>][] = [
    ['it is done', 200, async () => restore(admin, await goodZip())],
    ['no file was sent', 400, () => admin.post('/api/admin/backups/restore').then((res) => res)],
    ['the upload is refused', 400, () => admin.post('/api/admin/backups/restore').attach('backup', Buffer.from('text'), 'backup.txt').then((res) => res)],
    ['the archive is refused', 400, () => restore(admin, Buffer.from('not a zip')).then((res) => res)],
    ['the safety copy cannot be made', 500, async () => { stubTools({ cmd: 'pg_dump', stderr: 'no connection' }); return restore(admin, await goodZip()); }],
    ['whoever asked is refused before anything is replaced', 503, async () => {
      const asked = jest.spyOn(sessions, 'storedSession').mockRejectedValueOnce(new Error('The store is away'));
      try { return await restore(admin, await goodZip()); } finally { asked.mockRestore(); }
    }],
    ['the load fails', 500, async () => { stubTools({ cmd: 'psql', stderr: 'ERROR: syntax error' }); return restore(admin, await goodZip()); }],
    ['the migrations fail', 500, async () => { stubTools({ cmd: MIGRATE, stderr: 'P3009' }); return restore(admin, await goodZip()); }],
    ['the caller hangs up while the backup is sent', undefined, hangUpWhileTheBackupIsSent],
  ];

  it.each(EXITS)('stops renewing the sign-in it was asked with once %s', async (_how, status, run) => {
    const { keepSignInFromRunningOut } = signInOfRequest;
    const stops: jest.Mock[] = [];
    const kept = jest.spyOn(signInOfRequest, 'keepSignInFromRunningOut').mockImplementation((req) => {
      const stop = jest.fn(keepSignInFromRunningOut(req));
      stops.push(stop);
      return stop;
    });
    try {
      stubTools();
      const answered = await run();
      expect(answered?.status).toBe(status);
      for (let tries = 0; tries < 50 && stops[0]?.mock.calls.length === 0; tries++) await new Promise((resolve) => setTimeout(resolve, 10));
      expect(stops.map((stop) => stop.mock.calls.length)).toEqual([1]);
    } finally {
      kept.mockRestore();
    }
  });

  it('says every refusal at this point replaced nothing and kept the safety copy', () => {
    for (const message of Object.values(NOT_RESTORED)) {
      expect(message).toMatch(/nothing was restored\./);
      expect(message).toMatch(/The backup of the current database that was made first is kept in the backup list\.$/);
    }
  });

  it('says the database was replaced where something unexpected stops the restore after that', async () => {
    const calls = stubTools();
    const forget = jest.spyOn(combatState, 'clearAllState').mockImplementationOnce(() => { throw new Error('out of memory'); });
    try {
      const res = await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT }));
      expect(calls.map((c) => c.cmd)).toEqual(['pg_dump', 'psql']);
      expect(res.status).toBe(500);
      expect(res.body).toEqual({ error: 'Restore Incomplete', message: expect.stringMatching(/^The database was replaced, but .*docker compose restart backend/) });
      const { message } = res.body as { message: string };
      expect(message).toContain(API_KEYS_AFTER_RESTORE);
      expect(message).toMatch(/The database as it was before is saved as backup-\S+\.zip in the backup list\.$/);
      expect([restoreRunning(), databaseBeingReplaced()]).toEqual([false, false]);
    } finally {
      forget.mockRestore();
    }
  });

  it('ends live connections before the database is replaced, and refuses new ones until it is done', async () => {
    const ws = await createWsTestServer();
    try {
      const cookie = await ws.loginAs(userId);
      const client = await ws.connectClient(cookie);
      let dropped = false;
      client.on('disconnect', () => { dropped = true; });
      stubTools();
      const psql = holdTool('psql');
      const restoring = restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT })).then((res) => res);
      try {
        await psql.reached;
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(dropped).toBe(true);

        const late = await ws.attempt(cookie);
        expect(late.isIn).toBe(false);
        expect(late.message).toMatch(/being restored/);

        const api = await user.get('/api/auth/me');
        expect(api.status).toBe(503);
        expect(api.body.message).toMatch(/being restored/);
        // A second restore asked for now is refused the same way.
        expect((await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT }))).status).toBe(503);
      } finally {
        psql.release();
      }
      expect((await restoring).status).toBe(200);
      expect((await user.get('/api/auth/me')).status).not.toBe(503);
    } finally {
      await ws.close();
    }
  });
});

describe('a refused restore', () => {
  it('says a file whose name does not end in .zip is not taken, with 400', async () => {
    const calls = stubTools();
    const res = await admin.post('/api/admin/backups/restore').attach('backup', Buffer.from('not a backup'), 'backup.txt');

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/\.zip/);
    expect(res.body.message).toMatch(/Nothing was changed/);
    expect(calls).toEqual([]);
  });

  it('says a file named .zip that is not one is not a ZIP archive, with 400', async () => {
    const calls = stubTools();
    const res = await restore(admin, Buffer.from('plain text pretending to be a zip'));

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Invalid Backup');
    expect(res.body.message).toMatch(/not a ZIP archive/);
    expect(res.body.message).toMatch(/Nothing was changed/);
    expect(calls).toEqual([]);
  });

  it('says an archive that unpacks past the limit is too large, with 413', async () => {
    const calls = stubTools();
    const limit = jest.spyOn(archive, 'extractArchiveSafely').mockRejectedValueOnce(
      new archive.ArchiveLimitError('The archive unpacks to more than the 10 GiB a backup may hold.', 'total')
    );
    try {
      const res = await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT }));

      expect(res.status).toBe(413);
      expect(res.body.message).toMatch(/10 GiB/);
      expect(res.body.message).toMatch(/Nothing was changed/);
      expect(calls).toEqual([]);
    } finally {
      limit.mockRestore();
    }
  });

  it('says a backup with an entry that leaves its folder is not taken, with 400', async () => {
    const calls = stubTools();
    const file = path.join(SCRATCH, 'slip.zip');
    await fs.writeFile(file, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT, 'uploads/xx/evil.png': 'escaped' }));
    renameEntry(file, 'uploads/xx/evil.png', 'uploads/../evil.png');
    try {
      const res = await restore(admin, await fs.readFile(file));

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Invalid Backup');
      expect(res.body.message).toBe('The archive has an unsafe file path, which a backup never has: uploads/../evil.png Nothing was changed.');
      expect(calls).toEqual([]);
      expect(fsSync.existsSync(path.join(UPLOAD_DIR, '..', 'evil.png'))).toBe(false);
    } finally {
      await fs.rm(file, { force: true });
    }
  });

  // An entry the restore could not write ended the backend.
  it.each([
    ['a file where an earlier entry made a folder', { 'uploads/x/y': 'a', 'uploads/x': 'b' }, 'uploads/x'],
    ['a folder where an earlier entry made a file', { 'uploads/x': 'a', 'uploads/x/y': 'b' }, 'uploads/x/y'],
    ['a name longer than a folder can hold', { [`uploads/${'b'.repeat(300)}`]: 'a' }, `uploads/${'b'.repeat(300)}`],
    ['a folder deeper inside an earlier file', { 'uploads/x': 'a', 'uploads/x/y/z': 'b' }, 'uploads/x/y/z'],
    ['a folder name longer than a folder can hold', { [`uploads/${'b'.repeat(300)}/f`]: 'a' }, `uploads/${'b'.repeat(300)}/f`],
  ])('says a backup with %s is not taken, with 400, and changes nothing', async (_label, files, refusedName) => {
    const calls = stubTools();
    await fs.rm(UPLOAD_DIR, { recursive: true, force: true });
    await writeFiles(UPLOAD_DIR, { 'maps/global/cellar.png': 'a map' });
    try {
      const res = await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT, ...files }));
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        error: 'Invalid Backup',
        message: `The archive is damaged, or holds a file name that cannot be written: ${refusedName} Nothing was changed.`,
      });
      expect(calls).toEqual([]);
      expect(await filesIn(UPLOAD_DIR)).toEqual({ 'maps/global/cellar.png': Buffer.from('a map') });
    } finally {
      await fs.rm(UPLOAD_DIR, { recursive: true, force: true });
      await fs.mkdir(UPLOAD_DIR, { recursive: true });
    }
  });

  // The file system takes no name with a NUL in it, and the restore answered 500.
  it('says a backup with a NUL character in a name is not taken, with 400', async () => {
    const calls = stubTools();
    const res = await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT, 'uploads/a\0b.png': 'a' }));

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: 'Invalid Backup',
      message: 'The archive has an unsafe file path, which a backup never has: uploads/a\0b.png Nothing was changed.',
    });
    expect(calls).toEqual([]);
  });

  it('can be followed by another restore', async () => {
    stubTools();
    expect((await restore(admin, Buffer.from('not a zip'))).status).toBe(400);
    expect((await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT }))).status).toBe(200);
  });
});

// An uploaded backup waits in the backups folder while it is restored, and
// was removed only when the request ended, so a backend stopped mid-restore
// left it there for good.
describe('an uploaded backup a stopped backend left behind', () => {
  it('is removed when the backups are listed', async () => {
    const left = path.join(BACKUP_DIR, 'restore-temp-1759999999999.zip');
    await fs.mkdir(BACKUP_DIR, { recursive: true });
    await fs.writeFile(left, 'an upload nobody finished restoring');

    expect((await admin.get('/api/admin/backups')).status).toBe(200);

    await expect(fs.access(left)).rejects.toThrow();
  });

  it('is removed when the backend starts', async () => {
    const left = path.join(BACKUP_DIR, 'restore-temp-0b0e6c1e-6f3a-4a59-9d45-2d1f0d3c1a77.zip');
    const kept = path.join(BACKUP_DIR, 'backup-2026-01-01T00-00-00.zip');
    await fs.mkdir(BACKUP_DIR, { recursive: true });
    await fs.writeFile(left, 'an upload nobody finished restoring');
    await fs.writeFile(kept, 'a finished backup');

    await removeLeftoverRestoreUploads(BACKUP_DIR);

    await expect(fs.access(left)).rejects.toThrow();
    await expect(fs.access(kept)).resolves.toBeUndefined();
    await fs.rm(kept, { force: true });
  });
});

it('backups with the same time are listed by name, the last one first', async () => {
  const at = new Date('2026-01-02T00:00:00Z');
  const names = [3, 2, 1].map((hour) => `backup-2026-01-02T0${hour}-00-00.zip`);
  await fs.mkdir(BACKUP_DIR, { recursive: true });
  try {
    for (const name of names) {
      await fs.writeFile(path.join(BACKUP_DIR, name), 'a finished backup');
      await fs.utimes(path.join(BACKUP_DIR, name), at, at);
    }
    const { backups } = (await admin.get('/api/admin/backups')).body as { backups: { filename: string }[] };
    expect(backups.map(({ filename }) => filename).filter((name) => names.includes(name))).toEqual(names);
  } finally {
    for (const name of names) await fs.rm(path.join(BACKUP_DIR, name), { force: true });
  }
});

describe('POST /api/admin/backups', () => {
  /** Every backup in a test is asked for in the same second. */
  let clock: jest.SpyInstance;

  beforeAll(async () => {
    await fs.mkdir(UPLOAD_DIR, { recursive: true });
  });

  beforeEach(() => {
    // Only the present moment, which is what names a backup. The session
    // cookie's expiry, an hour on, is stored through toISOString too, and
    // fixed in the past it would end the admin's sign-in.
    const real = Date.prototype.toISOString;
    clock = jest.spyOn(Date.prototype, 'toISOString').mockImplementation(function (this: Date) {
      return Math.abs(this.getTime() - Date.now()) < 1000 ? '2026-09-27T14:43:06.000Z' : real.call(this);
    });
  });

  afterEach(() => {
    clock.mockRestore();
  });

  it.each([
    ['is no administrator any more', { status: 403, body: { error: 'Forbidden', message: NOT_AN_ADMIN_MESSAGE } }, ({ id }: { id: string }) => prisma.user.update({ where: { id }, data: { platformRole: PlatformRole.USER } })],
    ['has signed out', NOT_SIGNED_IN, ({ signOut }: { signOut: () => Promise<void> }) => signOut()],
  ])('names no backup to one who %s once it is made', async (_what, answer, meanwhile) => {
    // An account made in the past would have had to set up two-factor sign-in by now.
    clock.mockRestore();
    const again = jest.replaceProperty(sessions.SIGN_IN_ASKED, 'againAfterMs', 0);
    const { id, email } = await createTestUser({ role: 'ADMIN' });
    const asker = await signedIn(app, email);
    stubTools();
    const dump = holdTool('pg_dump');
    const before = await fs.readdir(BACKUP_DIR).catch((): string[] => []);
    try {
      const making = asker.agent.post('/api/admin/backups').then((res) => res);
      await dump.reached;
      await meanwhile({ id, signOut: asker.signOut }).finally(dump.release);
      const { status, body } = await making;
      expect({ status, body: body as unknown }).toEqual(answer);
      expect((await fs.readdir(BACKUP_DIR)).filter((name) => !before.includes(name))).toEqual([expect.stringMatching(/^backup-.*\.zip$/)]);
    } finally {
      dump.release();
      again.restore();
      await cleanupUsers([id]);
    }
  });

  // A backup's file used to exist under its name from the moment the name was
  // taken: empty while pg_dump ran, part-written while it was zipped. A
  // backend stopped in between left that file behind, listed and downloadable
  // as a finished backup. It is now written under a name the list never
  // shows, and renamed once it is complete.
  it('writes a backup under a name no backup has until it is complete', async () => {
    stubTools();
    const stub = execFileMock.getMockImplementation();
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    let started = () => {};
    const dumping = new Promise<void>((resolve) => { started = resolve; });
    execFileMock.mockImplementation((cmd: string, ...rest: unknown[]) => {
      if (cmd !== 'pg_dump') return stub?.(cmd, ...rest);
      started();
      void held.then(() => stub?.(cmd, ...rest));
    });
    const named = (files: string[]) => files.filter((f) => /^backup-.*\.zip$/.test(f));
    const before = named(await fs.readdir(BACKUP_DIR).catch(() => []));
    const making = admin.post('/api/admin/backups').then((res) => res);
    try {
      await dumping;
      expect(named(await fs.readdir(BACKUP_DIR))).toEqual(before);
      const listed = (await admin.get('/api/admin/backups')).body.backups.map((b: { filename: string }) => b.filename);
      expect(listed.sort()).toEqual([...before].sort());
    } finally {
      release();
    }
    const made = await making;
    expect(made.status).toBe(201);
    // Well within what the restore takes, so no warning.
    expect(made.body.warning).toBeUndefined();
    const name = made.body.filename;
    expect(named(await fs.readdir(BACKUP_DIR))).toContain(name);
    expect((await fs.readdir(BACKUP_DIR)).filter((f) => f.endsWith('.partial'))).toEqual([]);
    const after = (await admin.get('/api/admin/backups')).body.backups.map((b: { filename: string }) => b.filename);
    expect(after).toContain(name);
    // The next case counts on having this second's name to itself.
    await fs.rm(path.join(BACKUP_DIR, name), { force: true });
  });

  it('removes what a backup the backend was stopped partway through left behind', async () => {
    const left = path.join(BACKUP_DIR, 'backup-2026-01-02T03-04-05.zip.partial');
    await fs.writeFile(left, 'half an archive');
    const listed = (await admin.get('/api/admin/backups')).body.backups.map((b: { filename: string }) => b.filename);
    expect(listed).not.toContain('backup-2026-01-02T03-04-05.zip');
    await expect(fs.access(left)).rejects.toThrow();
  });

  it('gives two backups made in the same second different names, and keeps the first as it was', async () => {
    stubTools();
    const first = await admin.post('/api/admin/backups');
    expect(first.status).toBe(201);
    const firstFile = path.join(BACKUP_DIR, first.body.filename);
    // A mark on the first file: a second backup that reused its name would wipe it.
    await fs.appendFile(firstFile, 'kept');
    const marked = (await fs.stat(firstFile)).size;

    const second = await admin.post('/api/admin/backups');
    expect(second.status).toBe(201);

    expect(first.body.filename).toBe('backup-2026-09-27T14-43-06.zip');
    expect(second.body.filename).toBe('backup-2026-09-27T14-43-06-2.zip');
    expect((await fs.stat(firstFile)).size).toBe(marked);
    const names = (await admin.get('/api/admin/backups')).body.backups.map((b: { filename: string }) => b.filename);
    expect(names).toEqual(expect.arrayContaining([first.body.filename, second.body.filename]));
    await expectFileMode(path.join(BACKUP_DIR, second.body.filename), 0o777, 0o600);
  });

  it('has pg_dump write into a folder no other account can open, and leaves nothing behind', async () => {
    await withSharedTmp(async (tmp) => {
      const calls = stubTools();

      const res = await admin.post('/api/admin/backups');

      expect(res.status).toBe(201);
      const dumped = calls.find((c) => c.cmd === 'pg_dump')?.file;
      expect(dumped).toBeDefined();
      expect(path.dirname(dumped!.dir)).toBe(tmp);
      expectModeBits(dumped!.dirMode, 0o077, 0);
      expect(await fs.readdir(tmp)).toEqual([]);
    });
  });

  it('removes the dump and its folder when pg_dump fails', async () => {
    await withSharedTmp(async (tmp) => {
      const calls = stubTools({ cmd: 'pg_dump', stderr: 'pg_dump: error: connection failed' });

      const res = await admin.post('/api/admin/backups');

      expect(res.status).toBe(500);
      expect(res.body.error).toBe('Backup Failed');
      expectModeBits(calls.find((c) => c.cmd === 'pg_dump')?.file?.dirMode, 0o777, 0o700);
      expect(await fs.readdir(tmp)).toEqual([]);
    });
  });

  it("names a restore's safety copy apart from a backup made in the same second, and leaves that backup alone", async () => {
    stubTools();
    const made = await admin.post('/api/admin/backups');
    expect(made.status).toBe(201);
    const madeFile = path.join(BACKUP_DIR, made.body.filename);
    await fs.appendFile(madeFile, 'kept');
    const marked = (await fs.stat(madeFile)).size;

    const res = await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT }));
    expect(res.status).toBe(200);

    expect(res.body.safetyBackup).not.toBe(made.body.filename);
    expect((await fs.stat(madeFile)).size).toBe(marked);
    const names = (await admin.get('/api/admin/backups')).body.backups.map((b: { filename: string }) => b.filename);
    expect(names).toContain(res.body.safetyBackup);
  });

  it('tells the administrator that the backup\'s API keys came back, and to review them', async () => {
    stubTools();
    const res = await restore(admin, await backupZip({ 'database.sql': DUMP_FROM_NEWER_CLIENT }));
    expect(res.status).toBe(200);
    expect(res.body.apiKeys).toBe(API_KEYS_AFTER_RESTORE);
    expect(res.body.apiKeys).toContain('a key revoked since the backup works again');
    expect(res.body.message).toContain('Review API keys on this instance in the Settings tab.');
  });

  // A restore puts back the uploaded files a backup holds, so the backup has
  // to hold every one of them, under uploads/ beside the database. The
  // backups folder older installs kept inside the uploads folder is left out.
  it('holds the database and every uploaded file, and leaves out a backups folder among the uploads', async () => {
    stubTools();
    await fs.rm(UPLOAD_DIR, { recursive: true, force: true });
    const uploads: Record<string, string> = {
      'maps/global/cellar.png': 'a map',
      'maps/global/thumb_cellar.png': 'its thumbnail',
      'tokens/campaigns/c1/goblin.png': 'a token',
      'documents/global/.notes.md': 'a name starting with a dot',
      'backups/backup-2024-01-01T00-00-00.zip': 'a backup from an older install',
      'backups/older/inside.txt': 'a file further down',
    };
    for (const [name, body] of Object.entries(uploads)) {
      await fs.mkdir(path.dirname(path.join(UPLOAD_DIR, name)), { recursive: true });
      await fs.writeFile(path.join(UPLOAD_DIR, name), body);
    }
    let made: string | undefined;
    try {
      const res = await admin.post('/api/admin/backups');
      expect(res.status).toBe(201);
      made = path.join(BACKUP_DIR, res.body.filename);

      const zip = await readZip(made);
      const held: Record<string, string> = {};
      for (const entry of zip) {
        if (entry.type === 'File') held[entry.path] = entry.data.toString('utf8');
      }
      expect(held).toEqual({
        'database.sql': SAFETY_DUMP,
        'uploads/maps/global/cellar.png': 'a map',
        'uploads/maps/global/thumb_cellar.png': 'its thumbnail',
        'uploads/tokens/campaigns/c1/goblin.png': 'a token',
        'uploads/documents/global/.notes.md': 'a name starting with a dot',
      });
      // The database compressed; the uploads stored as they are, since
      // pictures and sound are compressed already.
      expect(zip.map((f) => [f.path, f.compressionMethod])).toEqual([
        ['database.sql', 8],
        ['uploads/documents/global/.notes.md', 0],
        ['uploads/maps/global/cellar.png', 0],
        ['uploads/maps/global/thumb_cellar.png', 0],
        ['uploads/tokens/campaigns/c1/goblin.png', 0],
      ]);
      // Not even the folder itself, which would restore as an empty one.
      const backupsEntries = zip.map((f) => f.path).filter((p) => /^uploads\/backups(\/|$)/.test(p));
      expect(backupsEntries).toEqual([]);
    } finally {
      if (made) await fs.rm(made, { force: true });
      await fs.rm(UPLOAD_DIR, { recursive: true, force: true });
      await fs.mkdir(UPLOAD_DIR, { recursive: true });
    }
  });

  // A backup is only as good as the restore that reads it back.
  it('restores to the database and the uploaded files it was made from', async () => {
    const calls = stubTools(undefined, DUMP_FROM_NEWER_CLIENT);
    await fs.rm(UPLOAD_DIR, { recursive: true, force: true });
    const uploads: Record<string, Buffer> = {
      // Random, so deflate cannot shrink it, and larger than one read.
      'maps/global/cellar.png': crypto.randomBytes(300 * 1024),
      'maps/global/thumb_cellar.png': Buffer.from('its thumbnail '.repeat(1000)),
      'tokens/campaigns/c1/Göblin König.png': Buffer.from('a name with a space and letters outside ASCII'),
      'documents/global/.notes.md': Buffer.from('a name starting with a dot'),
      'audio/global/silence.ogg': Buffer.alloc(0),
    };
    await writeFiles(UPLOAD_DIR, uploads);
    const made: string[] = [];
    try {
      const res = await admin.post('/api/admin/backups');
      expect(res.status).toBe(201);
      made.push(res.body.filename);
      await fs.rm(UPLOAD_DIR, { recursive: true, force: true });
      await fs.mkdir(UPLOAD_DIR, { recursive: true });

      const restored = await restore(admin, await fs.readFile(path.join(BACKUP_DIR, res.body.filename)));

      expect(restored.status).toBe(200);
      made.push(restored.body.safetyBackup);
      expect(calls.map((c) => c.cmd)).toEqual(['pg_dump', 'pg_dump', 'psql', MIGRATE]);
      expect(calls[2].sqlLoaded).toContain('CREATE TABLE public."Note"');
      expect(calls[2].sqlLoaded).toContain('a1\tSET transaction_timeout = 0;\n');
      expect(await filesIn(UPLOAD_DIR)).toEqual(uploads);
    } finally {
      for (const name of made) await fs.rm(path.join(BACKUP_DIR, name), { force: true });
      await fs.rm(UPLOAD_DIR, { recursive: true, force: true });
      await fs.mkdir(UPLOAD_DIR, { recursive: true });
    }
  });

  // A backup written by 1.6.0, kept as it was made: pictures stored, the
  // dump compressed, a name outside ASCII, an empty file.
  it('restores a backup made by 1.6.0', async () => {
    const calls = stubTools();
    await fs.rm(UPLOAD_DIR, { recursive: true, force: true });
    await fs.mkdir(UPLOAD_DIR, { recursive: true });
    const made: string[] = [];
    try {
      const restored = await restore(admin, await fs.readFile(path.resolve(__dirname, '../../__tests__/fixtures/instance-backup-1.6.0.zip')));

      expect(restored.status).toBe(200);
      made.push(restored.body.safetyBackup);
      expect(calls.map((c) => c.cmd)).toEqual(['pg_dump', 'psql', MIGRATE]);
      expect(calls[1].sqlLoaded).toContain('CREATE TABLE public."Note"');
      expect(calls[1].sqlLoaded).toContain('a1\tSET transaction_timeout = 0;\n');
      expect(await filesIn(UPLOAD_DIR)).toEqual({
        'maps/global/cellar.png': Buffer.from('a map, stored as the backup stores pictures '.repeat(20)),
        'maps/global/thumb_cellar.png': Buffer.from('its thumbnail'),
        'tokens/campaigns/c1/Göblin König.png': Buffer.from('a name with a space and letters outside ASCII'),
        'documents/global/.notes.md': Buffer.from('a name starting with a dot'),
        'audio/global/silence.ogg': Buffer.alloc(0),
      });
    } finally {
      for (const name of made) await fs.rm(path.join(BACKUP_DIR, name), { force: true });
      await fs.rm(UPLOAD_DIR, { recursive: true, force: true });
      await fs.mkdir(UPLOAD_DIR, { recursive: true });
    }
  });

  // A link in the uploads folder can point anywhere on the server. A backup
  // holds what is in the folder, never what a link reaches.
  it('never follows a symbolic link out of the uploads folder', async () => {
    stubTools();
    const outside = path.join(SCRATCH, 'outside');
    const secrets = ['outside the uploads folder', 'further outside it'];
    await fs.rm(UPLOAD_DIR, { recursive: true, force: true });
    await writeFiles(outside, { 'secret.txt': secrets[0], 'deeper/also.txt': secrets[1] });
    await writeFiles(UPLOAD_DIR, { 'maps/global/cellar.png': 'a map' });
    await fs.symlink(path.join(outside, 'secret.txt'), path.join(UPLOAD_DIR, 'maps/global/link.png'));
    await fs.symlink(outside, path.join(UPLOAD_DIR, 'linked'));
    const warned = jest.spyOn(logger, 'warn');
    let made: string | undefined;
    try {
      const res = await admin.post('/api/admin/backups');
      expect(res.status).toBe(201);
      made = path.join(BACKUP_DIR, res.body.filename);

      const held = (await readZip(made)).map((f) => ({ path: f.path, body: f.data.toString('utf8') }));
      expect(held.filter((f) => secrets.includes(f.body))).toEqual([]);
      expect(held.filter((f) => f.path.startsWith('uploads/linked/'))).toEqual([]);
      expect(held).toContainEqual({ path: 'uploads/maps/global/cellar.png', body: 'a map' });
      // Nor the links themselves, which a restore would put back as files
      // holding where they pointed.
      expect(held.filter((f) => f.path === 'uploads/linked' || f.path === 'uploads/maps/global/link.png')).toEqual([]);
      // And the log says so, as the deployment guide tells a reader it will.
      expect(warned).toHaveBeenCalledWith(LEFT_OUT_OF_BACKUP, { path: 'linked' });
      expect(warned).toHaveBeenCalledWith(LEFT_OUT_OF_BACKUP, { path: 'maps/global/link.png' });
    } finally {
      warned.mockRestore();
      if (made) await fs.rm(made, { force: true });
      await fs.rm(outside, { recursive: true, force: true });
      await fs.rm(UPLOAD_DIR, { recursive: true, force: true });
      await fs.mkdir(UPLOAD_DIR, { recursive: true });
    }
  });

  // The app names every file it stores itself, but one copied in by hand can
  // have a name the restore refuses, and the restore then refuses the whole
  // backup.
  it('leaves out a file whose name a restore would refuse, so the backup still restores', async () => {
    const calls = stubTools(undefined, DUMP_FROM_NEWER_CLIENT);
    await fs.rm(UPLOAD_DIR, { recursive: true, force: true });
    await writeFiles(UPLOAD_DIR, { 'maps/global/cellar.png': 'a map', 'maps/global/my..map.png': 'copied in by hand' });
    const warned = jest.spyOn(logger, 'warn');
    const made: string[] = [];
    try {
      const res = await admin.post('/api/admin/backups');
      expect(res.status).toBe(201);
      made.push(res.body.filename);
      await fs.rm(UPLOAD_DIR, { recursive: true, force: true });
      await fs.mkdir(UPLOAD_DIR, { recursive: true });

      const restored = await restore(admin, await fs.readFile(path.join(BACKUP_DIR, res.body.filename)));

      expect(restored.status).toBe(200);
      made.push(restored.body.safetyBackup);
      expect(calls.map((c) => c.cmd)).toEqual(['pg_dump', 'pg_dump', 'psql', MIGRATE]);
      expect(await filesIn(UPLOAD_DIR)).toEqual({ 'maps/global/cellar.png': Buffer.from('a map') });
      expect(warned).toHaveBeenCalledWith(NAME_LEFT_OUT_OF_BACKUP, { path: 'maps/global/my..map.png' });
    } finally {
      warned.mockRestore();
      for (const name of made) await fs.rm(path.join(BACKUP_DIR, name), { force: true });
      await fs.rm(UPLOAD_DIR, { recursive: true, force: true });
      await fs.mkdir(UPLOAD_DIR, { recursive: true });
    }
  });

  // A restore refuses a name longer than an archive may hold.
  it('leaves out a folder nested so deep that its name is longer than a restore takes', async () => {
    stubTools();
    await fs.rm(UPLOAD_DIR, { recursive: true, force: true });
    const deep = Array.from({ length: 5 }, (_, i) => `${i}${'d'.repeat(249)}`);
    await writeFiles(UPLOAD_DIR, { 'maps/global/cellar.png': 'a map', [`${deep.join('/')}/far.png`]: 'copied in by hand' });
    const warned = jest.spyOn(logger, 'warn');
    try {
      const res = await admin.post('/api/admin/backups');
      expect(res.status).toBe(201);
      const names = (await readZip(path.join(BACKUP_DIR, res.body.filename))).map((e) => e.path);

      expect(names).toEqual(['database.sql', 'uploads/maps/global/cellar.png']);
      expect(warned).toHaveBeenCalledWith(NAME_LEFT_OUT_OF_BACKUP, { path: deep.join('/') });
      await fs.rm(path.join(BACKUP_DIR, res.body.filename), { force: true });
    } finally {
      warned.mockRestore();
      await fs.rm(UPLOAD_DIR, { recursive: true, force: true });
      await fs.mkdir(UPLOAD_DIR, { recursive: true });
    }
  });

  // Each part of a stored file's name is one the file system holds to 255
  // bytes, in folders of CozyVTT's own, so the longest has room to spare.
  it('gives every file CozyVTT stores a name a restore takes', () => {
    const folder = path.relative(UPLOAD_DIR, getFilePath('DOCUMENT', 'CAMPAIGN', crypto.randomUUID()));
    const longest = `uploads/${folder.split(path.sep).join('/')}/${'f'.repeat(255)}`;
    expect(Buffer.byteLength(longest)).toBeLessThanOrEqual(archive.MAX_ARCHIVE_NAME_BYTES / 3);
    expect(archive.isSafeArchivePath(longest)).toBe(true);
  });

  // Root reads a file whatever its mode, so the refusal below cannot be set
  // up for it.
  const asAnAccount = process.getuid?.() === 0 ? it.skip : it;
  // Such as a file copied into the uploads folder by another account.
  asAnAccount('fails, and leaves nothing behind, when an uploaded file cannot be read', async () => {
    stubTools();
    await fs.rm(UPLOAD_DIR, { recursive: true, force: true });
    await writeFiles(UPLOAD_DIR, { 'maps/global/cellar.png': 'a map', 'maps/global/locked.png': 'not for the backend' });
    await fs.chmod(path.join(UPLOAD_DIR, 'maps/global/locked.png'), 0o000);
    const before = await fs.readdir(BACKUP_DIR);
    try {
      const res = await admin.post('/api/admin/backups');

      expect(res.status).toBe(500);
      // The uploads folder's problem, not the backups folder's.
      expect(res.body).toEqual({ error: 'Internal Server Error', message: 'Failed to create backup. It may have been made all the same, so look in the list before you make another.' });
      expect(await partialsIn()).toEqual([]);
      expect(await fs.readdir(BACKUP_DIR)).toEqual(before);
    } finally {
      await fs.rm(UPLOAD_DIR, { recursive: true, force: true });
      await fs.mkdir(UPLOAD_DIR, { recursive: true });
    }
  });
});

