/**
 * Removing a game system package that is in use: what the confirmation is
 * told is on it, and the conversion of everything on it in one transaction
 * once the administrator confirms with the package's id.
 *
 * Characters and character templates become Flexible sheets holding every
 * value, the parts for the GM alone go to a note of the campaign's GM (and
 * are dropped, counted, where there is no GM), campaigns become campaigns
 * with no system, and creatures, token templates and tokens labelled with
 * the package name no system, their values in their notes. Nothing changes
 * when the removal is refused or fails, nothing of the GM's reaches anyone
 * else, and a live table on the campaign is told and keeps working.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomBytes, randomUUID } from 'crypto';
import request from 'supertest';
import type { Socket as ClientSocket } from 'socket.io-client';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { createWsTestServer, waitForEvent, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { installPackage, uninstallPackage, type PackageFile } from '../../__tests__/helpers/installedPackage';
import { push } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { withGmOnlyParts } from '../../__tests__/helpers/gmOnlyPackage';
import { heldPackage } from '../../game-systems/registry';
import { RETIRED_NOT_KEPT } from '../characters';
import * as conversion from '../../game-systems/creatureValues';
import { flexibleCharacterDataSchema } from '../../validators/game-systems/flexible.schema';
import { STAT_BLOCK_LIMITS } from '../../validators/statBlockLimits';
import { ADMIN_MFA_POLICY_MESSAGE, resetAdminMfaPolicyCache } from '../../services/adminMfaPolicy';
import { prisma as appPrisma } from '../../config/database';
import { toJson } from '../../utils/prisma-json';
import logger from '../../utils/logger';

jest.setTimeout(120_000);

const app = createTestApp();
const ROOT = '/api/admin/game-systems';
const DAY = 24 * 60 * 60 * 1000;

type Agent = ReturnType<typeof request.agent>;
type Member = { id: string; agent: Agent };
type Sheet = Record<string, unknown>;

const users: string[] = [];
const campaigns: string[] = [];
const systems: string[] = [];

let server: WsTestServer;
let admin: Member;
let gm: Member;
let owner: Member;
let other: Member;
let spectator: Member;

async function signedIn(displayName: string, role?: 'ADMIN'): Promise<Member> {
  const user = await createTestUser({ displayName, ...(role ? { role } : {}) });
  users.push(user.id);
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  return { id: user.id, agent };
}

/** What the GM wrote in the parts for the GM alone; no other value anywhere is any of these. */
const GM_WROTE = {
  tools: [{ id: 'row-1', tool: 'Rusted through', condition: 'fine', edge: 17 }],
  gm_notes: 'Owes the harbour master a season of pilotage',
  favour: { current: 3 },
};
const GM_TEXTS = ['Rusted through', 'harbour master'];

/** What every reader of the sheet reads. */
const OPEN = {
  name: 'Maren Tolk', calling: 'pilot', grit: 40, knack: 65, nerve: 55, stamina: { current: 6 },
  trades: { caulk: { value: 30 } }, cargo: [{ id: 'c1', text: 'Rope', checked: true }], story: 'Born on the tide flats',
};

const sheetWithGmParts = (): Sheet => JSON.parse(JSON.stringify({ ...OPEN, ...GM_WROTE })) as Sheet;

const creatureValues = { grit: 60, knack: 70, nerve: 40, knacks: [{ id: 'k1', knack_name: 'Climb', value: 70 }] };
const CREATURE_LINES = 'Grit: 60\nKnack: 70\nNerve: 40\nKnacks: Knack Climb, Value 70';

function creatureStatBlock(system: string, notes = 'Lurks under the pier.'): Sheet {
  return { gameSystem: system, values: creatureValues, ac: 0, speed: '', hpMax: 11, notes, abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } };
}

function token(fields: Sheet): Sheet {
  return {
    id: randomUUID(), name: 'Token', imageUrl: '', position: { x: 2, y: 2 }, size: { width: 1, height: 1 }, rotation: 0, layer: 'token',
    visible: true, locked: false, conditions: [], type: 'npc', ...fields,
  };
}

async function newMap(campaignId: string, tokens: Sheet[]) {
  return prisma.map.create({
    data: {
      campaignId, name: 'Quay', imageUrl: '/api/assets/maps/placeholder', baseLayerUrl: '/api/assets/maps/placeholder',
      width: 30, height: 30, gridSize: 50, annotations: toJson([]), wallSegments: toJson([]), tokens: toJson(tokens),
    },
  });
}

/** Everything a removal converts, on a package of its own. */
interface Scene {
  system: string;
  campaignId: string;
  elsewhereId: string;
  characterId: string;
  loneCharacterId: string;
  templateId: string;
  creatureId: string;
  borrowedCreatureId: string;
  labelledElsewhereId: string;
  tokenTemplateId: string;
  mapId: string;
  elsewhereMapId: string;
  creatureTokenId: string;
  plainTokenId: string;
  characterTokenId: string;
}

/**
 * A package with parts for the GM alone, and on it: a campaign with its GM,
 * two players and a spectator; the owner's character in it, with the GM's
 * parts written; another of theirs in no campaign, with the GM's parts
 * written; a character template, holding a GM-only value an older version
 * could have stored; a creature of the campaign named for the package; a
 * 5E creature in the campaign; a creature labelled with the package in
 * another campaign; a token template whose notes are nearly full; and on
 * the campaign's map a creature token labelled with the package, a 5E one
 * and the character's token, with a labelled token on a map of the other
 * campaign.
 */
