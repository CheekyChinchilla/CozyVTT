/**
 * A list, or a question about a whole campaign, reads no more of its large
 * columns at once than it needs.
 *
 * A character sheet, a map's tokens, a campaign's vibe settings and a paused
 * session's saved state may each run to a megabyte, and a member may have any
 * number of them. Each of these read every such row of a campaign, or of the
 * instance, whole and together, for a few small fields of it.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { largestAnswerDuring } from '../../__tests__/helpers/statements';
import { assetUsageFor, usedByOthersThan } from '../../services/assetUsage';
import { changeAsJudged, groundsFor, noteOthersUses } from '../../services/assetGrounds';
import { canReadAsset, canReferenceAsset } from '../../services/permissions';
import { getSpiritVisibility, getSpiritVisibilityAcrossCampaigns, getSpiritVisibilityBatch } from '../../utils/spirit-layer';

jest.setTimeout(60000);

/** A text as large as most of what a large row holds here, in characters. */
const LARGE = 'x'.repeat(100_000);
/** More than any of the small fields asked for come to, and less than one large row. */
const SMALL = 40_000;

const app = createTestApp();
const agents: Record<string, ReturnType<typeof request.agent>> = {};
const userIds: string[] = [];
const campaignIds: string[] = [];
let gmId: string;
let playerId: string;
let adminId: string;
let pictureId: string;
let trackId: string;

const member = (userId: string, campaignId: string, role: 'GM' | 'PLAYER', characterIds: string[] = []) =>
  prisma.campaignMembership.create({ data: { userId, campaignId, role, characterIds } });

const token = (id: string, over: Record<string, unknown> = {}) => ({
  id, name: id, imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: null,
  rotation: 0, conditions: [], metadata: {}, notes: LARGE, ...over,
});

const mapIn = (campaignId: string, name: string, tokens: unknown[]) => prisma.map.create({
  data: { campaignId, name, imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, annotations: [], tokens: tokens as object[] },
});

beforeAll(async () => {
  for (const [who, role] of [['gm', 'USER'], ['player', 'USER'], ['admin', 'ADMIN']] as const) {
    const user = await createTestUser({ displayName: `Large rows ${who}`, role });
    userIds.push(user.id);
    agents[who] = request.agent(app);
    await agents[who].post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD }).expect(200);
  }
  [gmId, playerId, adminId] = userIds;

  const asset = (type: 'TOKEN' | 'AUDIO', name: string) => prisma.asset.create({
    data: { type, scope: 'USER', uploadedById: playerId, filename: name, originalName: name, mimeType: type === 'TOKEN' ? 'image/png' : 'audio/ogg', fileSize: 1, filePath: `/nonexistent/${name}`, name },
  });
  pictureId = (await asset('TOKEN', 'ogre.png')).id;
  trackId = (await asset('AUDIO', 'rain.ogg')).id;
  const picture = `/api/assets/tokens/${pictureId}`;

  for (let i = 0; i < 6; i += 1) {
    const campaign = await createTestCampaign(gmId, { name: `Large rows ${i}` });
    campaignIds.push(campaign.id);
    await member(gmId, campaign.id, 'GM');
    await member(playerId, campaign.id, 'PLAYER');
    const map = await mapIn(campaign.id, `Table ${i}`, [
      token('ogre', { imageUrl: picture }),
      token('hero', { imageUrl: picture, controlledBy: playerId }),
      ...(i === 2 ? [token('ghost', { controlledBy: playerId, layer: 'spirit' })] : []),
      ...(i === 3 ? [token('shade', { controlledBy: gmId, layer: 'spirit' })] : []),
    ]);
    await prisma.campaign.update({
      where: { id: campaign.id },
      data: {
        currentMapId: map.id,
        vibeSettings: {
          enabled: true, note: LARGE, atmosphereAudio: { assetId: trackId, volume: 0.5, loop: true },
          periods: [{ name: 'dawn', hue: '#ffffff', filter: 'none', audio: i === 0 ? trackId : null }],
        },
      },
    });
    await prisma.session.create({ data: { campaignId: campaign.id, sessionNumber: 1, startedAt: new Date(Date.now() + 1000 * i), savedState: { tokens: LARGE } } });
  }
});

afterAll(async () => {
  await prisma.asset.deleteMany({ where: { uploadedById: { in: userIds } } });
  await cleanupCampaigns(campaignIds);
  await cleanupUsers(userIds);
  await prisma.$disconnect();
});

