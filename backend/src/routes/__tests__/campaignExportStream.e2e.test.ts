/**
 * Campaign export, streamed.
 *
 * The export built the whole archive in memory and then sent it, holding it
 * twice at the end, inside a backend whose container has a few hundred MB for every
 * table. One export of a campaign with a few large maps could end the
 * server, and nothing checked its size against the limit an import would
 * accept. The archive now goes to the response as it is made, after a check
 * of the files it would hold.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-export-stream-'));
const UPLOAD_DIR = path.join(SCRATCH, 'uploads');
process.env.UPLOAD_DIR = UPLOAD_DIR;

import { MemoryStore } from 'express-session';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { readZip } from '../../__tests__/helpers/zipFixtures';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { prisma as appPrisma } from '../../config/database';
import logger from '../../utils/logger';
import { EXPORTS } from '../../services/exportsAtOnce';
import { SIGN_IN_ASKED } from '../../services/signedIn';

const MB = 1024 * 1024;
const signIns = new MemoryStore();
const app = createTestApp(signIns);
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');

let gmId: string;
let campaignId: string;
let cookie: string;
let agent: ReturnType<typeof request.agent>;
let server: http.Server;
let port: number;

/** A picture of `bytes` on disk, recorded as `recordedBytes`, used as the map's. */
async function mapWithPicture(name: string, bytes: number, recordedBytes = bytes, type: 'MAP' | 'AUDIO' = 'MAP') {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const file = path.join(UPLOAD_DIR, `${name}.png`);
  const out = fs.createWriteStream(file);
  out.write(PNG_SIGNATURE);
  // Random, as a real picture's bytes are as good as: one block repeated at
  // a distance deflate cannot see across, so the archive is as large as the file.
  const chunk = crypto.randomBytes(MB);
  for (let left = bytes - PNG_SIGNATURE.length; left > 0; left -= MB) out.write(left >= MB ? chunk : chunk.subarray(0, left));
  await new Promise<void>((resolve) => out.end(() => resolve()));
  const asset = await prisma.asset.create({
    data: {
      type, scope: 'CAMPAIGN', campaignId, uploadedById: gmId, filename: `${name}.png`, originalName: `${name}.png`,
      mimeType: 'image/png', fileSize: recordedBytes, filePath: file, name,
    },
  });
  const address = `/api/assets/maps/${asset.id}`;
  await prisma.map.create({
    data: { campaignId, name, imageUrl: address, baseLayerUrl: address, width: 10, height: 10, gridSize: 50, annotations: [], tokens: [] },
  });
}

beforeAll(async () => {
  const gm = await createTestUser({ displayName: 'Export Stream GM' });
  gmId = gm.id;
  campaignId = (await createTestCampaign(gmId, { name: 'Big Maps' })).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
  agent = request.agent(app);
  const login = await agent.post('/api/auth/login').send({ email: gm.email, password: TEST_PASSWORD });
  expect(login.status).toBe(200);
  cookie = (login.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  jest.restoreAllMocks();
  await prisma.map.deleteMany({ where: { campaignId } });
  await prisma.asset.deleteMany({ where: { campaignId } });
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await prisma.campaign.deleteMany({ where: { ownerId: gmId } });
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
  fs.rmSync(SCRATCH, { recursive: true, force: true });
});

/** GET the export over a real socket, calling `onFirstChunk` when its first bytes arrive. No more is taken until what it returns has come. */
function exportOverSocket(onFirstChunk: () => void | Promise<void>): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: `/api/campaigns/${campaignId}/export`, headers: { Cookie: cookie } }, (res) => {
        const chunks: Buffer[] = [];
        let first = true;
        res.on('data', (chunk: Buffer) => {
          if (first) {
            first = false;
            const held = onFirstChunk();
            if (held) {
              res.pause();
              void held.then(() => { res.resume(); });
            }
          }
          chunks.push(chunk);
        });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
        res.on('error', reject);
      })
      .on('error', reject);
  });
}