async function scene(): Promise<Scene> {
  const system = `rm-${randomBytes(6).toString('hex')}`;
  systems.push(system);
  await installPackage(system, { change: withGmOnlyParts });

  const campaign = await createTestCampaign(gm.id, { gameSystem: system, name: 'Harbour table' });
  const elsewhere = await createTestCampaign(gm.id, { name: 'Another table' });
  campaigns.push(campaign.id, elsewhere.id);
  const character = await prisma.character.create({ data: { userId: owner.id, campaignId: campaign.id, name: 'Maren Tolk', gameSystem: system, data: toJson(sheetWithGmParts()) } });
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gm.id, campaignId: campaign.id, role: 'GM', characterIds: [] },
      { userId: owner.id, campaignId: campaign.id, role: 'PLAYER', characterIds: [character.id] },
      { userId: other.id, campaignId: campaign.id, role: 'PLAYER', characterIds: [] },
      { userId: spectator.id, campaignId: campaign.id, role: 'SPECTATOR', characterIds: [] },
      { userId: gm.id, campaignId: elsewhere.id, role: 'GM', characterIds: [] },
    ],
  });
  const lone = await prisma.character.create({ data: { userId: owner.id, name: 'Ilse Varr', gameSystem: system, data: toJson({ ...sheetWithGmParts(), name: 'Ilse Varr' }) } });
  const template = await prisma.characterTemplate.create({
    data: { name: 'Harbour pilot', gameSystem: system, data: toJson({ calling: 'pilot', grit: 40, gm_notes: 'An older version kept this' }), createdById: gm.id },
  });
  const creature = await prisma.creatureTemplate.create({ data: { name: 'Gull', gameSystem: system, campaignId: campaign.id, statBlock: toJson(creatureStatBlock(system)) } });
  const borrowed = await prisma.creatureTemplate.create({
    data: { name: 'Wolf', gameSystem: system, campaignId: campaign.id, statBlock: toJson({ gameSystem: 'FIFTH_EDITION', ac: 13, notes: 'From the SRD shelf' }) },
  });
  const labelledElsewhere = await prisma.creatureTemplate.create({ data: { name: 'Crab', campaignId: elsewhere.id, statBlock: toJson(creatureStatBlock(system, 'Kept from an archive')) } });
  const tokenTemplate = await prisma.tokenTemplate.create({
    data: { name: 'Gull on a post', campaignId: campaign.id, type: 'npc', statBlock: toJson(creatureStatBlock(system, 'g'.repeat(STAT_BLOCK_LIMITS.maxNotesLength - 10))) },
  });
  const creatureToken = token({ name: 'Gull', statBlock: creatureStatBlock(system) });
  const plainToken = token({ name: 'Wolf', statBlock: { gameSystem: 'FIFTH_EDITION', ac: 13 } });
  const characterToken = token({ name: 'Maren', type: 'pc', characterId: character.id, controlledBy: owner.id });
  const map = await newMap(campaign.id, [creatureToken, plainToken, characterToken]);
  await prisma.campaign.update({ where: { id: campaign.id }, data: { currentMapId: map.id } });
  const elsewhereMap = await newMap(elsewhere.id, [token({ name: 'Crab', statBlock: creatureStatBlock(system) })]);
  return {
    system, campaignId: campaign.id, elsewhereId: elsewhere.id, characterId: character.id, loneCharacterId: lone.id, templateId: template.id,
    creatureId: creature.id, borrowedCreatureId: borrowed.id, labelledElsewhereId: labelledElsewhere.id, tokenTemplateId: tokenTemplate.id,
    mapId: map.id, elsewhereMapId: elsewhereMap.id,
    creatureTokenId: String(creatureToken.id), plainTokenId: String(plainToken.id), characterTokenId: String(characterToken.id),
  };
}

/** What a removal may change, as stored. */
async function storedState(at: Scene) {
  return {
    system: await prisma.installedGameSystem.findUnique({ where: { id: at.system } }),
    campaigns: await prisma.campaign.findMany({ where: { id: { in: [at.campaignId, at.elsewhereId] } }, select: { id: true, gameSystem: true, updatedAt: true }, orderBy: { id: 'asc' } }),
    characters: await prisma.character.findMany({ where: { id: { in: [at.characterId, at.loneCharacterId] } }, select: { id: true, gameSystem: true, data: true, updatedAt: true }, orderBy: { id: 'asc' } }),
    template: await prisma.characterTemplate.findUnique({ where: { id: at.templateId }, select: { gameSystem: true, data: true, updatedAt: true } }),
    creatures: await prisma.creatureTemplate.findMany({ where: { id: { in: [at.creatureId, at.borrowedCreatureId, at.labelledElsewhereId] } }, select: { id: true, gameSystem: true, statBlock: true }, orderBy: { id: 'asc' } }),
    tokenTemplate: await prisma.tokenTemplate.findUnique({ where: { id: at.tokenTemplateId }, select: { statBlock: true } }),
    maps: await prisma.map.findMany({ where: { id: { in: [at.mapId, at.elsewhereMapId] } }, select: { id: true, tokens: true }, orderBy: { id: 'asc' } }),
    notes: await prisma.personalNote.findMany({ where: { campaignId: { in: [at.campaignId, at.elsewhereId] } }, select: { userId: true, title: true, content: true } }),
  };
}

const EXPECTED_COUNTS = {
  campaigns: 1,
  characters: 2,
  characterTemplates: 1,
  creatureTemplates: 3,
  tokenTemplates: 1,
  tokens: 2,
  gmOnlyToNotes: 3,
  gmOnlyDropped: 4,
  creatureValuesCut: 0,
  restToGmNotes: 0,
  restToFurtherSheets: 0,
  everyValueToGmNotes: 0,
  notesCreated: 1,
  furtherCharactersCreated: 0,
  furtherTemplatesCreated: 0,
};

const NOTHING = {
  campaigns: 0, characters: 0, characterTemplates: 0, creatureTemplates: 0, tokenTemplates: 0, tokens: 0,
  gmOnlyToNotes: 0, gmOnlyDropped: 0, creatureValuesCut: 0, restToGmNotes: 0, restToFurtherSheets: 0, everyValueToGmNotes: 0,
  notesCreated: 0, furtherCharactersCreated: 0, furtherTemplatesCreated: 0,
};

const removal = (system: string) => admin.agent.get(`${ROOT}/${system}/removal`);
const remove = (system: string, body?: Sheet) => (body === undefined ? admin.agent.delete(`${ROOT}/${system}`) : admin.agent.delete(`${ROOT}/${system}`).send(body));

const tokensOf = async (mapId: string): Promise<Sheet[]> => {
  const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } });
  return map.tokens as Sheet[];
};