describe('lists of campaigns', () => {
  it('leaves the vibe settings out of a member\'s, and gives them with the campaign', async () => {
    const { result, largest } = await largestAnswerDuring(() => agents.player.get('/api/campaigns').expect(200));
    expect(largest).toBeLessThan(SMALL);
    const listed = (result.body.campaigns as Array<Record<string, unknown>>).filter(({ id }) => campaignIds.includes(String(id)));
    expect(listed).toHaveLength(6);
    for (const campaign of listed) {
      expect(campaign).not.toHaveProperty('vibeSettings');
      expect(campaign).toMatchObject({ userRole: 'PLAYER', characterIds: [], currentVibe: null, status: 'PREPARATION' });
      expect(campaign.memberships).toHaveLength(2);
    }
    const one = await agents.player.get(`/api/campaigns/${campaignIds[0]}`).expect(200);
    expect(one.body.campaign.vibeSettings.periods[0].name).toBe('dawn');
  });

  it('leaves them out of an administrator\'s', async () => {
    const { result } = await largestAnswerDuring(() => agents.admin.get('/api/campaigns/admin/all').expect(200));
    const listed = (result.body.campaigns as Array<Record<string, unknown>>).filter(({ id }) => campaignIds.includes(String(id)));
    expect(listed).toHaveLength(6);
    for (const campaign of listed) {
      expect(campaign).not.toHaveProperty('vibeSettings');
      expect(campaign).toMatchObject({ owner: { id: gmId }, _count: { memberships: 2, maps: 1, characters: 0 } });
    }
  });

  it('leaves the saved state out of the sessions an administrator is shown', async () => {
    const { result, largest } = await largestAnswerDuring(() => agents.admin.get('/api/admin/activity').expect(200));
    expect(largest).toBeLessThan(LARGE.length);
    const shown = result.body.recentSessions as Array<{ campaign: { id: string } }>;
    expect(shown.some(({ campaign }) => campaignIds.includes(campaign.id))).toBe(true);
    for (const session of shown) expect(session).not.toHaveProperty('savedState');
  });
});

describe('the characters of a campaign', () => {
  const sheet = (hp: number, size: number) => ({ hp: { current: hp, maximum: 50, temporary: 0 }, notes: 'x'.repeat(size) });

  it('are read so many at a time as their sizes allow, each with its hit points', async () => {
    const sizes = [200_000, 200_000, 200_000, 700_000, 1_000, 200_000];
    const made = [];
    for (const [i, size] of sizes.entries()) {
      made.push(await prisma.character.create({
        data: { userId: playerId, campaignId: campaignIds[0], name: `Hero ${i}`, gameSystem: 'FIFTH_EDITION', data: sheet(10 + i, size) },
      }));
    }
    await prisma.campaignMembership.update({
      where: { userId_campaignId: { userId: playerId, campaignId: campaignIds[0] } }, data: { characterIds: made.map(({ id }) => id) },
    });
    const { result, largest } = await largestAnswerDuring(() => agents.player.get(`/api/campaigns/${campaignIds[0]}/characters`).expect(200));
    // The largest sheet, and nothing beside it.
    expect(largest).toBeLessThan(720_000);
    const mine = (result.body.roster as Array<{ userId: string; characters: Array<Record<string, unknown>> }>).find(({ userId }) => userId === playerId)!;
    expect(mine.characters.map(({ name }) => name).sort()).toEqual(made.map(({ name }) => name));
    for (const [i, { id, name }] of made.entries()) {
      expect(mine.characters.find((c) => c.id === id)).toEqual({ id, name, userId: playerId, tokenImageUrl: null, gameSystem: 'FIFTH_EDITION', hp: { current: 10 + i, max: 50, temp: 0 } });
    }
  });

  it('are not read whole to be brought along with an accepted invitation', async () => {
    const joined = await createTestCampaign(gmId, { name: 'Large rows joined', gameSystem: 'FIFTH_EDITION' });
    campaignIds.push(joined.id);
    const heroes = await Promise.all([1, 2, 3].map((i) => prisma.character.create({ data: { userId: playerId, name: `Guest ${i}`, gameSystem: 'FIFTH_EDITION', data: sheet(i, 400_000) } })));
    const invite = await prisma.campaignInvitation.create({ data: { campaignId: joined.id, userId: playerId } });
    const { largest } = await largestAnswerDuring(() => agents.player.post(`/api/invitations/${invite.id}/accept`).send({ characterIds: heroes.map(({ id }) => id) }).expect(200));
    // One sheet at a time, as what was the last GM's is cleared from it.
    expect(largest).toBeLessThan(450_000);
    expect(await prisma.character.count({ where: { campaignId: joined.id } })).toBe(3);
  });
});

