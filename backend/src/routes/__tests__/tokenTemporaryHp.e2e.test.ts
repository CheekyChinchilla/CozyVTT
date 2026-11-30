/**
 * A creature's temporary hit points, as Temporary HP... on its token's menu
 * changes them: through the token update route, whose rule they follow.
 *
 * A creature's hit points are its token's, and only the GM changes a token's
 * hit points, its temporary ones included: a player, even one the token names
 * as its controller, is refused. A character's token carries no hit points of
 * its own; its menu grants the character's (character.hp.temporary). A token
 * holds at most 99,999 temporary hit points, the most a grant may give.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { readTokens, toJson } from '../../utils/prisma-json';
import { MAX_TEMPORARY_HIT_POINTS } from '../../utils/rules/hitPoints';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { installPackage, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { TOKEN_NO_TEMPORARY_HIT_POINTS } from '../../validators/tokens';

const app = createTestApp();

let gmId: string;
let playerId: string;
let campaignId: string;
let mapId: string;
let gm: ReturnType<typeof request.agent>;
let player: ReturnType<typeof request.agent>;

const WOLF = randomUUID();
const hp = (temp: number) => ({ current: 11, max: 11, temp });

beforeAll(async () => {
  const gmUser = await createTestUser({ displayName: 'Temp HP GM' });
  const playerUser = await createTestUser({ displayName: 'Temp HP Player' });
  gmId = gmUser.id;
  playerId = playerUser.id;
  campaignId = (await createTestCampaign(gmId, { name: 'Temp HP tokens' })).id;
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gmId, campaignId, role: 'GM', characterIds: [] },
      { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] },
    ],
  });
  // A wolf the GM has handed to the player, as a companion.
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Woods', imageUrl: '/api/assets/maps/none', baseLayerUrl: '/api/assets/maps/none',
      width: 10, height: 10, gridSize: 50, annotations: [],
      tokens: toJson([{
        id: WOLF, name: 'Wolf', imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token',
        visible: true, rotation: 0, conditions: [], metadata: {}, type: 'npc', controlledBy: playerId, hp: hp(0), showHpBar: true,
      }]),
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  gm = request.agent(app);
  player = request.agent(app);
  expect((await gm.post('/api/auth/login').send({ email: gmUser.email, password: TEST_PASSWORD })).status).toBe(200);
  expect((await player.post('/api/auth/login').send({ email: playerUser.email, password: TEST_PASSWORD })).status).toBe(200);
});

afterAll(async () => {
  await prisma.map.deleteMany({ where: { campaignId } });
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

const tokenUrl = () => `/api/campaigns/${campaignId}/maps/${mapId}/tokens/${WOLF}`;
const storedHp = async () =>
  readTokens((await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } })).tokens).find((t) => t.id === WOLF)?.hp;

describe("a creature token's temporary hit points", () => {
  it('are the GM to change', async () => {
    const res = await gm.put(tokenUrl()).send({ hp: hp(7) });
    expect(res.status).toBe(200);
    expect(await storedHp()).toEqual(hp(7));
  });

  it('are refused to a player, even the one the token names as its controller', async () => {
    const res = await player.put(tokenUrl()).send({ hp: hp(30) });
    expect(res.status).toBe(403);
    expect(res.body.message).toBe('Only the GM can update token field: hp');
    expect((await storedHp())?.temp).not.toBe(30);
  });

  it(`hold at most ${MAX_TEMPORARY_HIT_POINTS.toLocaleString('en-US')}`, async () => {
    expect((await gm.put(tokenUrl()).send({ hp: hp(MAX_TEMPORARY_HIT_POINTS) })).status).toBe(200);
    const over = await gm.put(tokenUrl()).send({ hp: hp(MAX_TEMPORARY_HIT_POINTS + 1) });
    expect(over.status).toBe(400);
    expect((await storedHp())?.temp).toBe(MAX_TEMPORARY_HIT_POINTS);
  });
});

// A token's layer is the GM's to change too, and the refusal says who may.
describe("a creature token's layer", () => {
  it('is refused to the player who controls it, naming the GM', async () => {
    const res = await player.put(tokenUrl()).send({ layer: 'spirit' });
    expect(res.status).toBe(403);
    expect(res.body.message).toBe('Only the GM can change token layer');
  });
});

// A creature's temporary hit points follow the system its stat block is read
// as (creatureTemporaryHitPoints in game-systems/registry.ts), as its rolls
// do, and the campaign's system only where the stat block names none.
describe("a creature token's temporary hit points, by its stat block", () => {
  const PACKAGE = 'pkg-temporary-hp';
  const block = (gameSystem: string | undefined) => ({
    ...(gameSystem === undefined ? {} : { gameSystem }), ac: 12, speed: '30 ft.', abilities: { str: 10, dex: 12, con: 10, int: 10, wis: 10, cha: 10 },
  });
  const campaigns: string[] = [];

  beforeAll(async () => {
    await uninstallPackage(PACKAGE);
    await installPackage(PACKAGE);
  });
  afterAll(async () => {
    await prisma.map.deleteMany({ where: { campaignId: { in: campaigns } } });
    await cleanupCampaigns(campaigns);
    await uninstallPackage(PACKAGE);
  });

  /** A map of a new campaign on `system`, with one creature token whose stat block names `label` and whose hit points hold `temp`. */
  async function creatureIn(system: string | null, label: string | undefined, temp = 0): Promise<{ url: string; tokens: string; stored: () => Promise<unknown> }> {
    const id = (await createTestCampaign(gmId, { name: 'Temp HP by stat block', gameSystem: system })).id;
    campaigns.push(id);
    await prisma.campaignMembership.create({ data: { userId: gmId, campaignId: id, role: 'GM', characterIds: [] } });
    const map = await prisma.map.create({
      data: {
        campaignId: id, name: 'Marsh', imageUrl: '/api/assets/maps/none', baseLayerUrl: '/api/assets/maps/none', width: 10, height: 10, gridSize: 50, annotations: [],
        tokens: toJson([{
          id: 'creature-1', name: 'Bog lurker', imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token',
          visible: true, rotation: 0, conditions: [], metadata: {}, type: 'npc', controlledBy: null, hp: hp(temp), showHpBar: true, statBlock: block(label),
        }]),
      },
    });
    return {
      url: `/api/campaigns/${id}/maps/${map.id}/tokens/creature-1`,
      tokens: `/api/campaigns/${id}/maps/${map.id}/tokens`,
      stored: async () => readTokens((await prisma.map.findUniqueOrThrow({ where: { id: map.id }, select: { tokens: true } })).tokens)[0]?.hp,
    };
  }

  it.each<[string, string | null, string | undefined]>([
    ['a Horror d100 creature in a 5E campaign', 'FIFTH_EDITION', 'HORROR_D100'],
    ['an unlabelled creature in a Horror d100 campaign', 'HORROR_D100', undefined],
    ['a creature of an installed game system, in its campaign', PACKAGE, PACKAGE],
    ['a creature labelled with a game system not installed here', null, 'pkg-not-installed-here'],
  ])('are refused to %s, and nothing is stored', async (_name, system, label) => {
    const creature = await creatureIn(system, label);
    const res = await gm.put(creature.url).send({ hp: hp(5) });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Validation Error', message: TOKEN_NO_TEMPORARY_HIT_POINTS });
    expect(await creature.stored()).toEqual(hp(0));
  });

  it.each<[string, string | null, string | undefined]>([
    ['a 5E creature in a Horror d100 campaign', 'HORROR_D100', 'FIFTH_EDITION'],
    ['a Fantasy d20 creature in a campaign with no system', null, 'FANTASY_D20'],
    ['an unlabelled creature in a campaign with no system', null, undefined],
  ])('are given to %s', async (_name, system, label) => {
    const creature = await creatureIn(system, label);
    expect((await gm.put(creature.url).send({ hp: hp(5) })).status).toBe(200);
    expect(await creature.stored()).toEqual(hp(5));
  });

  it('may be taken down, and not raised, on a creature that holds some where its stat block keeps none', async () => {
    const creature = await creatureIn('FIFTH_EDITION', 'HORROR_D100', 6);
    expect((await gm.put(creature.url).send({ hp: hp(7) })).status).toBe(400);
    expect((await gm.put(creature.url).send({ hp: hp(2) })).status).toBe(200);
    expect(await creature.stored()).toEqual(hp(2));
  });

  it('follow the stat block sent with them', async () => {
    const creature = await creatureIn('FIFTH_EDITION', 'FIFTH_EDITION');
    expect((await gm.put(creature.url).send({ hp: hp(5), statBlock: block('HORROR_D100') })).status).toBe(400);
    expect((await gm.put(creature.url).send({ hp: hp(5), statBlock: block('FANTASY_D20') })).status).toBe(200);
  });

  it('are refused to a creature placed with them where its stat block keeps none, and given where it keeps them', async () => {
    const creature = await creatureIn('FIFTH_EDITION', undefined);
    const placed = (statBlock: object, temp: number) => gm.post(creature.tokens).send({ name: 'Bog lurker', imageUrl: '', position: { x: 3, y: 3 }, type: 'npc', hp: hp(temp), statBlock });
    const refused = await placed(block('HORROR_D100'), 4);
    expect(refused.status).toBe(400);
    expect(refused.body).toEqual({ error: 'Validation Error', message: TOKEN_NO_TEMPORARY_HIT_POINTS });
    expect((await placed(block('HORROR_D100'), 0)).status).toBe(201);
    expect((await placed(block('FIFTH_EDITION'), 4)).status).toBe(201);
  });
});