beforeAll(async () => {
  // As adminGameSystems.e2e.test.ts: the two-factor policy started long ago, so an administrator made now is within it.
  await prisma.systemLog.updateMany({ where: { message: ADMIN_MFA_POLICY_MESSAGE }, data: { createdAt: new Date(Date.now() - 30 * DAY) } });
  if ((await prisma.systemLog.count({ where: { message: ADMIN_MFA_POLICY_MESSAGE } })) === 0) {
    await prisma.systemLog.create({ data: { level: 'INFO', message: ADMIN_MFA_POLICY_MESSAGE, createdAt: new Date(Date.now() - 30 * DAY) } });
  }
  resetAdminMfaPolicyCache();
  // One after another: sign-ins at once are refused as too many password checks.
  admin = await signedIn('Removal admin', 'ADMIN');
  gm = await signedIn('Removal GM');
  owner = await signedIn('Removal owner');
  other = await signedIn('Removal other player');
  spectator = await signedIn('Removal spectator');
  server = await createWsTestServer();
});

afterAll(async () => {
  try {
    await server?.close();
    await prisma.campaign.updateMany({ where: { id: { in: campaigns } }, data: { currentMapId: null } });
    await prisma.map.deleteMany({ where: { campaignId: { in: campaigns } } });
    await prisma.character.deleteMany({ where: { userId: { in: users } } });
    await prisma.characterTemplate.deleteMany({ where: { createdById: { in: users } } });
    await prisma.creatureTemplate.deleteMany({ where: { campaignId: { in: campaigns } } });
    for (const system of systems) await uninstallPackage(system);
    await cleanupCampaigns(campaigns);
    await prisma.systemLog.deleteMany({ where: { userId: { in: users } } });
    await cleanupUsers(users);
  } finally {
    await prisma.$disconnect();
  }
});

describe('GET /api/admin/game-systems/:id/removal', () => {
  it('answers every count: what is on the package and what its GM-only values come to', async () => {
    const at = await scene();
    const res = await removal(at.system);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ counts: EXPECTED_COUNTS, inUse: true, unreadable: false });
  });

  it('answers nothing on a package nothing is on, and is for an administrator alone', async () => {
    const system = `rm-${randomBytes(6).toString('hex')}`;
    systems.push(system);
    await installPackage(system);
    expect((await removal(system)).body).toEqual({ counts: NOTHING, inUse: false, unreadable: false });
    for (const member of [gm, owner]) expect((await member.agent.get(`${ROOT}/${system}/removal`)).status).toBe(403);
    expect((await request(app).get(`${ROOT}/${system}/removal`)).status).toBe(401);
    expect((await removal('rm-not-installed')).status).toBe(404);
    expect((await removal('FIFTH_EDITION')).status).toBe(409);
  });
});

