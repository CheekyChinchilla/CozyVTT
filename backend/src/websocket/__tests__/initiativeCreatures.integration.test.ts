/**
 * What `initiative.roll` gives a creature's token, from the stat block the
 * server holds, as creatureInitiativeIn (game-systems/registry.ts) settles
 * it; the table in game-systems/__tests__/fixtures/statBlockReadings.json
 * holds the rule for every pair, and these hold the live table to it.
 *
 * The stat block is read as the system its label names, where the server
 * holds it, and as the campaign's where it names none (a 5E stat block in
 * a package campaign, where every creature made before the package had
 * creatures has no label). A creature keeps that system's rule where its
 * numbers are on the campaign's scale (each system's statBlockScale): a
 * Horror d100 creature is placed at its DEX with no dice in a Horror d100
 * campaign, as a character is, and so is one whose stat block names no
 * system there; 5E creatures roll from their Dexterity in a 5E, Fantasy
 * d20 or package campaign; Fantasy d20 creatures roll a plain d20. A
 * creature on the other scale rolls a plain d20: a Horror d100 one in any
 * other campaign, and any other in a Horror d100 campaign. A creature of
 * an installed package is settled as the package's `creatures.initiative`
 * says only in a campaign on that package: a roll with its values in the
 * placeholders, each rounded down, a field's number, or the default roll,
 * which a stat block keeping no values, or values that give a placeholder
 * no number, rolls too. Labelled with another package, it rolls a plain d20.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { prisma } from '../../config/database';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { toJson } from '../../utils/prisma-json';
import { clearState } from '../initiativeState';
import { installPackage, uninstallPackage } from '../../__tests__/helpers/installedPackage';
import { put } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { LEGACY_GAME_SYSTEMS } from '../../legacy/gameSystemAliases';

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
/** The value an older version labelled a 5E stat block with. */
const OLDER_FIFTH_EDITION = Object.keys(LEGACY_GAME_SYSTEMS).find((old) => LEGACY_GAME_SYSTEMS[old] === 'FIFTH_EDITION');

// The example package, whose creatures roll 1d10 + their Quickness,
// floor(knack / 10); the same with initiative from the Knack field; and
// with no initiative rule.
const PACKAGE_ROLL = `creature-init-roll-${runId}`;
const PACKAGE_FIELD = `creature-init-field-${runId}`;
const PACKAGE_NONE = `creature-init-none-${runId}`;
const PACKAGES = [PACKAGE_ROLL, PACKAGE_FIELD, PACKAGE_NONE];
/** A package creature's stat block: the envelope's neutral values, and its own. */
const packageBlock = (gameSystem: string, values: Record<string, unknown>) =>
  ({ ac: 0, speed: '', abilities: scores(10), gameSystem, values });

