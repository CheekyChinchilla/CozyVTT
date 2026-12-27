/**
 * Accepting a campaign invitation — End-to-End Tests
 *
 * `POST /api/invitations/:id/accept` joins the campaign as a player and can
 * bring characters along. Three things were wrong with it:
 *
 * - The body had no schema. A `characterIds` that was not a list of ids
 *   (null, an object, numbers, a string) reached the database and answered
 *   500.
 * - The invitation was checked as pending before the transaction and marked
 *   accepted inside it without looking again, so a second accept sent at the
 *   same moment got as far as creating the membership a second time and
 *   answered 500.
 * - It let a Flexible character into a campaign with a game system, and any
 *   character into a Flexible campaign, where assigning a character to a
 *   campaign from the Characters page refuses both. It now applies the same
 *   rule.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import type { GameSystem } from '../../game-systems';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { takeRows } from '../../__tests__/helpers/lockWaits';
import { changesWaiting } from '../../services/changeThatWaits';

jest.setTimeout(30000);

const app = createTestApp();
let gmId: string;
let playerId: string;
let player: ReturnType<typeof request.agent>;
const campaignIds: string[] = [];

/** A new campaign of the given system, with a pending invitation for the player. */
async function invitation(gameSystem: GameSystem | null) {
  const campaign = await createTestCampaign(gmId, { name: `Accept ${Date.now()}`, gameSystem });
  campaignIds.push(campaign.id);
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId: campaign.id, role: 'GM', characterIds: [] } });
  const invite = await prisma.campaignInvitation.create({ data: { campaignId: campaign.id, userId: playerId } });
  return { campaignId: campaign.id, id: invite.id };
}

const character = (name: string, gameSystem: GameSystem | null) =>
  prisma.character.create({ data: { userId: playerId, name, gameSystem, data: {} } });

const accept = (id: string, body?: unknown) => {
  const req = player.post(`/api/invitations/${id}/accept`);
  return body === undefined ? req : req.send(body as object);
};

beforeAll(async () => {
  const stamp = Date.now();
  gmId = (await createTestUser({ email: `accept_dm_${stamp}@test.invalid` })).id;
  const playerUser = await createTestUser({ email: `accept_pl_${stamp}@test.invalid` });
  playerId = playerUser.id;
  player = request.agent(app);
  await player.post('/api/auth/login').send({ email: playerUser.email, password: TEST_PASSWORD }).expect(200);
});