describe('DELETE /api/admin/game-systems/:id while something is on the package', () => {
  it('is refused without the id to confirm, with every count, and changes nothing', async () => {
    const at = await scene();
    const before = await storedState(at);
    const res = await remove(at.system);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: 'Conflict',
      message: 'This game system is in use. Nothing was removed. To convert everything on it and remove it, send its id as confirmId.',
      counts: EXPECTED_COUNTS,
    });
    expect(await storedState(at)).toEqual(before);
    expect(heldPackage(at.system)).toBeDefined();
  });

  it('is refused for an id to confirm that is not the package\'s, or not text, and changes nothing', async () => {
    const at = await scene();
    const before = await storedState(at);
    for (const confirmId of [`${at.system}x`, at.system.toUpperCase(), '', 'FIFTH_EDITION']) {
      const res = await remove(at.system, { confirmId });
      expect({ confirmId, status: res.status, body: res.body }).toEqual({
        confirmId, status: 400, body: { error: 'Validation Error', message: 'The id given to confirm the removal is not this game system\'s id. Nothing was removed.' },
      });
    }
    for (const confirmId of [42, null, [at.system], { id: at.system }]) {
      const res = await remove(at.system, { confirmId });
      expect({ status: res.status, body: res.body }).toEqual({ status: 400, body: { error: 'Validation Error', message: 'Send the id of the game system to confirm the removal as confirmId, as text.' } });
    }
    expect(await storedState(at)).toEqual(before);
  });

  it('with the package\'s id converts everything on it in one go, answers what it converted and removes the package', async () => {
    const at = await scene();
    const counted = (await removal(at.system)).body as { counts: typeof EXPECTED_COUNTS };
    const started = new Date();
    const res = await remove(at.system, { confirmId: at.system });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: 'Game system removed', counts: EXPECTED_COUNTS });
    expect(res.body.counts).toEqual(counted.counts);

    // The package is gone, from the database and the registry.
    expect(await prisma.installedGameSystem.findUnique({ where: { id: at.system } })).toBeNull();
    expect(heldPackage(at.system)).toBeUndefined();

    // The campaign has no system; the other campaign was never on it.
    const campaign = await prisma.campaign.findUniqueOrThrow({ where: { id: at.campaignId } });
    expect(campaign.gameSystem).toBeNull();
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: at.elsewhereId } })).gameSystem).toBeNull();

    // The character in the campaign is a Flexible sheet with every open value and the record, and none of the GM's.
    const character = await prisma.character.findUniqueOrThrow({ where: { id: at.characterId } });
    expect(character.gameSystem).toBeNull();
    expect(character.campaignId).toBe(at.campaignId);
    expect(character.name).toBe('Maren Tolk');
    const sheet = flexibleCharacterDataSchema.parse(character.data);
    expect(sheet.converted).toEqual({ gameSystem: at.system, name: 'Brine & Bellows', version: '1.0.0', convertedAt: expect.any(String) });
    expect(new Date(sheet.converted?.convertedAt ?? 0).getTime()).toBeGreaterThanOrEqual(started.getTime() - 1000);
    expect(sheet.sections?.map((section) => [section.id, section.type])).toEqual([
      ['identity-text', 'text'], ['makings-stats', 'stats'], ['wear-stats', 'stats'], ['stamina', 'stats'], ['trades', 'table'], ['cargo', 'list'], ['story', 'text'],
    ]);
    // Strain, which nothing wrote and which starts empty, is 0, as the sheet showed it.
    expect(sheet.sections?.find((section) => section.id === 'wear-stats')).toMatchObject({
      fields: [{ id: 'strain', name: 'Strain', value: 0 }, { id: 'strain-maximum', name: 'Strain, maximum', value: 10 }],
    });
    const open = JSON.stringify(character.data);
    for (const text of GM_TEXTS) expect(open).not.toContain(text);
    expect(open).not.toContain('Favour');

    // The GM's parts are a note of the campaign's GM, titled with the character's name and the package's.
    const notes = await prisma.personalNote.findMany({ where: { campaignId: at.campaignId } });
    expect(notes.map(({ userId, title }) => ({ userId, title }))).toEqual([{ userId: gm.id, title: 'Maren Tolk (Brine & Bellows)' }]);
    expect(notes[0].content).toContain('Tools: Tool Rusted through, Condition Fine, Edge 17');
    expect(notes[0].content).toContain('GM\'s notes: Owes the harbour master a season of pilotage');
    expect(notes[0].content).toContain('Favour owed: 3 of 5');

    // The character in no campaign keeps its open values; its GM's parts had nobody to go to.
    const lone = await prisma.character.findUniqueOrThrow({ where: { id: at.loneCharacterId } });
    expect(lone.gameSystem).toBeNull();
    expect(JSON.stringify(lone.data)).toContain('Ilse Varr');
    for (const text of GM_TEXTS) expect(JSON.stringify(lone.data)).not.toContain(text);
    expect(await prisma.personalNote.count({ where: { content: { contains: 'Ilse Varr' } } })).toBe(0);

    // The template is a Flexible template, with nothing of the GM's.
    const template = await prisma.characterTemplate.findUniqueOrThrow({ where: { id: at.templateId } });
    expect(template.gameSystem).toBeNull();
    expect(flexibleCharacterDataSchema.parse(template.data).sections).toEqual([
      { id: 'identity-text', title: 'Identity', type: 'text', value: 'Calling: Pilot' },
      { id: 'makings-stats', title: 'Makings', type: 'stats', fields: [{ id: 'grit', name: 'Grit', value: 40 }] },
      { id: 'wear-stats', title: 'Wear', type: 'stats', fields: [{ id: 'strain', name: 'Strain', value: 0 }, { id: 'strain-maximum', name: 'Strain, maximum', value: 10 }] },
    ]);
    expect(JSON.stringify(template.data)).not.toContain('An older version kept this');

    // Creatures name no system, their values in their notes; the 5E one keeps its own.
    const creature = await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: at.creatureId } });
    expect(creature.gameSystem).toBeNull();
    expect(creature.statBlock).toEqual({ ac: 0, speed: '', hpMax: 11, notes: `Lurks under the pier.\n\n${CREATURE_LINES}`, abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } });
    const borrowed = await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: at.borrowedCreatureId } });
    expect(borrowed.gameSystem).toBeNull();
    expect(borrowed.statBlock).toEqual({ gameSystem: 'FIFTH_EDITION', ac: 13, notes: 'From the SRD shelf' });
    const elsewhereCreature = await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: at.labelledElsewhereId } });
    expect(elsewhereCreature.statBlock).toMatchObject({ notes: `Kept from an archive\n\n${CREATURE_LINES}` });
    expect(elsewhereCreature.statBlock).not.toHaveProperty('gameSystem');

    // The token template's notes held what fitted, and a further trait the rest.
    const tokenTemplate = await prisma.tokenTemplate.findUniqueOrThrow({ where: { id: at.tokenTemplateId } });
    const templateBlock = tokenTemplate.statBlock as { notes: string; traits: { name: string; description: string }[] };
    expect(templateBlock.notes.length).toBeLessThanOrEqual(STAT_BLOCK_LIMITS.maxNotesLength);
    expect(templateBlock.traits).toEqual([{ name: 'Values (part 2)', description: expect.stringContaining('Knacks: Knack Climb, Value 70') }]);
    expect(`${templateBlock.notes}\n${templateBlock.traits[0].description}`).toContain('Grit: 60');
    expect(tokenTemplate.statBlock).not.toHaveProperty('values');

    // Tokens: the labelled ones, on both maps, converted; the 5E one and the character's untouched.
    const [creatureToken, plainToken, characterToken] = await tokensOf(at.mapId);
    expect(creatureToken.statBlock).toMatchObject({ notes: `Lurks under the pier.\n\n${CREATURE_LINES}` });
    expect(creatureToken.statBlock).not.toHaveProperty('gameSystem');
    expect(creatureToken.statBlock).not.toHaveProperty('values');
    expect(plainToken.statBlock).toEqual({ gameSystem: 'FIFTH_EDITION', ac: 13 });
    expect(characterToken).not.toHaveProperty('statBlock');
    const [elsewhereToken] = await tokensOf(at.elsewhereMapId);
    expect(elsewhereToken.statBlock).not.toHaveProperty('gameSystem');

    // The activity log has a line with the counts.
    const logged = await prisma.systemLog.findMany({ where: { context: { path: ['packageId'], equals: at.system } }, select: { level: true, message: true, userId: true, context: true } });
    expect(logged).toEqual([{
      level: 'WARNING',
      userId: admin.id,
      message: `Removed the game system package ${at.system}, version 1.0.0, and converted what was on it`,
      context: { packageId: at.system, version: '1.0.0', checksum: expect.any(String), ...EXPECTED_COUNTS },
    }]);
  });

  it('writes every value a creature keeps into its notes, one the package has no label for by its stored key, never dropping it', async () => {
    const at = await scene();
    // Values nothing checked when they were stored: a key the package has no part for, and a value of another kind.
    const unchecked = { ...creatureStatBlock(at.system, 'Unchecked'), values: { grit: 'sixty', knack: 70, mystery: 5 } };
    const creature = await prisma.creatureTemplate.create({ data: { name: 'Eel', gameSystem: at.system, campaignId: at.campaignId, statBlock: toJson(unchecked) } });
    const map = await newMap(at.campaignId, [token({ name: 'Eel', statBlock: unchecked })]);
    expect((await remove(at.system, { confirmId: at.system })).status).toBe(200);
    const lines = 'Unchecked\n\nKnack: 70\ngrit: sixty\nmystery: 5';
    expect((await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: creature.id } })).statBlock).toMatchObject({ notes: lines });
    const [placed] = (await prisma.map.findUniqueOrThrow({ where: { id: map.id } })).tokens as { statBlock: Sheet }[];
    expect(placed.statBlock).toMatchObject({ notes: lines });
    expect(placed.statBlock).not.toHaveProperty('values');
  });
});