/** The tokens each campaign's map holds, by the campaign's game system. */
const TOKENS: Record<string, { id: string; statBlock?: Record<string, unknown> }[]> = {
  HORROR_D100: [
    { id: 'd100-creature', statBlock: statBlock({ gameSystem: 'HORROR_D100', abilities: scores(70) }) },
    { id: 'd100-no-label', statBlock: statBlock({ abilities: scores(70) }) },
    { id: 'd100-fifth-edition-block', statBlock: statBlock({ gameSystem: 'FIFTH_EDITION', abilities: fifthEditionScores }) },
    { id: 'd100-no-dex', statBlock: statBlock({ gameSystem: 'HORROR_D100', abilities: { str: 50 } }) },
    { id: 'd100-no-stat-block' },
    { id: 'd100-unheld-package-block', statBlock: statBlock({ gameSystem: 'no-such-package', abilities: scores(70) }) },
    { id: 'd100-fantasy-block', statBlock: statBlock({ gameSystem: 'FANTASY_D20', abilities: fifthEditionScores }) },
    { id: 'd100-package-block', statBlock: { ac: 0, speed: '', abilities: scores(10), gameSystem: PACKAGE_ROLL, values: { knack: 65 } } },
  ],
  FIFTH_EDITION: [
    { id: 'fifth-creature', statBlock: statBlock({ gameSystem: 'FIFTH_EDITION', abilities: fifthEditionScores }) },
    { id: 'fifth-older-label', statBlock: statBlock({ gameSystem: OLDER_FIFTH_EDITION, abilities: fifthEditionScores }) },
    { id: 'fifth-d100-block', statBlock: statBlock({ gameSystem: 'HORROR_D100', abilities: scores(70) }) },
    { id: 'fifth-unlabelled-block', statBlock: statBlock({ abilities: fifthEditionScores }) },
  ],
  FANTASY_D20: [
    { id: 'fantasy-creature', statBlock: statBlock({ gameSystem: 'FANTASY_D20', abilities: fifthEditionScores }) },
    { id: 'fantasy-fifth-edition-block', statBlock: statBlock({ gameSystem: 'FIFTH_EDITION', abilities: fifthEditionScores }) },
    { id: 'fantasy-d100-block', statBlock: statBlock({ gameSystem: 'HORROR_D100', abilities: scores(70) }) },
  ],
  [PACKAGE_ROLL]: [
    { id: 'package-creature', statBlock: packageBlock(PACKAGE_ROLL, { grit: 40, knack: 65, nerve: 55 }) },
    { id: 'package-out-of-bounds', statBlock: packageBlock(PACKAGE_ROLL, { knack: 400, nerve: 'lots' }) },
    { id: 'package-no-values', statBlock: { ac: 0, speed: '', abilities: scores(10), gameSystem: PACKAGE_ROLL } },
    { id: 'package-values-not-an-object', statBlock: packageBlock(PACKAGE_ROLL, ['knack', 65] as unknown as Record<string, unknown>) },
    { id: 'package-fifth-edition-block', statBlock: statBlock({ gameSystem: 'FIFTH_EDITION', abilities: fifthEditionScores }) },
    { id: 'package-unlabelled-block', statBlock: statBlock({ abilities: fifthEditionScores }) },
    { id: 'package-other-package-block', statBlock: packageBlock(PACKAGE_FIELD, { knack: 65 }) },
    { id: 'package-d100-block', statBlock: statBlock({ gameSystem: 'HORROR_D100', abilities: scores(70) }) },
  ],
  [PACKAGE_FIELD]: [
    { id: 'package-field', statBlock: packageBlock(PACKAGE_FIELD, { knack: 65 }) },
    { id: 'package-field-out-of-bounds', statBlock: packageBlock(PACKAGE_FIELD, { knack: 400 }) },
  ],
  [PACKAGE_NONE]: [
    { id: 'package-none', statBlock: packageBlock(PACKAGE_NONE, { knack: 65 }) },
  ],
};

beforeAll(async () => {
  await installPackage(PACKAGE_ROLL);
  await installPackage(PACKAGE_FIELD, { change: (pkg) => put(pkg, 'creatures.initiative', { kind: 'field', field: 'knack' }) });
  await installPackage(PACKAGE_NONE, { change: (pkg) => put(pkg, 'creatures.initiative', { kind: 'none' }) });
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
  for (const id of PACKAGES) await uninstallPackage(id);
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
    ['a stat block with no DEX', 'd100-no-dex'],
    ['no stat block', 'd100-no-stat-block'],
    ['a stat block naming a game system the server does not hold, read as the campaign\'s', 'd100-unheld-package-block'],
  ])('rolls a plain d20 for %s', async (_label, tokenId) => {
    const { initiative, rolled, stored } = await rollFor('HORROR_D100', tokenId);
    expect(rolled).toMatchObject({ expression: '1d20', result: 5 });
    expect(initiative).toBe(5);
    expect(stored).toBe(1);
  });

  it.each([
    ['a 5E creature', 'd100-fifth-edition-block'],
    ['a Fantasy d20 creature', 'd100-fantasy-block'],
    ['a creature of an installed package', 'd100-package-block'],
  ])('rolls a plain d20 for %s, whose system rolls on another scale', async (_label, tokenId) => {
    const { initiative, rolled, stored } = await rollFor('HORROR_D100', tokenId);
    expect(rolled).toMatchObject({ expression: '1d20', result: 5 });
    expect(initiative).toBe(5);
    expect(stored).toBe(1);
  });
});

