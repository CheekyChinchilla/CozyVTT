/**
 * However many campaigns a person is in, their list is read and sent some at a
 * time, and so is an administrator's of every campaign there is.
 *
 * There is no limit on how many campaigns there are, and each comes with its
 * description and its members. They were read whole, and held as rows, as the
 * answer made of them and as its text, for every request that asked.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { largestAnswerDuring } from '../../__tests__/helpers/statements';
import { readMembersCampaigns } from '../../services/campaignLists';
import { CAMPAIGN_LIMITS } from '../../validators/campaignLimits';

jest.setTimeout(60_000);

/** More than are looked for at once, and more text than is read at once. */
const CAMPAIGNS = 230;
/** What is read at once (utils/rowsAtOnce.ts), and room for the names of its columns. */
const AT_ONCE = 700_000;

const app = createTestApp();
const userIds: string[] = [];
let member: ReturnType<typeof request.agent>;
let admin: ReturnType<typeof request.agent>;
let memberId: string;
let ownerId: string;

async function signedIn(displayName: string, role: 'USER' | 'ADMIN') {
  const user = await createTestUser({ displayName, role });
  userIds.push(user.id);
  const agent = request.agent(app);
  await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD }).expect(200);
  return { agent, id: user.id };
}

beforeAll(async () => {
  ({ agent: member, id: memberId } = await signedIn('Long lists member', 'USER'));
  ({ agent: admin, id: ownerId } = await signedIn('Long lists owner', 'ADMIN'));
  // The later half joined at the same moment as each other.
  const joinedAt = (n: number) => new Date(Date.UTC(2026, 0, 1) + Math.min(n, CAMPAIGNS / 2) * 1000);
  const campaigns = Array.from({ length: CAMPAIGNS }, (_, n) => ({
    id: randomUUID(), name: `Long lists ${n}`, description: 'd'.repeat(CAMPAIGN_LIMITS.maxDescriptionLength), ownerId, vibeSettings: { periods: [] }, createdAt: joinedAt(n),
  }));
  await prisma.campaign.createMany({ data: campaigns });
  await prisma.campaignMembership.createMany({
    data: campaigns.flatMap(({ id: campaignId }, n) => [
      { campaignId, userId: ownerId, role: 'GM' as const, joinedAt: joinedAt(n) },
      { campaignId, userId: memberId, role: n % 2 === 0 ? 'PLAYER' as const : 'SPECTATOR' as const, joinedAt: joinedAt(n), characterIds: n === 0 ? [randomUUID()] : [] },
    ]),
  });
});

afterAll(async () => {
  await prisma.campaign.deleteMany({ where: { ownerId } });
  await cleanupUsers(userIds);
  await prisma.$disconnect();
});

type Listed = { id: string } & Record<string, unknown>;
const asSent = (value: unknown): Listed[] => JSON.parse(JSON.stringify(value)) as Listed[];

it('sends a member every campaign they are in, with no more than some in hand', async () => {
  const { result, largest } = await largestAnswerDuring(() => member.get('/api/campaigns').expect(200));
  expect(largest).toBeLessThan(AT_ONCE);
  expect(result.headers['content-type']).toBe('application/json; charset=utf-8');
  const memberships = await prisma.campaignMembership.findMany({
    where: { userId: memberId },
    orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
    include: {
      campaign: {
        omit: { vibeSettings: true },
        include: {
          owner: { select: { id: true, displayName: true, avatarUrl: true } },
          memberships: { orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }], include: { user: { select: { id: true, displayName: true, avatarUrl: true } } } },
        },
      },
    },
  });
  expect(memberships).toHaveLength(CAMPAIGNS);
  expect(result.body).toEqual({ campaigns: asSent(memberships.map(({ campaign, role, characterIds }) => ({ ...campaign, userRole: role, characterIds }))) });
});

it('sends an administrator every campaign there is the same way', async () => {
  const { result, largest } = await largestAnswerDuring(() => admin.get('/api/campaigns/admin/all').expect(200));
  expect(largest).toBeLessThan(AT_ONCE);
  const theirs = (result.body as { campaigns: Listed[] }).campaigns.filter((campaign) => campaign.ownerId === ownerId);
  const stored = await prisma.campaign.findMany({
    where: { ownerId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    omit: { vibeSettings: true },
    include: {
      owner: { select: { id: true, displayName: true, email: true } },
      _count: { select: { memberships: true, maps: true, characters: true } },
    },
  });
  expect(stored).toHaveLength(CAMPAIGNS);
  expect(theirs).toEqual(asSent(stored));
});

it('leaves out a campaign they were taken out of while the list was read', async () => {
  const [first, second] = await prisma.campaign.findMany({ where: { ownerId }, select: { id: true }, take: 2 });
  await prisma.campaignMembership.delete({ where: { userId_campaignId: { userId: memberId, campaignId: first.id } } });
  expect((await readMembersCampaigns(memberId, [first.id, second.id])).map(({ id }) => id)).toEqual([second.id]);
});

it('answers somebody in none with an empty list', async () => {
  const { agent } = await signedIn('Long lists nobody', 'USER');
  const { body } = await agent.get('/api/campaigns').expect(200);
  expect(body).toEqual({ campaigns: [] });
});