describe('a package nothing is on', () => {
  it('is removed as before, with no id to confirm', async () => {
    const system = `rm-${randomBytes(6).toString('hex')}`;
    systems.push(system);
    await installPackage(system);
    const res = await remove(system);
    expect(res.status).toBe(204);
    expect(await prisma.installedGameSystem.findUnique({ where: { id: system } })).toBeNull();
  });

  it('is removed with its own id to confirm, and refused with another', async () => {
    const system = `rm-${randomBytes(6).toString('hex')}`;
    systems.push(system);
    await installPackage(system);
    expect((await remove(system, { confirmId: 'rm-something-else' })).status).toBe(400);
    expect((await remove(system, { confirmId: system })).status).toBe(204);
  });
});

describe('a removal that cannot finish changes nothing, and says so', () => {
  it('a failure part-way through, after sheets were converted', async () => {
    const at = await scene();
    const before = await storedState(at);
    const fail = jest.spyOn(conversion, 'creatureAsNoSystem').mockImplementationOnce(() => { throw new Error('the disk is full'); });
    const error = jest.spyOn(logger, 'error').mockImplementation(() => logger);
    try {
      const res = await remove(at.system, { confirmId: at.system });
      expect({ status: res.status, body: res.body }).toEqual({ status: 500, body: { error: 'Internal Server Error', message: 'Failed to remove the game system. Nothing was changed.' } });
      expect(fail).toHaveBeenCalled();
    } finally {
      fail.mockRestore();
      error.mockRestore();
    }
    expect(await storedState(at)).toEqual(before);
    expect(heldPackage(at.system)).toBeDefined();
  });

  it('a conversion that runs past the time the server gives it', async () => {
    const at = await scene();
    const before = await storedState(at);
    const timedOut = Object.assign(new Error('Transaction API error: Transaction already closed'), { code: 'P2028', meta: {} });
    const transaction = jest.spyOn(appPrisma, '$transaction').mockRejectedValueOnce(timedOut);
    try {
      const res = await remove(at.system, { confirmId: at.system });
      expect({ status: res.status, body: res.body }).toEqual({
        status: 409,
        body: {
          error: 'Conflict', message: 'Converting what is on this game system took longer than the server allows. Nothing was changed.',
          heaviestAccounts: [expect.objectContaining({ displayName: 'Removal owner', sheets: 2 }), expect.objectContaining({ displayName: 'Removal GM', sheets: 1 })],
        },
      });
    } finally {
      transaction.mockRestore();
    }
    expect(await storedState(at)).toEqual(before);
  });

  it('a row that came to name the package all the same: answered at once, with no second walk to count', async () => {
    const at = await scene();
    const before = await storedState(at);
    const refused = Object.assign(new Error('Foreign key constraint violated'), { code: 'P2003', meta: {} });
    const transaction = jest.spyOn(appPrisma, '$transaction').mockRejectedValueOnce(refused);
    try {
      const res = await remove(at.system, { confirmId: at.system });
      expect({ status: res.status, body: res.body }).toEqual({
        status: 409, body: { error: 'Conflict', message: 'Something on this game system is being saved right now. Nothing was changed. Try again in a moment.' },
      });
      expect(transaction).toHaveBeenCalledTimes(1);
    } finally {
      transaction.mockRestore();
    }
    expect(await storedState(at)).toEqual(before);
  });
});

/** A choice stored as a one-letter id, written as a label of 200 characters: the most a label may be. */
const PICK_LABEL = (column: number): string => `Pick of column ${column} `.padEnd(200, '.');

/** The example with a free table of 50 such choice columns, beside its parts for the GM alone. */
function withPicks(pkg: Parameters<typeof withGmOnlyParts>[0]): void {
  withGmOnlyParts(pkg);
  const sections = (pkg.sheet as { sections: unknown[] }).sections;
  sections.push({
    id: 'picks', type: 'table', title: 'Picks', rows: 'free',
    columns: Array.from({ length: 50 }, (_, column) => ({ id: `c${column}`, label: `Col ${column}`, type: 'select', options: [{ id: 'a', label: PICK_LABEL(column) }] })),
  });
}

/** A sheet a player can save on that package: 900 rows of choices, about 453 KB as a request, some 9 MB written out. */
const pickedSheet = (name: string): Sheet => ({
  ...sheetWithGmParts(), name,
  picks: Array.from({ length: 900 }, (_, row) => ({ id: `r${row}`, ...Object.fromEntries(Array.from({ length: 50 }, (__, column) => [`c${column}`, 'a'])) })),
});

/** A record of values no longer on the sheet near its 1 MB, as many updates leave one, each value starting with a marker of its own. */
function fullRecord(): { retired: Sheet; markers: string[] } {
  const retired: Sheet = {};
  const markers: string[] = [];
  for (let index = 0; JSON.stringify(retired).length < 1_000_000; index++) {
    const marker = `Gone${7_400_000 + index}`;
    markers.push(marker);
    retired[`old_${index}`] = { label: `Old part ${index}`, value: `${marker} `.padEnd(50_000, 'r'), version: '0.9.0', retiredAt: '2026-11-28T10:00:00.000Z' };
  }
  return { retired, markers };
}