describe('initiative.roll for a creature in the other systems', () => {
  it.each([
    ['labelled 5E', 'fifth-creature'],
    ['labelled by an older version', 'fifth-older-label'],
  ])('rolls a 5E creature %s from its Dexterity', async (_label, tokenId) => {
    const { initiative, rolled } = await rollFor('FIFTH_EDITION', tokenId);
    expect(rolled).toMatchObject({ expression: '1d20+2', result: 7 });
    expect(initiative).toBe(7);
  });

  it.each([
    ['5E', 'FIFTH_EDITION', 'fifth-d100-block'],
    ['Fantasy d20', 'FANTASY_D20', 'fantasy-d100-block'],
    ['package', PACKAGE_ROLL, 'package-d100-block'],
  ])('rolls a plain d20 for a Horror d100 creature in a %s campaign, whose rolls are on another scale', async (_label, system, tokenId) => {
    const { initiative, rolled, stored } = await rollFor(system, tokenId);
    expect(rolled).toMatchObject({ expression: '1d20', result: 5 });
    expect(initiative).toBe(5);
    expect(stored).toBe(1);
  });

  it('rolls a creature that names no system in a 5E campaign from its Dexterity', async () => {
    const { initiative, rolled } = await rollFor('FIFTH_EDITION', 'fifth-unlabelled-block');
    expect(rolled).toMatchObject({ expression: '1d20+2', result: 7 });
    expect(initiative).toBe(7);
  });

  it('rolls a 5E creature in a Fantasy d20 campaign from its Dexterity', async () => {
    const { initiative, rolled } = await rollFor('FANTASY_D20', 'fantasy-fifth-edition-block');
    expect(rolled).toMatchObject({ expression: '1d20+2', result: 7 });
    expect(initiative).toBe(7);
  });

  it('rolls a plain d20 for a Fantasy d20 creature', async () => {
    const { initiative, rolled } = await rollFor('FANTASY_D20', 'fantasy-creature');
    expect(rolled).toMatchObject({ expression: '1d20', result: 5 });
    expect(initiative).toBe(5);
  });
});

describe("initiative.roll for a creature of an installed package", () => {
  it("rolls the package's creature roll with the stat block's values in its placeholders", async () => {
    // knack 65: Quickness, floor(knack / 10), is 6; a d10 at 0.2 comes up 3.
    const { initiative, rolled, stored } = await rollFor(PACKAGE_ROLL, 'package-creature');
    expect(rolled).toMatchObject({ expression: '1d10 + 6', result: 9 });
    expect(initiative).toBe(9);
    expect(stored).toBe(1);
  });

  it("rolls a plain d20 where values out of the package's bounds give a placeholder no number", async () => {
    const { initiative, rolled } = await rollFor(PACKAGE_ROLL, 'package-out-of-bounds');
    expect(rolled).toMatchObject({ expression: '1d20', result: 5 });
    expect(initiative).toBe(5);
  });

  it.each([
    ['no values', 'package-no-values'],
    ['values that are no object', 'package-values-not-an-object'],
  ])('rolls a plain d20 for a stat block with %s', async (_label, tokenId) => {
    const { initiative, rolled } = await rollFor(PACKAGE_ROLL, tokenId);
    expect(rolled).toMatchObject({ expression: '1d20', result: 5 });
    expect(initiative).toBe(5);
  });

  it("places a creature at its field's number, with no dice and nothing in the dice log", async () => {
    const { initiative, rolled, stored } = await rollFor(PACKAGE_FIELD, 'package-field');
    expect(rolled).toBeNull();
    expect(initiative).toBe(65);
    expect(stored).toBe(0);
  });

  it('rolls a plain d20 where the field holds a value out of its bounds', async () => {
    const { initiative, rolled } = await rollFor(PACKAGE_FIELD, 'package-field-out-of-bounds');
    expect(rolled).toMatchObject({ expression: '1d20', result: 5 });
    expect(initiative).toBe(5);
  });

  it('rolls a plain d20 where the package gives its creatures no initiative rule', async () => {
    const { initiative, rolled } = await rollFor(PACKAGE_NONE, 'package-none');
    expect(rolled).toMatchObject({ expression: '1d20', result: 5 });
    expect(initiative).toBe(5);
  });

  it('rolls a plain d20 for a stat block labelled with another installed package, never that package\'s field number', async () => {
    const { initiative, rolled } = await rollFor(PACKAGE_ROLL, 'package-other-package-block');
    expect(rolled).toMatchObject({ expression: '1d20', result: 5 });
    expect(initiative).toBe(5);
  });

  it('rolls an unlabelled stat block in a package campaign as a 5E one, from its Dexterity', async () => {
    const { initiative, rolled } = await rollFor(PACKAGE_ROLL, 'package-unlabelled-block');
    expect(rolled).toMatchObject({ expression: '1d20+2', result: 7 });
    expect(initiative).toBe(7);
  });

  it('rolls a 5E creature in a package campaign from its Dexterity', async () => {
    const { initiative, rolled } = await rollFor(PACKAGE_ROLL, 'package-fifth-edition-block');
    expect(rolled).toMatchObject({ expression: '1d20+2', result: 7 });
    expect(initiative).toBe(7);
  });
});
