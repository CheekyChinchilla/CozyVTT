/**
 * Moving tokens between maps, and writing a map's tokens under load.
 *
 * A move used to be a copy to the target map followed by a delete from the
 * source, one pair of requests per token, all fired at once. Both routes
 * read the map's token list, changed it in memory and wrote the whole list
 * back with nothing serialising them, so parallel requests overwrote each
 * other: every request answered success while some tokens ended on neither
 * map and others on both. The copy also gave the token a new id (a combatant
 * dropped out of the order) and, through the create route's defaults, handed
 * a character's token back to its owner after the GM had taken control away.
 *
 * One request now moves a set of tokens in one transaction under a lock on
 * both maps, keeping each token exactly as stored; and every write to a
 * map's tokens takes that lock, so parallel adds and deletes keep every
 * token.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { readTokens } from '../../utils/prisma-json';
import { getState, setState, clearState } from '../../websocket/initiativeState';
import {
  prisma,
  createTestUser,
  createTestCampaign,
  cleanupUsers,
  cleanupCampaigns,
  TEST_PASSWORD,
} from '../../__tests__/helpers/db';

const app = createTestApp();

describe('tokens between maps', () => {
  let gmId: string;
  let playerId: string;
  let campaignId: string;
  let sourceId: string;
  let targetId: string;
  let gm: ReturnType<typeof request.agent>;

  const base = { imageUrl: '', size: { width: 1, height: 1 }, layer: 'token', visible: true, rotation: 0, conditions: [], metadata: {} };
  const tokensOf = async (mapId: string) => {
    const row = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } });
    return readTokens(row.tokens);
  };
  const seedSource = () =>
    prisma.map.update({
      where: { id: sourceId },
      data: {
        tokens: [
          // A character's token whose controller the GM set to none, with a
          // stat block written before token validation existed.
          { ...base, id: 'aldra', name: 'Aldra', position: { x: 18, y: 14 }, size: { width: 2, height: 2 }, controlledBy: null, characterId: null, statBlock: { ac: 12, abilities: { str: 99 } }, hp: { current: 3, max: 30, temp: 0 } },
          { ...base, id: 'goblin', name: 'Goblin', position: { x: 2, y: 2 }, controlledBy: null },
          { ...base, id: 'stays', name: 'Stays', position: { x: 3, y: 3 }, controlledBy: playerId },
        ],
      },
    });

  beforeAll(async () => {
    const gmUser = await createTestUser({ displayName: 'Move GM' });
    const playerUser = await createTestUser({ displayName: 'Move Player' });
    gmId = gmUser.id;
    playerId = playerUser.id;
    campaignId = (await createTestCampaign(gmId, { name: 'Token Moves' })).id;
    await prisma.campaignMembership.createMany({
      data: [
        { userId: gmId, campaignId, role: 'GM', characterIds: [] },
        { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
      ],
    });
    const mapData = (name: string, width: number, height: number) => ({
      campaignId, name, imageUrl: '/api/assets/maps/placeholder', baseLayerUrl: '/api/assets/maps/placeholder',
      width, height, gridSize: 50, annotations: [], tokens: [],
    });
    sourceId = (await prisma.map.create({ data: mapData('Source', 20, 16) })).id;
    targetId = (await prisma.map.create({ data: mapData('Target', 10, 10) })).id;
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: sourceId } });
    gm = request.agent(app);
    await gm.post('/api/auth/login').send({ email: gmUser.email, password: TEST_PASSWORD });
  });

  beforeEach(async () => {
    clearState(campaignId);
    await seedSource();
    await prisma.map.update({ where: { id: targetId }, data: { tokens: [] } });
  });

  afterAll(async () => {
    clearState(campaignId);
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
    await prisma.map.deleteMany({ where: { campaignId } });
    await cleanupCampaigns([campaignId]);
    await cleanupUsers([gmId, playerId]);
    await prisma.$disconnect();
  });

  const signedIn = async (userId: string) => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD });
    return agent;
  };

  const move = (tokenIds: string[], targetMapId = targetId) =>
    gm.post(`/api/campaigns/${campaignId}/maps/${sourceId}/tokens/move`).send({ tokenIds, targetMapId });

  describe('POST /maps/:id/tokens/move', () => {
    it('moves the tokens as they are stored, under their own ids, and clamps them onto the target', async () => {
      const res = await move(['aldra', 'goblin']);
      expect(res.status).toBe(200);
      expect(res.body.moved.map((t: { id: string }) => t.id).sort()).toEqual(['aldra', 'goblin']);

      const target = await tokensOf(targetId);
      const aldra = target.find((t) => t.id === 'aldra');
      expect(aldra).toMatchObject({
        controlledBy: null,
        statBlock: { ac: 12, abilities: { str: 99 } },
        hp: { current: 3, max: 30, temp: 0 },
        // 18,14 on a 20x16 map; a 2x2 token on a 10x10 map fits at 8,8 at most.
        position: { x: 8, y: 8 },
      });
      expect(target.find((t) => t.id === 'goblin')?.position).toEqual({ x: 2, y: 2 });
      expect((await tokensOf(sourceId)).map((t) => t.id)).toEqual(['stays']);
    });

    it('gives a token another id where one on the target map has its own, and keeps both', async () => {
      const theirs = { ...base, id: 'goblin', name: 'Goblin of the target', position: { x: 7, y: 7 }, controlledBy: null };
      await prisma.map.update({ where: { id: targetId }, data: { tokens: [theirs] } });
      const entry = (tokenId: string, mapId: string, name: string) => ({
        tokenId, mapId, name, imageUrl: '', initiative: 10, hp: null, type: 'npc' as const, disposition: null, characterId: null,
      });
      setState(campaignId, { active: true, round: 2, currentTokenId: 'goblin', combatants: [entry('goblin', sourceId, 'Goblin'), entry('aldra', sourceId, 'Aldra')] });

      const res = await move(['goblin', 'aldra']);
      expect(res.status).toBe(200);
      const came = (await tokensOf(targetId)).filter((t) => t.name !== theirs.name);
      expect(await tokensOf(targetId)).toEqual(expect.arrayContaining([theirs]));
      expect(came.map((t) => t.name)).toEqual(['Aldra', 'Goblin']);
      const [aldra, goblin] = came;
      expect([aldra.id, goblin.id === 'goblin']).toEqual(['aldra', false]);
      expect(res.body.moved).toEqual(came);
      expect((await tokensOf(sourceId)).map((t) => t.id)).toEqual(['stays']);
      // The one in the order is the one that moved, whose turn it is still.
      expect(getState(campaignId)).toMatchObject({
        currentTokenId: goblin.id, combatants: [{ tokenId: goblin.id, mapId: targetId }, { tokenId: 'aldra', mapId: targetId }],
      });
    });

    it('leaves the order as it is where it is the other map\'s token of that id that is in it', async () => {
      const theirs = { ...base, id: 'goblin', name: 'Goblin of the target', position: { x: 7, y: 7 }, controlledBy: null };
      await prisma.map.update({ where: { id: targetId }, data: { tokens: [theirs] } });
      const inOrder = [{ tokenId: 'goblin', mapId: targetId, name: theirs.name, imageUrl: '', initiative: 10, hp: null, type: 'npc' as const, disposition: null, characterId: null }];
      setState(campaignId, { active: true, round: 2, currentTokenId: 'goblin', combatants: inOrder });

      expect((await move(['goblin'])).status).toBe(200);
      expect(getState(campaignId)).toMatchObject({ currentTokenId: 'goblin', combatants: inOrder });
    });

    it.each([
      ['a null side', { x: null, y: 1 }],
      ['sides that are text', { x: '3', y: '1' }],
    ])('carries a token stored with %s as it is stored, and sends it to no player', async (_name, position) => {
      const lost = { ...base, id: 'lost', name: 'Lost', position, controlledBy: playerId };
      await prisma.map.update({ where: { id: sourceId }, data: { tokens: [lost] } });

      const res = await move(['lost']);
      expect(res.status).toBe(200);
      expect(res.body.moved).toEqual([expect.objectContaining({ id: 'lost', position })]);
      expect(await tokensOf(targetId)).toEqual([lost]);
      expect(await tokensOf(sourceId)).toEqual([]);

      await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: targetId } });
      try {
        const player = await signedIn(playerId);
        const seen = await player.get(`/api/campaigns/${campaignId}/maps/${targetId}`);
        expect(seen.status).toBe(200);
        expect(seen.body.map.tokens).toEqual([]);
      } finally {
        await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: sourceId } });
      }
    });

    it('moves nothing when a token named is not on the map', async () => {
      const res = await move(['goblin', 'missing']);
      expect(res.status).toBe(404);
      expect(res.body.message).toMatch(/missing/);
      expect((await tokensOf(sourceId)).map((t) => t.id).sort()).toEqual(['aldra', 'goblin', 'stays']);
      expect(await tokensOf(targetId)).toEqual([]);
    });

    it('refuses a target outside the campaign, and the map itself', async () => {
      const other = await createTestCampaign(gmId, { name: 'Elsewhere' });
      const foreign = await prisma.map.create({
        data: { campaignId: other.id, name: 'Foreign', imageUrl: '/x', baseLayerUrl: '/x', width: 10, height: 10, gridSize: 50, annotations: [], tokens: [] },
      });
      try {
        expect((await move(['goblin'], foreign.id)).status).toBe(404);
        expect((await move(['goblin'], sourceId)).status).toBe(400);
        expect((await tokensOf(sourceId)).some((t) => t.id === 'goblin')).toBe(true);
      } finally {
        await prisma.map.deleteMany({ where: { campaignId: other.id } });
        await cleanupCampaigns([other.id]);
      }
    });

    it('takes a combatant along, so the order follows the token to its new map', async () => {
      setState(campaignId, {
        active: false,
        currentTokenId: null,
        round: 1,
        combatants: [{ tokenId: 'goblin', mapId: sourceId, name: 'Goblin', imageUrl: '', initiative: 12, hp: null, type: 'npc', disposition: null }],
      } as never);
      expect((await move(['goblin'])).status).toBe(200);
      expect(getState(campaignId).combatants[0]).toMatchObject({ tokenId: 'goblin', mapId: targetId });
    });

    it('is the GM\'s alone', async () => {
      const player = await signedIn(playerId);
      const res = await player.post(`/api/campaigns/${campaignId}/maps/${sourceId}/tokens/move`).send({ tokenIds: ['stays'], targetMapId: targetId });
      expect(res.status).toBe(403);
    });
  });

  describe('a map\'s tokens under parallel writes', () => {
    it('keeps every token when ten are added at once', async () => {
      await prisma.map.update({ where: { id: targetId }, data: { tokens: [] } });
      const results = await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          gm.post(`/api/campaigns/${campaignId}/maps/${targetId}/tokens`).send({ name: `Rat ${i}`, position: { x: i, y: 0 } })
        )
      );
      expect(results.every((r) => r.status === 201)).toBe(true);
      expect((await tokensOf(targetId)).length).toBe(10);
    });

    it('keeps the rest when several are deleted at once', async () => {
      await prisma.map.update({
        where: { id: targetId },
        data: { tokens: Array.from({ length: 10 }, (_, i) => ({ ...base, id: `rat-${i}`, name: `Rat ${i}`, position: { x: i, y: 0 }, controlledBy: null })) },
      });
      const results = await Promise.all(
        Array.from({ length: 5 }, (_, i) => gm.delete(`/api/campaigns/${campaignId}/maps/${targetId}/tokens/rat-${i}`))
      );
      expect(results.every((r) => r.status === 200)).toBe(true);
      expect((await tokensOf(targetId)).map((t) => t.id).sort()).toEqual(['rat-5', 'rat-6', 'rat-7', 'rat-8', 'rat-9']);
    });
  });
});