describe('a sheet holding more than a Flexible sheet can', () => {
  it('a player saves one of choices under long labels, and the removal fits it whole, each choice by its id and each label once', async () => {
    const system = `rm-${randomBytes(6).toString('hex')}`;
    systems.push(system);
    await installPackage(system, { change: withPicks });
    const made = await owner.agent.post('/api/characters').send({ name: 'Crowded', gameSystem: system, data: pickedSheet('Crowded') });
    expect(made.status).toBe(201);
    const counts = { ...NOTHING, characters: 1 };
    expect((await removal(system)).body).toEqual({ counts, inUse: true, unreadable: false });
    const res = await remove(system, { confirmId: system });
    expect({ status: res.status, body: res.body }).toEqual({ status: 200, body: { message: 'Game system removed', counts } });
    const converted = JSON.stringify((await prisma.character.findUniqueOrThrow({ where: { id: String(made.body.character.id) } })).data);
    for (const column of [0, 25, 49]) expect(converted.split(PICK_LABEL(column)).length - 1).toBe(1);
    expect(converted).toContain('"id":"choice-labels"');
    expect(await prisma.character.count({ where: { userId: owner.id, name: { startsWith: 'Crowded (rest of the sheet' } } })).toBe(0);
  });

  it('the rest of a sheet with a full record goes, whole, to the GM\'s note or onto further sheets, a row at a time, each counted', async () => {
    const system = `rm-${randomBytes(6).toString('hex')}`;
    systems.push(system);
    await installPackage(system, { change: withGmOnlyParts });
    const campaign = await createTestCampaign(gm.id, { gameSystem: system, name: 'Long memory table' });
    campaigns.push(campaign.id);
    await prisma.campaignMembership.createMany({
      data: [{ userId: gm.id, campaignId: campaign.id, role: 'GM', characterIds: [] }, { userId: owner.id, campaignId: campaign.id, role: 'PLAYER', characterIds: [] }],
    });
    const { retired, markers } = fullRecord();
    // A story at its 100,000 characters, each two bytes written out, beside the record.
    const data = (name: string): Sheet => ({ ...sheetWithGmParts(), name, story: '§'.repeat(100_000), retired });
    const inCampaign = await prisma.character.create({ data: { userId: owner.id, campaignId: campaign.id, name: 'Long', gameSystem: system, data: toJson(data('Long')) } });
    const lone = await prisma.character.create({ data: { userId: owner.id, name: 'Lone long', gameSystem: system, data: toJson(data('Lone long')) } });
    const template = await prisma.characterTemplate.create({ data: { name: 'Long template', gameSystem: system, data: toJson({ calling: 'pilot', story: '§'.repeat(100_000), retired }), createdById: gm.id } });

    const preview = (await removal(system)).body as { counts: Record<string, number> };
    expect(preview.counts).toMatchObject({ characters: 2, characterTemplates: 1, restToGmNotes: 1, restToFurtherSheets: 2 });
    expect(preview.counts.notesCreated).toBeGreaterThan(1);
    expect(preview.counts.furtherCharactersCreated).toBeGreaterThan(0);
    expect(preview.counts.furtherTemplatesCreated).toBeGreaterThan(0);
    const res = await remove(system, { confirmId: system });
    expect({ status: res.status, body: res.body }).toEqual({ status: 200, body: { message: 'Game system removed', counts: preview.counts } });

    const notes = await prisma.personalNote.findMany({ where: { campaignId: campaign.id } });
    expect(notes).toHaveLength(preview.counts.notesCreated);
    expect(notes.every((note) => note.userId === gm.id)).toBe(true);
    const restNotes = notes.filter((note) => note.title.startsWith('Long (') && note.title.includes(', rest of the sheet'));
    const kept = `${JSON.stringify((await prisma.character.findUniqueOrThrow({ where: { id: inCampaign.id } })).data)}${restNotes.map((note) => note.content).join('')}`;
    expect(markers.filter((marker) => !kept.includes(marker))).toEqual([]);

    const furtherCharacters = await prisma.character.findMany({ where: { userId: owner.id, name: { startsWith: 'Lone long (rest of the sheet, part ' } } });
    expect(furtherCharacters).toHaveLength(preview.counts.furtherCharactersCreated);
    const loneText = [JSON.stringify((await prisma.character.findUniqueOrThrow({ where: { id: lone.id } })).data), ...furtherCharacters.map((each) => JSON.stringify(each.data))].join('');
    expect(markers.filter((marker) => !loneText.includes(marker))).toEqual([]);
    for (const text of GM_TEXTS) expect(loneText).not.toContain(text);

    const furtherTemplates = await prisma.characterTemplate.findMany({ where: { name: { startsWith: 'Long template (rest of the sheet, part ' } } });
    expect(furtherTemplates).toHaveLength(preview.counts.furtherTemplatesCreated);
    expect(furtherTemplates.every((each) => each.createdById === gm.id && each.gameSystem === null)).toBe(true);
    const part = furtherCharacters[0];
    const saved = await owner.agent.put(`/api/characters/${part.id}`).send({ data: part.data, updatedAt: part.updatedAt.toISOString() });
    expect(saved.status).toBe(200);
    await prisma.characterTemplate.deleteMany({ where: { id: { in: [template.id, ...furtherTemplates.map((each) => each.id)] } } });
  });
});

