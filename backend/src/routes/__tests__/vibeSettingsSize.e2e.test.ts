/**
 * How much a campaign's vibe settings may hold.
 *
 * The periods have limits of their own. Whatever else a request named was
 * stored as sent, up to the largest body the server takes, and every list of
 * campaigns and every page of the campaign carried it.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { importCampaign } from '../../services/campaignImporter';
import { prepareCampaignExport } from '../../services/campaignExporter';
import { MAX_OTHER_VIBE_SETTINGS_BYTES } from '../../services/vibeSettingsColumn';

jest.setTimeout(30000);

const app = createTestApp();
const TOO_LARGE = 'The vibe settings may hold at most 64 KB beside their periods';
const periods = [{ name: 'Dawn', hue: '#FFB347', filter: 'none', audio: null }];
const track = { assetId: '11111111-1111-4111-8111-111111111111', volume: 0.4, loop: true };

let gmId: string;
let gm: ReturnType<typeof request.agent>;
const campaignIds: string[] = [];

/** A campaign whose settings hold `note` beside its periods. */
async function campaignWith(note: string): Promise<string> {
  const { id } = await createTestCampaign(gmId, { name: 'Vibe size' });
  campaignIds.push(id);
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId: id, role: 'GM', characterIds: [] } });
  await prisma.campaign.update({ where: { id }, data: { vibeSettings: { enabled: true, periods, note, atmosphereAudio: track, atmosphereEffect: 'rain' } } });
  return id;
}

const stored = async (id: string) => (await prisma.campaign.findUniqueOrThrow({ where: { id } })).vibeSettings as Record<string, unknown>;

beforeAll(async () => {
  const user = await createTestUser({ displayName: 'Vibe size' });
  gmId = user.id;
  gm = request.agent(app);
  await gm.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD }).expect(200);
});

afterAll(async () => {
  await cleanupCampaigns(campaignIds);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
});

const saves = [
  ['PUT .../vibe', (id: string, vibeSettings: object) => gm.put(`/api/campaigns/${id}/vibe`).send({ vibeSettings })],
  ['PUT /api/campaigns/:campaignId', (id: string, vibeSettings: object) => gm.put(`/api/campaigns/${id}`).send({ name: 'Renamed', vibeSettings })],
] as const;

describe.each(saves)('%s', (_route, save) => {
  it('stores what a program keeps beside the periods, up to the limit', async () => {
    const id = await campaignWith('');
    // {"enabled":true,"note":""} around it
    const note = 'x'.repeat(MAX_OTHER_VIBE_SETTINGS_BYTES - 26);
    await save(id, { enabled: true, periods, note }).expect(200);
    expect(await stored(id)).toEqual({ enabled: true, periods, note, atmosphereAudio: track, atmosphereEffect: 'rain' });
  });

  it('refuses more, and stores nothing of it', async () => {
    const id = await campaignWith('as it was');
    const note = 'x'.repeat(MAX_OTHER_VIBE_SETTINGS_BYTES - 25);
    const res = await save(id, { enabled: true, periods, note }).expect(400);
    expect(res.body).toEqual({ error: 'Validation Error', message: TOO_LARGE });
    expect((await stored(id)).note).toBe('as it was');
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id } })).name).toBe('Vibe size');
  });

  it('takes settings that held more before, as long as they do not grow', async () => {
    const before = 'x'.repeat(MAX_OTHER_VIBE_SETTINGS_BYTES * 2);
    const id = await campaignWith(before);
    const dusk = [{ ...periods[0], name: 'Dusk' }, ...periods];
    await save(id, { enabled: true, periods: dusk, note: before }).expect(200);
    expect(await stored(id)).toMatchObject({ periods: dusk, note: before });
    await save(id, { enabled: true, periods, note: before.slice(1) }).expect(200);
    await save(id, { enabled: true, periods, note: before }).expect(400);
    expect((await stored(id)).note).toBe(before.slice(1));
  });
});

describe('an imported campaign', () => {
  const imported = async (note: string) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cozyvtt-vibe-size-'));
    try {
      const file = path.join(folder, 'campaign.cozyvtt');
      const prepared = await prepareCampaignExport(await campaignWith(note), { userId: gmId, isAdmin: false }, { includeAudio: false });
      await prepared.writeTo(fs.createWriteStream(file));
      const result = await importCampaign(file, gmId);
      campaignIds.push(result.campaignId);
      return { warnings: result.warnings, settings: await stored(result.campaignId) };
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  };

  it('keeps what a program put beside the periods, up to the limit', async () => {
    const note = 'x'.repeat(MAX_OTHER_VIBE_SETTINGS_BYTES - 26);
    const { settings } = await imported(note);
    expect(settings).toEqual({ enabled: true, periods, note, atmosphereEffect: 'rain' });
  });

  it('comes with what the server writes there itself where they held more, and says so', async () => {
    const { settings, warnings } = await imported('x'.repeat(MAX_OTHER_VIBE_SETTINGS_BYTES));
    expect(settings).toEqual({ enabled: true, periods, atmosphereEffect: 'rain' });
    expect(warnings).toContain('The atmosphere settings held more than a campaign may keep, so only their periods, weather and sound were brought in.');
  });
});
