/**
 * What `initiative.roll` gives a creature's token, from the stat block the
 * server holds, by the rules of the campaign's game system.
 *
 * A Horror d100 creature is placed at its DEX with no dice, as a Horror d100
 * character is, and so is one whose stat block names no system, which was
 * made in its campaign; a stat block of another system, or with no DEX,
 * rolls a plain d20 as before. 5E creatures roll from their Dexterity and Fantasy d20
 * creatures a plain d20, as before.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { prisma } from '../../config/database';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { toJson } from '../../utils/prisma-json';
import { clearState } from '../initiativeState';

jest.setTimeout(20000);

const runId = randomUUID().slice(0, 8);

type State = { combatants: { tokenId: string; initiative: number | null }[] };
type Rolled = { expression: string; result: number };

let server: WsTestServer;
let gmId: string;
let gmCookie: string;
const campaigns: Record<string, { campaignId: string; mapId: string }> = {};

const scores = (dex: number) => ({ str: 50, dex, con: 50, int: 50, wis: 50, cha: 50 });
const fifthEditionScores = { str: 10, dex: 14, con: 10, int: 10, wis: 10, cha: 10 };
const statBlock = (extra: Record<string, unknown>) => ({ ac: 12, speed: '30 ft.', ...extra });

/** The tokens each campaign's map holds, by the campaign's game system. */
const TOKENS: Record<string, { id: string; statBlock?: Record<string, unknown> }[]> = {
  HORROR_D100: [
    { id: 'd100-creature', statBlock: statBlock({ gameSystem: 'HORROR_D100', abilities: scores(70) }) },
    { id: 'd100-no-label', statBlock: statBlock({ abilities: scores(70) }) },
    { id: 'd100-fifth-edition-block', statBlock: statBlock({ gameSystem: 'FIFTH_EDITION', abilities: fifthEditionScores }) },
    { id: 'd100-no-dex', statBlock: statBlock({ gameSystem: 'HORROR_D100', abilities: { str: 50 } }) },
    { id: 'd100-no-stat-block' },
  ],
  FIFTH_EDITION: [
    { id: 'fifth-creature', statBlock: statBlock({ gameSystem: 'FIFTH_EDITION', abilities: fifthEditionScores }) },
    { id: 'fifth-d100-block', statBlock: statBlock({ gameSystem: 'HORROR_D100', abilities: scores(70) }) },
  ],
  FANTASY_D20: [
    { id: 'fantasy-creature', statBlock: statBlock({ gameSystem: 'FANTASY_D20', abilities: fifthEditionScores }) },
  ],
};

beforeAll(async () => {
  const gm = await prisma.user.create({
    data: { email: `init-creatures-gm-${runId}@test.cozyvtt.local`, passwordHash: 'not-used-by-socket-auth', displayName: 'Creature initiative GM' },
  });
  gmId = gm.id;
  const base = { imageUrl: '', size: { width: 1, height: 1 }, layer: 'token', rotation: 0, conditions: [], metadata: {}, visible: true, controlledBy: null, type: 'npc' };
  for (const [gameSystem, tokens] of Object.entries(TOKENS)) {
    const campaign = await prisma.campaign.create({ data: { name: `Creature initiative ${gameSystem} ${runId}`, ownerId: gmId, gameSystem, vibeSettings: {} } });
    await prisma.campaignMembership.create({ data: { userId: gmId, campaignId: campaign.id, role: 'GM', characterIds: [] } });
    const map = await prisma.map.create({
      data: {
        campaignId: campaign.id, name: 'Creature Map', imageUrl: '/api/assets/maps/none', baseLayerUrl: '/api/assets/maps/none',
        width: 10, height: 10, gridSize: 50, annotations: [],
        tokens: toJson(tokens.map((token, i) => ({ ...base, id: token.id, name: `Creature ${i + 1}`, position: { x: i, y: i }, ...(token.statBlock ? { statBlock: token.statBlock } : {}) }))),
      },
    });
    await prisma.campaign.update({ where: { id: campaign.id }, data: { currentMapId: map.id } });
    campaigns[gameSystem] = { campaignId: campaign.id, mapId: map.id };
  }
  server = await createWsTestServer();
  gmCookie = await server.loginAs(gmId);
});