describe('after the removal', () => {
  it('a converted character opens as a Flexible sheet for its owner and saves; the record stays the server\'s', async () => {
    const at = await scene();
    expect((await remove(at.system, { confirmId: at.system })).status).toBe(200);
    const opened = await owner.agent.get(`/api/characters/${at.characterId}`);
    expect(opened.status).toBe(200);
    expect(opened.body.character.gameSystem).toBeNull();
    const data = opened.body.character.data as Sheet;
    const record = data.converted;
    expect(flexibleCharacterDataSchema.safeParse(data).success).toBe(true);

    const forged = { gameSystem: 'someone-else', name: 'Forged', version: '9.9.9', convertedAt: '2020-01-01T00:00:00.000Z' };
    const sections = [...(data.sections as Sheet[]), { id: 'new-notes', title: 'Notes', type: 'text', value: 'Added after the removal' }];
    const saved = await owner.agent.put(`/api/characters/${at.characterId}`).send({ data: { ...data, sections, converted: forged }, updatedAt: opened.body.character.updatedAt });
    expect(saved.status).toBe(200);
    const stored = await prisma.character.findUniqueOrThrow({ where: { id: at.characterId } });
    expect((stored.data as Sheet).converted).toEqual(record);
    expect(JSON.stringify(stored.data)).toContain('Added after the removal');

    // A new Flexible character takes no record from the request.
    const made = await owner.agent.post('/api/characters').send({ name: 'Copy', data: { sections: [], converted: forged } });
    expect(made.status).toBe(201);
    expect(made.body.character.data).not.toHaveProperty('converted');
  });

  it('takes a request\'s converted of any shape as before, and stores the server\'s record or none', async () => {
    const at = await scene();
    expect((await remove(at.system, { confirmId: at.system })).status).toBe(200);
    const record = (await prisma.character.findUniqueOrThrow({ where: { id: at.characterId } })).data as Sheet;
    for (const converted of ['a note', 42, null, { gameSystem: 7 }, ['x']]) {
      const saved = await owner.agent.put(`/api/characters/${at.characterId}`).send({ data: { sections: [], converted } });
      expect({ converted, status: saved.status }).toEqual({ converted, status: 200 });
      expect((await prisma.character.findUniqueOrThrow({ where: { id: at.characterId } })).data).toEqual({ sections: [], converted: record.converted });

      const made = await owner.agent.post('/api/characters').send({ name: 'Fresh', data: { sections: [], converted } });
      expect({ converted, status: made.status }).toEqual({ converted, status: 201 });
      expect(made.body.character.data).toEqual({ sections: [] });

      const template = await gm.agent.post('/api/character-templates').send({ name: 'Fresh', data: { sections: [], converted } });
      expect({ converted, status: template.status }).toEqual({ converted, status: 201 });
      expect(template.body.data).toEqual({ sections: [] });
      const templateSaved = await gm.agent.put(`/api/character-templates/${at.templateId}`).send({ data: { sections: [], converted } });
      expect({ converted, status: templateSaved.status }).toEqual({ converted, status: 200 });
      expect((await prisma.characterTemplate.findUniqueOrThrow({ where: { id: at.templateId } })).data).toMatchObject({ sections: [], converted: { gameSystem: at.system } });
    }
  });

  it('a converted template opens and saves, keeping its record', async () => {
    const at = await scene();
    expect((await remove(at.system, { confirmId: at.system })).status).toBe(200);
    const opened = await gm.agent.get(`/api/character-templates/${at.templateId}`);
    expect(opened.status).toBe(200);
    const record = (opened.body.data as Sheet).converted;
    expect(record).toMatchObject({ gameSystem: at.system });
    const forged = { gameSystem: 'someone-else', name: 'Forged', version: '9.9.9', convertedAt: '2020-01-01T00:00:00.000Z' };
    const saved = await gm.agent.put(`/api/character-templates/${at.templateId}`).send({ data: { ...(opened.body.data as Sheet), converted: forged } });
    expect(saved.status).toBe(200);
    expect((await prisma.characterTemplate.findUniqueOrThrow({ where: { id: at.templateId } })).data).toMatchObject({ converted: record });
  });

  it('a converted sheet keeps no values to discard: a discard answers as for a value not kept, whatever the sheet holds under that key', async () => {
    const at = await scene();
    expect((await remove(at.system, { confirmId: at.system })).status).toBe(200);
    // A Flexible sheet keeps keys of its own, so a save may leave one where a package sheet keeps its record.
    const kept = { motto: { label: 'Motto', value: 'Read the water first.', version: '1.0.0', retiredAt: '2026-11-28T10:00:00.000Z' } };
    const characterData = (await prisma.character.findUniqueOrThrow({ where: { id: at.characterId } })).data as Sheet;
    expect((await owner.agent.put(`/api/characters/${at.characterId}`).send({ data: { ...characterData, retired: kept } })).status).toBe(200);
    const templateData = (await prisma.characterTemplate.findUniqueOrThrow({ where: { id: at.templateId } })).data as Sheet;
    expect((await gm.agent.put(`/api/character-templates/${at.templateId}`).send({ data: { ...templateData, retired: kept } })).status).toBe(200);
    const before = [await prisma.character.findUniqueOrThrow({ where: { id: at.characterId } }), await prisma.characterTemplate.findUniqueOrThrow({ where: { id: at.templateId } })];

    for (const [member, path] of [[owner, `/api/characters/${at.characterId}`], [gm, `/api/characters/${at.characterId}`], [gm, `/api/character-templates/${at.templateId}`]] as const) {
      const res = await member.agent.delete(`${path}/retired/motto`);
      expect({ path, status: res.status, message: res.body.message }).toEqual({ path, status: 404, message: RETIRED_NOT_KEPT.message });
    }
    expect([await prisma.character.findUniqueOrThrow({ where: { id: at.characterId } }), await prisma.characterTemplate.findUniqueOrThrow({ where: { id: at.templateId } })]).toEqual(before);
  });

  it('a converted campaign plays as one with no system: a Flexible character joins it', async () => {
    const at = await scene();
    expect((await remove(at.system, { confirmId: at.system })).status).toBe(200);
    expect((await gm.agent.get(`/api/campaigns/${at.campaignId}`)).body.campaign.gameSystem).toBeNull();
    const joined = await other.agent.post('/api/characters').send({ name: 'Newcomer', campaignId: at.campaignId, data: { sections: [] } });
    expect(joined.status).toBe(201);
    expect(joined.body.character.gameSystem).toBeNull();
    expect((await gm.agent.get(`/api/campaigns/${at.campaignId}/characters`)).status).toBe(200);
  });

  it('nothing of the GM\'s reaches anyone but the GM: by route, socket or note', async () => {
    const at = await scene();
    const sockets = await Promise.all([owner, other, spectator].map(async (member) => server.connectAndAuth(await server.loginAs(member.id), at.campaignId)));
    const heard: unknown[] = [];
    for (const socket of sockets) socket.onAny((...payload: unknown[]) => { heard.push(payload); });
    const told = Promise.all(sockets.map((socket) => waitForEvent(socket, 'campaign.settings.updated', 10_000)));
    expect((await remove(at.system, { confirmId: at.system })).status).toBe(200);
    await told;

    for (const member of [owner, other, spectator]) {
      const answers = [
        await member.agent.get(`/api/characters/${at.characterId}`),
        await member.agent.get(`/api/campaigns/${at.campaignId}/characters`),
        await member.agent.get(`/api/campaigns/${at.campaignId}/notes`),
        await member.agent.get('/api/characters'),
      ];
      for (const answer of answers) for (const text of GM_TEXTS) expect(JSON.stringify(answer.body)).not.toContain(text);
      expect((await member.agent.get(`/api/campaigns/${at.campaignId}/notes`)).body.notes).toEqual([]);
    }
    for (const text of GM_TEXTS) expect(JSON.stringify(heard)).not.toContain(text);

    const listed = await gm.agent.get(`/api/campaigns/${at.campaignId}/notes`);
    expect(listed.body.notes.map((note: { title: string }) => note.title)).toEqual(['Maren Tolk (Brine & Bellows)']);
    const noteId = listed.body.notes[0].id as string;
    expect((await gm.agent.get(`/api/campaigns/${at.campaignId}/notes/${noteId}`)).body.note.content).toContain('harbour master');
    for (const member of [owner, other, spectator]) expect((await member.agent.get(`/api/campaigns/${at.campaignId}/notes/${noteId}`)).status).toBe(404);
    for (const socket of sockets) socket.disconnect();
  });
});

