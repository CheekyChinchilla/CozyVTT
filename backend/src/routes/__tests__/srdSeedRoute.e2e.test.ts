/**
 * Only an administrator can import the SRD creatures.
 *
 * The import writes creatures every campaign shares and fetches from
 * api.open5e.com on every run, and any campaign's GM could start it, which
 * means any user: anyone can create a campaign. A loop of it kept the server
 * fetching from Open5e and held every other GM's import back. It is now an
 * administrator's action, and an Open5e that cannot be read answers 502 with
 * a message saying so, within a time limit, instead of a gateway error after
 * minutes.
 *
 * It may take longer than the proxy waits, and then goes on with nobody to
 * answer: the seed status says how the last one its caller started ended.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { SEED_ADMIN_ONLY } from '../creatures';
import { RESTORING_MESSAGE } from '../../services/restoreState';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { askedWhileHeld } from '../../__tests__/helpers/lockWaits';
import { restored } from '../../__tests__/helpers/restored';

const app = createTestApp();
const run = randomUUID().slice(0, 8);
const users: string[] = [];
const campaigns: string[] = [];

async function signedIn(role: 'ADMIN' | 'USER'): Promise<{ id: string; agent: request.Agent; campaignId: string }> {
  const user = await createTestUser({ role, displayName: `Seeder ${role}` });
  users.push(user.id);
  const campaign = await createTestCampaign(user.id);
  campaigns.push(campaign.id);
  await prisma.campaignMembership.create({ data: { userId: user.id, campaignId: campaign.id, role: 'GM', characterIds: [] } });
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  return { id: user.id, agent, campaignId: campaign.id };
}

const page = (names: string[]) =>
  new Response(
    JSON.stringify({
      count: names.length,
      next: null,
      results: names.map((name) => ({
        slug: name, name: `${name} ${run}`, size: 'Medium', type: 'beast', subtype: '', group: null, alignment: 'unaligned',
        armor_class: 12, armor_desc: '', hit_points: 11, hit_dice: '2d8', speed: { walk: 40 },
        strength: 12, dexterity: 15, constitution: 12, intelligence: 2, wisdom: 12, charisma: 6,
        strength_save: null, dexterity_save: null, constitution_save: null, intelligence_save: null, wisdom_save: null, charisma_save: null,
        skills: {}, senses: '', languages: '', challenge_rating: '1/4', cr: 0.25,
        actions: null, bonus_actions: null, reactions: null, special_abilities: null, legendary_desc: '', legendary_actions: null,
        damage_vulnerabilities: '', damage_resistances: '', damage_immunities: '', condition_immunities: '',
        document__slug: 'wotc-srd', document__title: 'Systems Reference Document',
      })),
    }),
    { status: 200 }
  );

afterEach(() => jest.restoreAllMocks());

afterAll(async () => {
  await prisma.creatureTemplate.deleteMany({ where: { source: 'srd', name: { endsWith: ` ${run}` } } });
  await cleanupCampaigns(campaigns);
  await cleanupUsers(users);
  await prisma.$disconnect();
});

describe('POST /api/campaigns/:campaignId/creatures/seed', () => {
  it('refuses a GM who is not an administrator, and fetches nothing', async () => {
    const gm = await signedIn('USER');
    const fetch = jest.spyOn(globalThis, 'fetch');

    const res = await gm.agent.post(`/api/campaigns/${gm.campaignId}/creatures/seed`);

    expect(res.status).toBe(403);
    expect(res.body.message).toBe(
      'Only an administrator can import the SRD creatures, because every campaign on this server shares them. Ask an administrator to import them.'
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('lets an administrator import them', async () => {
    const admin = await signedIn('ADMIN');
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(page(['Wolf']));

    const res = await admin.agent.post(`/api/campaigns/${admin.campaignId}/creatures/seed`);

    expect(res.status).toBe(200);
    expect(res.body.created).toBe(1);
    expect(await prisma.creatureTemplate.count({ where: { source: 'srd', name: `Wolf ${run}` } })).toBe(1);
  });

  it('stores nothing for one who is no administrator once they have been fetched', async () => {
    const admin = await signedIn('ADMIN');
    jest.spyOn(globalThis, 'fetch').mockImplementationOnce(async () => {
      await prisma.user.update({ where: { id: admin.id }, data: { platformRole: 'USER' } });
      return page(['Elk']);
    });

    const { status, body } = await admin.agent.post(`/api/campaigns/${admin.campaignId}/creatures/seed`);

    expect({ status, body: body as unknown }).toEqual({ status: 403, body: { error: 'Forbidden', message: SEED_ADMIN_ONLY } });
    expect(await prisma.creatureTemplate.count({ where: { source: 'srd', name: `Elk ${run}` } })).toBe(0);
  });

  it('stores nothing in a database restored since it began to fetch them', async () => {
    const admin = await signedIn('ADMIN');
    jest.spyOn(globalThis, 'fetch').mockImplementationOnce(async () => {
      await restored();
      return page(['Hare']);
    });

    const { status, body } = await admin.agent.post(`/api/campaigns/${admin.campaignId}/creatures/seed`);

    expect({ status, body: body as unknown }).toEqual({ status: 503, body: { error: 'Service Unavailable', message: RESTORING_MESSAGE } });
    expect(await prisma.creatureTemplate.count({ where: { source: 'srd', name: `Hare ${run}` } })).toBe(0);
  });

  it('stores nothing in a database restored while it waited to store them, whoever is its administrator', async () => {
    const admin = await signedIn('ADMIN');
    const old = await prisma.creatureTemplate.create({
      data: { name: `Pike ${run}`, gameSystem: 'FIFTH_EDITION', source: 'srd', statBlock: { gameSystem: 'FIFTH_EDITION', ac: 12 } },
    });
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(page(['Pike', 'Newt']));

    const { status, body } = await askedWhileHeld(prisma, {
      lock: (tx) => tx.$queryRaw`SELECT id FROM "CreatureTemplate" WHERE id = ${old.id} FOR UPDATE`,
      ask: () => admin.agent.post(`/api/campaigns/${admin.campaignId}/creatures/seed`),
      meanwhile: async () => {
        await restored();
        await prisma.user.update({ where: { id: admin.id }, data: { platformRole: 'USER' } });
      },
    });

    expect({ status, body: body as unknown }).toEqual({ status: 503, body: { error: 'Service Unavailable', message: RESTORING_MESSAGE } });
    expect(await prisma.creatureTemplate.findUnique({ where: { id: old.id } })).toEqual(old);
    expect(await prisma.creatureTemplate.count({ where: { name: `Newt ${run}` } })).toBe(0);
  });

  it('answers 502, saying why, when Open5e cannot be reached', async () => {
    const admin = await signedIn('ADMIN');
    jest.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('fetch failed'));

    const res = await admin.agent.post(`/api/campaigns/${admin.campaignId}/creatures/seed`);

    expect(res.status).toBe(502);
    expect(res.body.message).toMatch(/^Could not reach api\.open5e\.com\. Nothing was imported/);
  });
});

describe('GET /api/campaigns/:campaignId/creatures/seed/status', () => {
  it('says how the last import that the caller started ended, and to nobody else', async () => {
    const [admin, other] = [await signedIn('ADMIN'), await signedIn('ADMIN')];
    const status = async ({ agent, campaignId }: typeof admin) => (await agent.get(`/api/campaigns/${campaignId}/creatures/seed/status`)).body as { lastSeed?: unknown };
    expect(await status(admin)).toMatchObject({ lastSeed: null });
    const seed = () => admin.agent.post(`/api/campaigns/${admin.campaignId}/creatures/seed`);

    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(page(['Boar'])).mockRejectedValueOnce(new TypeError('fetch failed'));
    const { body: made } = await seed();
    expect(await status(admin)).toMatchObject({ lastSeed: { ok: true, endedMsAgo: expect.any(Number) as number, ...made } });
    expect(await status(other)).toMatchObject({ lastSeed: null });

    const { body: refused } = await seed();
    expect(await status(admin)).toMatchObject({ lastSeed: { ok: false, message: refused.message as string } });
  });

  it('says so while one runs that nobody waits for any more', async () => {
    const admin = await signedIn('ADMIN');
    let answer!: (page: Response) => void;
    jest.spyOn(globalThis, 'fetch').mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const status = async () => (await admin.agent.get(`/api/campaigns/${admin.campaignId}/creatures/seed/status`)).body as { seedInProgress: boolean; lastSeed: { ok: boolean } | null };

    const gone = admin.agent.post(`/api/campaigns/${admin.campaignId}/creatures/seed`);
    gone.end(() => undefined);
    while (!(await status()).seedInProgress);
    gone.abort();
    expect(await status()).toMatchObject({ seedInProgress: true, lastSeed: null });
    answer(page(['Stoat']));

    let now = await status();
    while (now.seedInProgress) now = await status();
    expect(now.lastSeed).toMatchObject({ ok: true, created: 1 });
  });

  it('says whether the caller may run the import', async () => {
    const gm = await signedIn('USER');
    const admin = await signedIn('ADMIN');
    expect((await gm.agent.get(`/api/campaigns/${gm.campaignId}/creatures/seed/status`)).body.canSeed).toBe(false);
    expect((await admin.agent.get(`/api/campaigns/${admin.campaignId}/creatures/seed/status`)).body.canSeed).toBe(true);
  });
});