afterAll(async () => {
  await server?.close();
  const ids = Object.values(campaigns).map((c) => c.campaignId);
  await prisma.diceRoll.deleteMany({ where: { campaignId: { in: ids } } });
  await prisma.map.deleteMany({ where: { campaignId: { in: ids } } });
  await prisma.campaign.deleteMany({ where: { id: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: gmId } });
  await prisma.$disconnect();
});

beforeEach(() => { for (const { campaignId } of Object.values(campaigns)) clearState(campaignId); });
afterEach(() => { jest.restoreAllMocks(); });

/**
 * Add a token to its campaign's order as the GM and roll for it, with every
 * die coming up 5, and answer the token's place, the dice roll the GM was
 * sent (null when none came: the server sends it before the new order) and
 * how many initiative rolls were stored.
 */
async function rollFor(gameSystem: string, tokenId: string): Promise<{ initiative: number | null; rolled: Rolled | null; stored: number }> {
  const { campaignId, mapId } = campaigns[gameSystem];
  const gm = await server.connectAndAuth(gmCookie, campaignId);
  try {
    const added = waitForEvent<State>(gm, 'initiative.state');
    gm.emit('initiative.add', { tokenId, mapId });
    await added;
    jest.spyOn(Math, 'random').mockReturnValue(0.2);
    let rolled: Rolled | null = null;
    gm.on('dice.rolled', (roll: Rolled) => { rolled = roll; });
    const placed = waitForEvent<State>(gm, 'initiative.state');
    gm.emit('initiative.roll', { tokenId, mapId });
    const state = await placed;
    const stored = await prisma.diceRoll.count({ where: { campaignId, purpose: { endsWith: 'Initiative' } } });
    await prisma.diceRoll.deleteMany({ where: { campaignId } });
    return { initiative: state.combatants.find((c) => c.tokenId === tokenId)?.initiative ?? null, rolled, stored };
  } finally {
    gm.disconnect();
  }
}

describe('initiative.roll for a creature in a Horror d100 campaign', () => {
  it.each([
    ['a Horror d100 stat block', 'd100-creature'],
    ['a stat block that names no system, made in this campaign', 'd100-no-label'],
  ])('places a creature with %s at its DEX, with no dice and nothing in the dice log', async (_label, tokenId) => {
    const { initiative, rolled, stored } = await rollFor('HORROR_D100', tokenId);
    expect(initiative).toBe(70);
    expect(rolled).toBeNull();
    expect(stored).toBe(0);
  });

  it.each([
    ['a 5E stat block', 'd100-fifth-edition-block'],
    ['a stat block with no DEX', 'd100-no-dex'],
    ['no stat block', 'd100-no-stat-block'],
  ])('rolls a plain d20 for %s, as before', async (_label, tokenId) => {
    const { initiative, rolled, stored } = await rollFor('HORROR_D100', tokenId);
    expect(rolled).toMatchObject({ expression: '1d20', result: 5 });
    expect(initiative).toBe(5);
    expect(stored).toBe(1);
  });
});

describe('initiative.roll for a creature in the other systems, as before', () => {
  it('rolls a 5E creature from its Dexterity', async () => {
    const { initiative, rolled } = await rollFor('FIFTH_EDITION', 'fifth-creature');
    expect(rolled).toMatchObject({ expression: '1d20+2', result: 7 });
    expect(initiative).toBe(7);
  });

  it('rolls a plain d20 for a Horror d100 stat block in a 5E campaign', async () => {
    const { initiative, rolled } = await rollFor('FIFTH_EDITION', 'fifth-d100-block');
    expect(rolled).toMatchObject({ expression: '1d20', result: 5 });
    expect(initiative).toBe(5);
  });

  it('rolls a plain d20 for a Fantasy d20 creature', async () => {
    const { initiative, rolled } = await rollFor('FANTASY_D20', 'fantasy-creature');
    expect(rolled).toMatchObject({ expression: '1d20', result: 5 });
    expect(initiative).toBe(5);
  });
});
