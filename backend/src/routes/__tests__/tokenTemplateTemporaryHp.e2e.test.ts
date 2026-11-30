/**
 * Temporary hit points on a token template, and on a token placed from one:
 * where the stat block is read as a system that keeps none (a Horror d100
 * creature, a package's creature), they are kept at 0 on every write, so a
 * template saved from a token that holds some is placed as it is.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { readTokens, toJson } from '../../utils/prisma-json';

const app = createTestApp();

let gmId: string;
let gm: ReturnType<typeof request.agent>;
const campaigns: string[] = [];

const hp = (temp: number) => ({ current: 11, max: 11, temp });
const block = (gameSystem: string) => ({ gameSystem, ac: 12, speed: '30 ft.', abilities: { str: 10, dex: 12, con: 10, int: 10, wis: 10, cha: 10 } });

async function campaignOn(gameSystem: string | null): Promise<string> {
  const id = (await createTestCampaign(gmId, { name: 'Temp HP templates', gameSystem })).id;
  campaigns.push(id);
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId: id, role: 'GM', characterIds: [] } });
  return id;
}

const storedTemplateHp = async (id: string) => (await prisma.tokenTemplate.findUniqueOrThrow({ where: { id } })).hp;

beforeAll(async () => {
  const user = await createTestUser({ displayName: 'Temp HP template GM' });
  gmId = user.id;
  gm = request.agent(app);
  expect((await gm.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
});

afterAll(async () => {
  await prisma.tokenTemplate.deleteMany({ where: { createdById: gmId } });
  await prisma.map.deleteMany({ where: { campaignId: { in: campaigns } } });
  await cleanupCampaigns(campaigns);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
});

describe("a token template's temporary hit points", () => {
  it('are kept at 0 on create, save from a token and update where its stat block keeps none, and kept where it keeps them', async () => {
    const campaignId = await campaignOn('FIFTH_EDITION');
    const made = await gm.post(`/api/campaigns/${campaignId}/token-templates`).send({ name: 'Bog lurker', type: 'npc', hp: hp(5), statBlock: block('HORROR_D100') });
    expect(made.status).toBe(201);
    expect(await storedTemplateHp(made.body.id as string)).toEqual(hp(0));

    const saved = await gm.post(`/api/campaigns/${campaignId}/token-templates/from-token`).send({ name: 'Bog lurker', type: 'npc', hp: hp(5), statBlock: block('HORROR_D100') });
    expect(saved.status).toBe(201);
    expect(await storedTemplateHp(saved.body.id as string)).toEqual(hp(0));

    const wolf = await gm.post(`/api/campaigns/${campaignId}/token-templates`).send({ name: 'Wolf', type: 'npc', hp: hp(5), statBlock: block('FIFTH_EDITION') });
    expect(await storedTemplateHp(wolf.body.id as string)).toEqual(hp(5));
    expect((await gm.put(`/api/campaigns/${campaignId}/token-templates/${wolf.body.id as string}`).send({ statBlock: block('HORROR_D100') })).status).toBe(200);
    expect(await storedTemplateHp(wolf.body.id as string)).toEqual(hp(0));
  });

  it('are kept at 0 when it is copied to a campaign where its stat block keeps none', async () => {
    const from = await campaignOn('FIFTH_EDITION');
    const to = await campaignOn('HORROR_D100');
    const template = await prisma.tokenTemplate.create({ data: { name: 'Lurker', type: 'npc', hp: toJson(hp(5)), statBlock: toJson({ ac: 12, speed: '', abilities: block('X').abilities }), campaignId: from, createdById: gmId } });
    const res = await gm.post(`/api/campaigns/${from}/token-templates/${template.id}/copy-to/${to}`);
    expect(res.status).toBe(201);
    expect(await storedTemplateHp(res.body.id as string)).toEqual(hp(0));
  });

  it('never stop a template saved from a token that holds some from being placed', async () => {
    const campaignId = await campaignOn('FIFTH_EDITION');
    const map = await prisma.map.create({
      data: { campaignId, name: 'Marsh', imageUrl: '/api/assets/maps/none', baseLayerUrl: '/api/assets/maps/none', width: 10, height: 10, gridSize: 50, annotations: [], tokens: toJson([]) },
    });
    // A Horror d100 creature that holds temporary hit points, saved as a template.
    const saved = await gm.post(`/api/campaigns/${campaignId}/token-templates/from-token`).send({ name: 'Bog lurker', type: 'npc', hp: hp(6), statBlock: block('HORROR_D100') });
    const template = await prisma.tokenTemplate.findUniqueOrThrow({ where: { id: saved.body.id as string } });
    const placed = await gm.post(`/api/campaigns/${campaignId}/maps/${map.id}/tokens`).send({
      name: template.name, imageUrl: '', position: { x: 2, y: 2 }, type: 'npc', hp: template.hp, statBlock: template.statBlock,
    });
    expect(placed.status).toBe(201);
    // And a page that sends the hit points the token held is placed too, with none.
    const sentAsHeld = await gm.post(`/api/campaigns/${campaignId}/maps/${map.id}/tokens`).send({
      name: template.name, imageUrl: '', position: { x: 3, y: 3 }, type: 'npc', hp: hp(6), statBlock: template.statBlock,
    });
    expect(sentAsHeld.status).toBe(201);
    const tokens = readTokens((await prisma.map.findUniqueOrThrow({ where: { id: map.id } })).tokens);
    expect(tokens.map((token) => token.hp)).toEqual([hp(0), hp(0)]);
  });
});