describe('what uses a file', () => {
  it('names every map with it on a token, and how many there have it, from the pictures alone', async () => {
    const { result, largest } = await largestAnswerDuring(() => assetUsageFor(pictureId, { userId: adminId, isAdmin: true }));
    expect(largest).toBeLessThan(SMALL);
    expect(result.usage.map(({ kind, name, count, campaignName }) => ({ kind, name, count, campaignName })).sort((a, b) => a.name!.localeCompare(b.name!)))
      .toEqual([0, 1, 2, 3, 4, 5].map((i) => ({ kind: 'token', name: `Table ${i}`, count: 2, campaignName: `Large rows ${i}` })));
  });

  it('tells a player of their own tokens at their tables', async () => {
    const { result, largest } = await largestAnswerDuring(() => assetUsageFor(pictureId, { userId: playerId, isAdmin: false }));
    expect(largest).toBeLessThan(SMALL);
    expect(result.usage).toHaveLength(6);
    for (const use of result.usage) expect(use).toMatchObject({ kind: 'token', count: 1 });
  });

  it('names the track a campaign plays and the periods that play it', async () => {
    const { result, largest } = await largestAnswerDuring(() => assetUsageFor(trackId, { userId: adminId, isAdmin: true }));
    expect(largest).toBeLessThan(SMALL);
    expect(result.usage.filter(({ kind }) => kind === 'campaignSetting').map(({ name }) => name).sort()).toEqual([0, 1, 2, 3, 4, 5].map((i) => `Large rows ${i}`));
    expect(result.usage.filter(({ kind }) => kind === 'vibePeriod')).toEqual([{ kind: 'vibePeriod', name: 'dawn', campaignId: campaignIds[0], campaignName: 'Large rows 0', count: 1 }]);
  });

  it('is asked, for a delete, of whose tokens have it and nothing else of them', async () => {
    const { result, largest } = await largestAnswerDuring(async () => {
      const judged = await groundsFor({ assetId: pictureId, userId: playerId, isAdmin: false, removes: true, stillSentBy: async () => undefined });
      await noteOthersUses(judged);
      return [await usedByOthersThan(pictureId, playerId), await changeAsJudged(judged, async () => 'changed')];
    });
    expect(largest).toBeLessThan(SMALL);
    expect(result).toEqual([true, 'changed']);
  });

  it('is asked, for who may see it, from the pictures alone', async () => {
    const facts = { id: pictureId, type: 'TOKEN' as const, scope: 'USER' as const, uploadedById: playerId, campaignId: null };
    const { result, largest } = await largestAnswerDuring(() => canReadAsset(facts, gmId, false));
    expect(largest).toBeLessThan(SMALL);
    expect(result).toBe(true);
  });

  it('is asked, for an address a campaign already stores, without its tokens being read', async () => {
    const strangers = await prisma.asset.create({
      data: { type: 'TOKEN', scope: 'USER', uploadedById: adminId, filename: 'x.png', originalName: 'x.png', mimeType: 'image/png', fileSize: 1, filePath: '/nonexistent/x.png', name: 'x' },
    });
    const stored = `/api/assets/tokens/${strangers.id}`;
    const map = await mapIn(campaignIds[1], 'Old address', [token('old', { imageUrl: stored })]);
    const { result, largest } = await largestAnswerDuring(async () => [
      await canReferenceAsset(stored, gmId, undefined, campaignIds[1]),
      await canReferenceAsset(stored, gmId, undefined, campaignIds[2]),
    ]);
    await prisma.map.delete({ where: { id: map.id } });
    expect(largest).toBeLessThan(SMALL);
    expect(result).toEqual([true, false]);
  });
});

describe('who has crossed into the spirit realm', () => {
  it('is read from the tokens they control alone', async () => {
    const { result, largest } = await largestAnswerDuring(async () => ({
      across: [...(await getSpiritVisibilityAcrossCampaigns(playerId, campaignIds.slice(0, 6))).values()],
      one: await getSpiritVisibility(campaignIds[2], playerId),
      batch: (await getSpiritVisibilityBatch(campaignIds[3], [playerId, gmId])),
    }));
    expect(largest).toBeLessThan(SMALL);
    expect(result.across.filter(Boolean)).toHaveLength(1);
    expect(result.one).toBe(true);
    expect([result.batch.get(playerId), result.batch.get(gmId)]).toEqual([false, true]);
  });
});