describe('a live table on the campaign during the removal', () => {
  it('is told the campaign has no system and that its game system was removed, and goes on working', async () => {
    const at = await scene();
    const gmSocket: ClientSocket = await server.connectAndAuth(await server.loginAs(gm.id), at.campaignId);
    const playerSocket: ClientSocket = await server.connectAndAuth(await server.loginAs(owner.id), at.campaignId);
    const elsewhereSocket: ClientSocket = await server.connectAndAuth(await server.loginAs(gm.id), at.elsewhereId);
    const settings = Promise.all([gmSocket, playerSocket].map((socket) => waitForEvent<{ campaignId: string; gameSystem: string | null; name: string }>(socket, 'campaign.settings.updated', 10_000)));
    const changed = Promise.all([gmSocket, playerSocket].map((socket) => waitForEvent<{ campaignId: string; gameSystem: string; change: string }>(socket, 'gameSystem.changed', 10_000)));
    const heardElsewhere: string[] = [];
    elsewhereSocket.onAny((event: string) => { heardElsewhere.push(event); });
    const changedElsewhere = waitForEvent<{ campaignId: string; gameSystem: string; change: string }>(elsewhereSocket, 'gameSystem.changed', 10_000);

    expect((await remove(at.system, { confirmId: at.system })).status).toBe(200);

    for (const told of await settings) expect(told).toMatchObject({ campaignId: at.campaignId, gameSystem: null, name: 'Harbour table' });
    for (const told of await changed) expect(told).toEqual({ campaignId: at.campaignId, gameSystem: at.system, change: 'removed' });
    // A campaign that was not on the package, whose creature and token the removal converted, is told of the change, so its table reads them again,
    // and nothing of its settings, which are as they were.
    expect(await changedElsewhere).toEqual({ campaignId: at.elsewhereId, gameSystem: at.system, change: 'removed' });
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    expect(heardElsewhere.filter((event) => event === 'gameSystem.changed' || event === 'campaign.settings.updated')).toEqual(['gameSystem.changed']);

    // The table goes on: the GM's request for the turn order is answered.
    const state = waitForEvent(gmSocket, 'initiative.state', 5000);
    gmSocket.emit('initiative.request_state');
    await state;
    for (const socket of [gmSocket, playerSocket, elsewhereSocket]) socket.disconnect();
  });
});

describe('a package with columns worked out for each row', () => {
  /** The package with a worked-out column in its table of fixed rows, in its table of rows a player adds and in its creature's table. */
  const withWorkedColumns = (pkg: PackageFile): void => {
    push(pkg, 'sheet.sections.4.columns', { id: 'total', label: 'Total', type: 'computed', formula: 'value + floor(grit / 10)' });
    push(pkg, 'sheet.sections.5.columns', { id: 'reach', label: 'Reach', type: 'computed', formula: 'edge * 2' });
    push(pkg, 'creatures.sections.1.columns', { id: 'power', label: 'Power', type: 'computed', formula: 'value + grit' });
  };

  it('converts each sheet with no column for one, every other cell kept, and each creature\'s values with no line for one', async () => {
    const system = `rm-${randomBytes(6).toString('hex')}`;
    systems.push(system);
    await installPackage(system, { change: withWorkedColumns });
    const campaign = await createTestCampaign(gm.id, { gameSystem: system, name: 'Worked table' });
    campaigns.push(campaign.id);
    await prisma.campaignMembership.create({ data: { userId: gm.id, campaignId: campaign.id, role: 'GM', characterIds: [] } });
    const data = {
      name: 'Maren Tolk', grit: 40,
      trades: { caulk: { value: 30, practised: true } },
      tools: [{ id: 'row-1', tool: 'Mallet', condition: 'worn', edge: 2 }],
    };
    const character = await prisma.character.create({ data: { userId: owner.id, name: 'Maren Tolk', gameSystem: system, data: toJson(data) } });
    // Stored by hand: 1,000 rows sharing one id, each with a cell of the wrong kind under a worked-out column.
    const hostile = await prisma.character.create({
      data: {
        userId: owner.id, name: 'Odd Sheet', gameSystem: system,
        data: toJson({ name: 'Odd Sheet', trades: { caulk: { total: [1] } }, tools: Array.from({ length: 1_000 }, () => ({ id: 'same', tool: 'Adze', reach: 'far' })) }),
      },
    });
    const creature = await prisma.creatureTemplate.create({
      data: {
        name: 'Gull', gameSystem: system, campaignId: campaign.id,
        statBlock: toJson({ ...creatureStatBlock(system), values: { grit: 60, knacks: [{ id: 'k1', knack_name: 'Climb', value: 70 }] } }),
      },
    });

    expect((await removal(system)).status).toBe(200);
    const res = await remove(system, { confirmId: system });
    expect(res.status).toBe(200);

    const sheet = flexibleCharacterDataSchema.parse((await prisma.character.findUniqueOrThrow({ where: { id: character.id } })).data);
    expect(sheet.sections?.find((section) => section.id === 'trades')).toEqual({
      id: 'trades', title: 'Trades', type: 'table',
      columns: [{ id: 'trade', name: 'Trade' }, { id: 'value', name: 'Value' }, { id: 'practised', name: 'Practised' }],
      rows: [
        { id: 'caulk', cells: { trade: 'Caulk', value: '30', practised: 'Yes' } },
        { id: 'rig', cells: { trade: 'Rig' } },
        { id: 'haggle', cells: { trade: 'Haggle' } },
        { id: 'forecast', cells: { trade: 'Forecast' } },
        { id: 'swim', cells: { trade: 'Swim' } },
      ],
    });
    expect(sheet.sections?.find((section) => section.id === 'tools')).toEqual({
      id: 'tools', title: 'Tools', type: 'table',
      columns: [{ id: 'tool', name: 'Tool' }, { id: 'condition', name: 'Condition' }, { id: 'edge', name: 'Edge' }],
      rows: [{ id: 'row-1', cells: { tool: 'Mallet', condition: 'Worn', edge: '2' } }],
    });
    const odd = await prisma.character.findUniqueOrThrow({ where: { id: hostile.id } });
    expect(odd.gameSystem).toBeNull();
    expect(flexibleCharacterDataSchema.safeParse(odd.data).success).toBe(true);
    expect(JSON.stringify(odd.data)).not.toContain('Reach');
    expect((await prisma.creatureTemplate.findUniqueOrThrow({ where: { id: creature.id } })).statBlock).toMatchObject({
      notes: 'Lurks under the pier.\n\nGrit: 60\nKnacks: Knack Climb, Value 70',
    });
  });
});