afterAll(async () => {
  await cleanupCampaigns(campaignIds);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

describe('POST /api/invitations/:id/accept', () => {
  it.each([
    ['null', { characterIds: null }],
    ['an object', { characterIds: {} }],
    ['numbers', { characterIds: [1, 2] }],
    ['a string', { characterIds: 'abc' }],
    ['an empty id', { characterIds: [''] }],
    ['more than 50 ids', { characterIds: Array.from({ length: 51 }, (_, i) => `id-${i}`) }],
  ])('refuses characterIds given as %s with 400, and leaves the invitation pending', async (_what, body) => {
    const invite = await invitation('FIFTH_EDITION');
    const res = await accept(invite.id, body);
    expect(res.status).toBe(400);
    expect((await prisma.campaignInvitation.findUnique({ where: { id: invite.id } }))?.status).toBe('PENDING');
    expect(await prisma.campaignMembership.findUnique({
      where: { userId_campaignId: { userId: playerId, campaignId: invite.campaignId } },
    })).toBeNull();
  });

  it('joins without characters when the body names none', async () => {
    const invite = await invitation('FIFTH_EDITION');
    expect((await accept(invite.id)).status).toBe(200);
    const membership = await prisma.campaignMembership.findUnique({
      where: { userId_campaignId: { userId: playerId, campaignId: invite.campaignId } },
    });
    expect(membership).toMatchObject({ role: 'PLAYER', characterIds: [] });
  });

  it('brings a character of the campaign\'s own game system', async () => {
    const invite = await invitation('FIFTH_EDITION');
    const hero = await character('Matching hero', 'FIFTH_EDITION');
    const res = await accept(invite.id, { characterIds: [hero.id] });
    expect(res.status).toBe(200);
    expect((await prisma.character.findUnique({ where: { id: hero.id } }))?.campaignId).toBe(invite.campaignId);
  });

  it.each([
    ['a Flexible character into a 5E campaign', null, 'FIFTH_EDITION'],
    ['a 5E character into a Flexible campaign', 'FIFTH_EDITION', null],
    ['a Fantasy d20 character into a 5E campaign', 'FANTASY_D20', 'FIFTH_EDITION'],
  ] as const)('refuses %s, as assigning it would', async (_what, characterSystem, campaignSystem) => {
    const invite = await invitation(campaignSystem);
    const hero = await character('Mismatched hero', characterSystem);
    const res = await accept(invite.id, { characterIds: [hero.id] });
    expect(res.status).toBe(400);
    expect((await prisma.character.findUnique({ where: { id: hero.id } }))?.campaignId).toBeNull();
    expect((await prisma.campaignInvitation.findUnique({ where: { id: invite.id } }))?.status).toBe('PENDING');
  });

  it('accepts once when the same invitation is accepted several times at once', async () => {
    const invite = await invitation(null);
    const results = await Promise.all(Array.from({ length: 5 }, () => accept(invite.id, { characterIds: [] })));
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 400, 400, 400, 400]);
    expect(await prisma.campaignMembership.count({ where: { userId: playerId, campaignId: invite.campaignId } })).toBe(1);
  });

  it('brings a character into only one campaign when two invitations are accepted with it at once', async () => {
    const first = await invitation(null);
    const second = await invitation(null);
    const hero = await character('Contested hero', null);
    const results = await Promise.all([
      accept(first.id, { characterIds: [hero.id] }),
      accept(second.id, { characterIds: [hero.id] }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);

    // The campaign the character ended up in is the one whose membership lists it.
    const placed = (await prisma.character.findUnique({ where: { id: hero.id } }))?.campaignId;
    const listing = await prisma.campaignMembership.findMany({
      where: { userId: playerId, campaignId: { in: [first.campaignId, second.campaignId] }, characterIds: { has: hero.id } },
      select: { campaignId: true },
    });
    expect(listing).toEqual([{ campaignId: placed }]);
  });
});

describe('POST /api/invitations/:id/decline', () => {
  const WITHDRAWN = 'This invitation was withdrawn, or its campaign was deleted.';
  const decline = (id: string) => player.post(`/api/invitations/${id}/decline`);
  const standing = async ({ id, campaignId }: { id: string; campaignId: string }) => ({
    status: (await prisma.campaignInvitation.findUnique({ where: { id } }))?.status,
    members: await prisma.campaignMembership.count({ where: { userId: playerId, campaignId } }),
  });

  it.each<[string, 'ACCEPTED' | null, number, string, typeof decline]>([
    ['is refused where the invitation is accepted', 'ACCEPTED', 400, 'Invitation already processed', decline],
    ['says that the invitation was withdrawn', null, 404, WITHDRAWN, decline],
    ['and an accept says that the invitation was withdrawn', null, 404, WITHDRAWN, (id) => accept(id, { characterIds: [] })],
  ])('%s while it waits, and changes nothing', async (_what, by, status, message, answer) => {
    const invite = await invitation(null);
    const where = { id: invite.id };
    const hold = takeRows(prisma, async (tx) => {
      if (by === null) return tx.campaignInvitation.delete({ where });
      await tx.campaignMembership.create({ data: { userId: playerId, campaignId: invite.campaignId, role: 'PLAYER', characterIds: [] } });
      return tx.campaignInvitation.update({ where, data: { status: by } });
    });
    await hold.taken();
    const sent = answer(invite.id).then((res) => res);
    for (let tries = 0; changesWaiting() === 0 && tries < 100; tries += 1) await new Promise((resolve) => { setTimeout(resolve, 20); });
    await hold.letGo();
    const res = await sent;
    expect({ status: res.status, body: res.body as unknown }).toEqual({ status, body: { message } });
    expect(await standing(invite)).toEqual(by === null ? { status: undefined, members: 0 } : { status: by, members: 1 });
  });

  it('and an accept sent together come to one answer', async () => {
    for (let round = 0; round < 5; round += 1) {
      const invite = await invitation(null);
      const [accepted, declined] = await Promise.all([accept(invite.id, { characterIds: [] }), decline(invite.id)]);
      expect([accepted.status, declined.status].sort()).toEqual([200, 400]);
      expect(await standing(invite)).toEqual(accepted.status === 200 ? { status: 'ACCEPTED', members: 1 } : { status: 'DECLINED', members: 0 });
    }
  });
});