describe('a campaign export', () => {
  it('starts arriving before the archive is finished', async () => {
    await mapWithPicture('Large Keep', 40 * MB);
    // The exporter logs this once the whole archive has been written.
    const info = jest.spyOn(logger, 'info');
    const finished = () => info.mock.calls.some((call) => (call as unknown[])[0] === 'Campaign exported');
    let finishedAtFirstChunk: boolean | undefined;

    const res = await exportOverSocket(() => {
      finishedAtFirstChunk = finished();
    });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    expect(res.headers['content-disposition']).toBe('attachment; filename="Big_Maps-export.cozyvtt"');
    expect(finishedAtFirstChunk).toBe(false);
    expect(finished()).toBe(true);
    // And it is a whole archive, picture included.
    const entries = await readZip(res.body as Buffer);
    expect(entries.map((e) => e.path)).toEqual(expect.arrayContaining(['manifest.json', 'campaign.json', 'maps/map-0.json']));
    const picture = entries.find((e) => e.path.startsWith('assets/') && e.path.endsWith('.png'));
    expect(picture?.uncompressedSize).toBe(40 * MB);
    // Pictures are stored as they are, so the archive is the size the check
    // before it counted; the campaign's data is compressed.
    expect(picture?.compressionMethod).toBe(0);
    expect(entries.find((e) => e.path === 'campaign.json')?.compressionMethod).toBe(8);
  }, 60_000);

  it('logs the size of the archive it sent', async () => {
    await mapWithPicture('Measured Keep', 3 * MB);
    const info = jest.spyOn(logger, 'info');

    const res = await exportOverSocket(() => {});

    expect(res.status).toBe(200);
    const call = info.mock.calls.map((c) => c as unknown[]).find((c) => c[0] === 'Campaign exported');
    expect(call?.[1]).toMatchObject({ archiveSize: res.body.length });
  }, 60_000);

  // Root reads a file whatever its mode, so the refusal below cannot be set
  // up for it.
  const asAnAccount = process.getuid?.() === 0 ? it.skip : it;
  asAnAccount('ends the download unfinished when a picture cannot be read, and the server carries on', async () => {
    await mapWithPicture('Locked Keep', 2 * MB);
    fs.chmodSync(path.join(UPLOAD_DIR, 'Locked Keep.png'), 0o000);
    const failed = jest.spyOn(logger, 'error');
    try {
      const ended = await new Promise<string>((resolve) => {
        http
          .get({ host: '127.0.0.1', port, path: `/api/campaigns/${campaignId}/export`, headers: { Cookie: cookie } }, (res) => {
            res.on('data', () => {});
            res.on('end', () => resolve('finished'));
            res.on('aborted', () => resolve('cut off'));
            res.on('error', () => resolve('cut off'));
          })
          .on('error', () => resolve('cut off'));
      });

      expect(ended).toBe('cut off');
      expect(failed.mock.calls.some((call) => (call as unknown[])[0] === 'Failed to export campaign')).toBe(true);
      expect((await agent.get('/api/auth/me')).status).toBe(200);
    } finally {
      fs.chmodSync(path.join(UPLOAD_DIR, 'Locked Keep.png'), 0o600);
    }
  }, 60_000);

  // A download given up part-way must not keep the picture open: an export
  // that is cancelled again and again would use up the process's files.
  (process.platform === 'linux' ? it : it.skip)('closes the picture it was reading when the download is cancelled', async () => {
    await mapWithPicture('Abandoned Keep', 60 * MB);
    const picture = fs.realpathSync(path.join(UPLOAD_DIR, 'Abandoned Keep.png'));
    const handles = () =>
      fs.readdirSync('/proc/self/fd').filter((fd) => {
        try {
          return fs.readlinkSync(`/proc/self/fd/${fd}`) === picture;
        } catch {
          return false;
        }
      }).length;
    const said = jest.spyOn(logger, 'info');

    await new Promise<void>((resolve, reject) => {
      const req = http.get({ host: '127.0.0.1', port, path: `/api/campaigns/${campaignId}/export`, headers: { Cookie: cookie } }, (res) => {
        let received = 0;
        res.on('data', (chunk: Buffer) => {
          received += chunk.length;
          // Well into the picture, and well short of its end.
          if (received > 5 * MB) {
            req.destroy();
            resolve();
          }
        });
      });
      req.on('error', () => {});
      req.setTimeout(30_000, () => reject(new Error('the export never got going')));
    });
    const stopped = () => said.mock.calls.some((call) => (call as unknown[])[0] === 'An answer ended part-way: the client went away');
    for (let tries = 0; tries < 100 && (!stopped() || handles() > 0); tries++) await new Promise((resolve) => setTimeout(resolve, 20));

    expect(stopped()).toBe(true);
    expect(handles()).toBe(0);
  }, 60_000);

  it('keeps memory bounded however large the campaign is', async () => {
    await mapWithPicture('Huge Keep', 150 * MB);
    const before = process.memoryUsage().rss;
    let peak = before;
    const sample = setInterval(() => {
      peak = Math.max(peak, process.memoryUsage().rss);
    }, 5);
    let received = 0;
    try {
      await new Promise<void>((resolve, reject) => {
        http
          .get({ host: '127.0.0.1', port, path: `/api/campaigns/${campaignId}/export`, headers: { Cookie: cookie } }, (res) => {
            expect(res.statusCode).toBe(200);
            res.on('data', (chunk: Buffer) => {
              received += chunk.length;
            });
            res.on('end', () => resolve());
            res.on('error', reject);
          })
          .on('error', reject);
      });
    } finally {
      clearInterval(sample);
    }
    expect(received).toBeGreaterThan(150 * MB);
    // Streaming costs about the same however large the campaign: 140 MB or so
    // here, at 150 MB or 300 MB, most of it buffers waiting to be collected in
    // a process that is the client too. Held whole, the archive cost twice its
    // size: 286 MB for this one.
    expect(peak - before).toBeLessThan(200 * MB);
  }, 120_000);

  it('is refused with a clear message when its files add up to more than an archive may hold', async () => {
    // A server whose archive limit is 5 MB; the picture is recorded as 8 MB.
    jest
      .spyOn(appPrisma.systemSettings, 'findFirst')
      .mockResolvedValue({ campaignExportSizeLimit: 5 * MB } as unknown as Awaited<ReturnType<typeof appPrisma.systemSettings.findFirst>>);
    await mapWithPicture('Recorded Large', 1000, 8 * MB);

    const res = await agent.get(`/api/campaigns/${campaignId}/export`);

    expect(res.status).toBe(422);
    expect(res.body).toEqual({
      error: 'Export Too Large',
      message:
        "This campaign's files add up to 8 MB, more than the 5 MB a campaign archive can hold on this server. " +
        'Remove maps or pictures the campaign no longer uses, then export again.',
    });
  });

  it('says to leave out audio when that is what takes it over the limit', async () => {
    jest
      .spyOn(appPrisma.systemSettings, 'findFirst')
      .mockResolvedValue({ campaignExportSizeLimit: 5 * MB } as unknown as Awaited<ReturnType<typeof appPrisma.systemSettings.findFirst>>);
    await mapWithPicture('Small Map', 1000, 2 * MB);
    await mapWithPicture('Battle Music', 1000, 6 * MB, 'AUDIO');

    const res = await agent.get(`/api/campaigns/${campaignId}/export?includeAudio=true`);

    expect(res.status).toBe(422);
    expect(res.body.message).toBe(
      "This campaign's files add up to 8 MB, more than the 5 MB a campaign archive can hold on this server. " +
        'Without audio it is 2 MB: turn off Include audio assets and export again.'
    );
    // And without audio it goes through.
    expect((await agent.get(`/api/campaigns/${campaignId}/export`)).status).toBe(200);
  });

  it('goes on past the time a sign-in lasts with no other request', async () => {
    await mapWithPicture('Long Hall', 8 * MB);
    await mapWithPicture('Longer Hall', 8 * MB);
    jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0);
    const lasts = 500;
    signIns.all((_err, sessions) => {
      for (const [id, session] of Object.entries(sessions ?? {})) signIns.set(id, { ...session, cookie: Object.assign(session.cookie, { expires: new Date(Date.now() + lasts) }) });
    });
    const res = await exportOverSocket(() => new Promise((resolve) => { setTimeout(resolve, 2 * lasts); }));
    expect(res.status).toBe(200);
    expect((await readZip(res.body)).filter((e) => e.path.endsWith('.png')).map((e) => e.uncompressedSize)).toEqual([8 * MB, 8 * MB]);
  });

  it('is refused while the server is at as many exports as it takes, and goes through once it is not', async () => {
    await mapWithPicture('Waiting Keep', 1000);
    const { data, waitMs } = EXPORTS;
    Object.assign(EXPORTS, { data: { ofOwner: 1, inAll: 0 }, waitMs: 50 });
    try {
      const res = await agent.get(`/api/campaigns/${campaignId}/export`);
      expect(res.status).toBe(503);
      expect(res.headers['content-type']).toMatch(/^application\/json/);
      expect(res.headers['content-disposition']).toBeUndefined();
      expect(res.body).toEqual({
        error: 'Service Unavailable',
        message: 'The server is busy with other exports, so nothing was exported. Try again in a moment.',
      });
    } finally {
      Object.assign(EXPORTS, { data, waitMs });
    }
    expect((await agent.get(`/api/campaigns/${campaignId}/export`)).status).toBe(200);
  });
});
