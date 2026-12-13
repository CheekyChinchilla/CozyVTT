/**
 * Characters and character templates of an installed game system package,
 * through the routes: a sheet is held to the schema built from the package,
 * the name is copied between the sheet and the character, and what a
 * request may name is decided here.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import {
  prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD,
} from '../../__tests__/helpers/db';
import { installPackage, storePackageRow, uninstallPackage, storeRowUnderRefusedId } from '../../__tests__/helpers/installedPackage';
import { put, push } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { GAME_SYSTEM_NOT_SUPPORTED } from '../../game-systems';
import { FLEXIBLE_MAX_ROWS, SHEET_LIST_MAX, SHEET_LONG_TEXT_MAX, SHEET_SHORT_TEXT_MAX } from '../../validators/game-systems/sheetLimits';
import { reloadInstalledSystem } from '../../services/loadedGameSystems';

const ENABLED = 'pkg-chars-enabled';
const DISABLED = 'pkg-chars-disabled';
const MEMBER_NAMED = 'constructor';
const WORKED = 'pkg-chars-worked';
const SYSTEMS = [ENABLED, DISABLED, MEMBER_NAMED, WORKED];
const app = createTestApp();

type Agent = ReturnType<typeof request.agent>;
type Member = { id: string; agent: Agent };
type Sheet = Record<string, unknown>;

const userIds: string[] = [];
const campaignIds: string[] = [];
let gm: Member;
let player: Member;
let stranger: Member;
let enabledCampaign: string;
let disabledCampaign: string;
let builtInCampaign: string;

const NOT_SUPPORTED = { error: 'Validation Error', message: GAME_SYSTEM_NOT_SUPPORTED };

async function signedIn(displayName: string): Promise<Member> {
  const user = await createTestUser({ displayName });
  userIds.push(user.id);
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  return { id: user.id, agent };
}

async function campaignOn(gameSystem: string): Promise<string> {
  const campaign = await createTestCampaign(gm.id, { gameSystem });
  campaignIds.push(campaign.id);
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gm.id, campaignId: campaign.id, role: 'GM', characterIds: [] },
      { userId: player.id, campaignId: campaign.id, role: 'PLAYER', characterIds: [] },
    ],
  });
  return campaign.id;
}

const stored = async (id: string) => prisma.character.findUniqueOrThrow({ where: { id } });

beforeAll(async () => {
  for (const id of SYSTEMS) await uninstallPackage(id);
  await installPackage(ENABLED);
  await installPackage(DISABLED, { enabled: false });
  gm = await signedIn('GM');
  player = await signedIn('Maren\'s Player');
  stranger = await signedIn('A stranger');
  enabledCampaign = await campaignOn(ENABLED);
  disabledCampaign = await campaignOn(DISABLED);
  builtInCampaign = await campaignOn('FIFTH_EDITION');
});

afterAll(async () => {
  await cleanupCampaigns(campaignIds);
  for (const id of SYSTEMS) await uninstallPackage(id);
  await cleanupUsers(userIds);
  await prisma.$disconnect();
});

/** A value the installed version had no place for, as a create from a character file keeps it: by its part's label and type, or its key where the version has no such part. */
function valueOff(label: string, value: unknown, version: string, more: Record<string, unknown> = {}): Record<string, unknown> {
  return { label, value, version, retiredAt: expect.any(String), ...more };
}

describe('a package character, as its owner', () => {
  const SHEET = {
    name: 'A name the server replaces',
    calling: 'pilot',
    grit: 40,
    knack: 65,
    nerve: 55,
    stamina: { current: 6 },
    cargo: [{ id: 'c1', text: 'Sea chest' }],
    trades: { rig: { value: 20 } },
    story: 'Born on the tide flats',
  };

  it('is created with the name stamped into the sheet\'s name field, and what the package gives no place dropped', async () => {
    const res = await player.agent.post('/api/characters').send({
      name: 'Maren Tolk',
      gameSystem: ENABLED,
      data: {
        ...SHEET,
        // A computed field, a key of no part, a resource's worked-out maximum, and a member's name.
        grit_half: 99,
        notAPart: 'dropped',
        stamina: { current: 6, maximum: 400 },
        toString: 'dropped',
        // The GM's alone, and this is no GM: not stored.
        gm_notes: 'Written by a player',
      },
    });

    expect(res.status).toBe(201);
    const character = res.body.character as { id: string; name: string; gameSystem: string; data: Sheet };
    expect(character.gameSystem).toBe(ENABLED);
    expect(character.name).toBe('Maren Tolk');
    expect(character.data).toEqual({ ...SHEET, name: 'Maren Tolk', playerName: 'Maren\'s Player' });
    expect((await stored(character.id)).data).toEqual({ ...SHEET, name: 'Maren Tolk', playerName: 'Maren\'s Player' });
  });

  it('is created blank from a name alone', async () => {
    const res = await player.agent.post('/api/characters').send({ name: 'Bram Oake', gameSystem: ENABLED });
    expect(res.status).toBe(201);
    expect(res.body.character.data).toEqual({ name: 'Bram Oake', playerName: 'Maren\'s Player' });
  });

  it('is read, judged, updated and copied', async () => {
    const created = await player.agent.post('/api/characters').send({ name: 'Maren Tolk', gameSystem: ENABLED, data: SHEET });
    const id = created.body.character.id as string;

    const read = await player.agent.get(`/api/characters/${id}`);
    expect(read.status).toBe(200);
    expect(read.body.character.data).toEqual({ ...SHEET, name: 'Maren Tolk', playerName: 'Maren\'s Player' });

    const judged = await player.agent.get(`/api/characters/${id}/validate`);
    expect(judged.status).toBe(200);
    expect(judged.body).toEqual({ isValid: true });

    // The sheet's name is the character's from then on; a key of no part is dropped.
    const saved = await player.agent.put(`/api/characters/${id}`).send({
      data: { ...SHEET, name: 'Maren of the Flats', grit: 45, haul: 1000, extra: { deep: true } },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.character.name).toBe('Maren of the Flats');
    expect(saved.body.character.data).toEqual({ ...SHEET, name: 'Maren of the Flats', grit: 45 });
    const row = await stored(id);
    expect(row.name).toBe('Maren of the Flats');
    expect(row.data).toEqual({ ...SHEET, name: 'Maren of the Flats', grit: 45 });

    const copied = await player.agent.post(`/api/characters/${id}/copy`);
    expect(copied.status).toBe(201);
    expect(copied.body.character.gameSystem).toBe(ENABLED);
    expect(copied.body.character.name).toBe('Maren of the Flats (Copy)');
    expect(copied.body.character.data).toEqual({ ...SHEET, name: 'Maren of the Flats (Copy)', grit: 45 });
  });

  it('keeps its system: a save naming another is refused, and one naming its own goes through', async () => {
    const created = await player.agent.post('/api/characters').send({ name: 'Maren Tolk', gameSystem: ENABLED });
    const id = created.body.character.id as string;
    for (const gameSystem of ['FIFTH_EDITION', DISABLED, null]) {
      const res = await player.agent.put(`/api/characters/${id}`).send({ gameSystem, data: {} });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe('Cannot change game system after character creation. Create a new character instead.');
    }
    expect((await player.agent.put(`/api/characters/${id}`).send({ gameSystem: ENABLED, data: { name: 'Maren Tolk' } })).status).toBe(200);
    expect((await stored(id)).gameSystem).toBe(ENABLED);
  });

  it('answers a judged sheet that no longer fits the package with the reasons', async () => {
    const character = await prisma.character.create({
      data: { userId: player.id, name: 'Old Sheet', gameSystem: ENABLED, data: { name: 'Old Sheet', grit: 'forty', calling: 'no-such-calling' } },
    });
    const judged = await player.agent.get(`/api/characters/${character.id}/validate`);
    expect(judged.status).toBe(200);
    expect(judged.body.isValid).toBe(false);
    expect((judged.body.errors as { path: string }[]).map((issue) => issue.path).sort()).toEqual(['calling', 'grit']);
  });
});

describe('a package character whose tables have columns worked out for each row', () => {
  beforeAll(async () => {
    await installPackage(WORKED, {
      change: (pkg) => {
        push(pkg, 'sheet.sections.4.columns', { id: 'total', label: 'Total', type: 'computed', formula: 'value + floor(grit / 10)' });
        push(pkg, 'sheet.sections.5.columns', { id: 'reach', label: 'Reach', type: 'computed', formula: 'edge * 2' });
      },
    });
  });

  it('a blank character made from the starting sheet holds no key for one, and saving it unchanged stores the same sheet', async () => {
    const blank = await player.agent.get(`/api/characters/templates/${WORKED}/blank`);
    expect(blank.status).toBe(200);
    const created = await player.agent.post('/api/characters').send({ name: 'Maren Tolk', gameSystem: WORKED, data: blank.body.data });
    expect(created.status).toBe(201);
    const id = created.body.character.id as string;
    const data = (await stored(id)).data as Record<string, unknown>;
    expect(data).toEqual({ ...blank.body.data, name: 'Maren Tolk', playerName: 'Maren\'s Player' });
    expect(JSON.stringify(data)).not.toMatch(/"(total|reach)"/);
    const saved = await player.agent.put(`/api/characters/${id}`).send({ data });
    expect(saved.status).toBe(200);
    expect((await stored(id)).data).toEqual(data);
  });

  it('stores nothing for one: a cell sent for it, of any kind, is dropped on create and on save, never refused, and every other cell kept', async () => {
    const sent = {
      trades: { caulk: { value: 30, practised: true, total: 99 }, rig: { total: 'high' } },
      tools: [{ id: 't1', tool: 'Adze', edge: 2, reach: { deep: true } }, { id: 't2', reach: 5 }],
    };
    const kept = { trades: { caulk: { value: 30, practised: true }, rig: {} }, tools: [{ id: 't1', tool: 'Adze', edge: 2 }, { id: 't2' }] };
    const created = await player.agent.post('/api/characters').send({ name: 'Maren Tolk', gameSystem: WORKED, data: sent });
    expect(created.status).toBe(201);
    const id = created.body.character.id as string;
    expect((await stored(id)).data).toEqual({ name: 'Maren Tolk', playerName: 'Maren\'s Player', ...kept });

    const saved = await player.agent.put(`/api/characters/${id}`).send({ data: { name: 'Maren Tolk', ...sent, trades: { swim: { value: 12, total: -4 } } } });
    expect(saved.status).toBe(200);
    // A save stores the sheet it sends: no player's name was sent.
    expect((await stored(id)).data).toEqual({ name: 'Maren Tolk', trades: { swim: { value: 12 } }, tools: kept.tools });
  });

  it('is read and saved over a stored sheet of 1,000 rows sharing one id, each with a cell of the wrong kind under one', async () => {
    const hostile = {
      name: 'Odd Sheet',
      grit: 40,
      trades: { caulk: { value: 30, total: [1, 2] } },
      tools: Array.from({ length: FLEXIBLE_MAX_ROWS }, () => ({ id: 'same', tool: 'Adze', edge: 3, reach: 'far' })),
    };
    const character = await prisma.character.create({ data: { userId: player.id, name: 'Odd Sheet', gameSystem: WORKED, data: hostile } });
    const read = await player.agent.get(`/api/characters/${character.id}`);
    expect(read.status).toBe(200);
    const saved = await player.agent.put(`/api/characters/${character.id}`).send({ data: read.body.character.data });
    expect(saved.status).toBe(200);
    expect((await stored(character.id)).data).toEqual({
      ...read.body.character.data, trades: { caulk: { value: 30 } }, tools: hostile.tools.map(({ reach: _reach, ...rest }) => rest),
    });
  });
});

describe('a sheet the package\'s schema refuses', () => {
  const tooMany = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `r${index}`, text: 'x' }));
  const cases: { name: string; data: unknown; path: string }[] = [
    { name: 'a text past the short text limit', data: { motto: 'm'.repeat(SHEET_SHORT_TEXT_MAX + 1) }, path: 'motto' },
    { name: 'a long text past its limit', data: { story: 's'.repeat(SHEET_LONG_TEXT_MAX + 1) }, path: 'story' },
    { name: 'a list past the most entries a list holds', data: { cargo: tooMany(SHEET_LIST_MAX + 1) }, path: 'cargo' },
    {
      name: 'a table past the most rows a table holds',
      data: { tools: Array.from({ length: FLEXIBLE_MAX_ROWS + 1 }, (_, index) => ({ id: `t${index}` })) },
      path: 'tools',
    },
    { name: 'a number past the field\'s bounds', data: { grit: 1_000_000_000_000 }, path: 'grit' },
    { name: 'a number that is not one', data: { grit: '40' }, path: 'grit' },
    { name: 'a choice the package does not give', data: { calling: 'constructor' }, path: 'calling' },
    { name: 'a resource that is no object', data: { stamina: 6 }, path: 'stamina' },
    { name: 'a fraction of a resource', data: { stamina: { current: 1.5 } }, path: 'stamina.current' },
    { name: 'a table of fixed rows sent as a list', data: { trades: [{ value: 1 }] }, path: 'trades' },
  ];

  it.each(cases)('is refused on create and on save, and nothing is stored: $name', async ({ data, path }) => {
    const count = await prisma.character.count({ where: { userId: player.id } });
    const created = await player.agent.post('/api/characters').send({ name: 'Maren Tolk', gameSystem: ENABLED, data });
    expect(created.status).toBe(400);
    expect(created.body.message).toBe('Character data does not match game system schema');
    expect((created.body.validationErrors as { path: string }[]).map((issue) => issue.path)).toContain(path);
    expect(await prisma.character.count({ where: { userId: player.id } })).toBe(count);

    const character = await prisma.character.create({ data: { userId: player.id, name: 'Maren Tolk', gameSystem: ENABLED, data: { name: 'Maren Tolk' } } });
    const saved = await player.agent.put(`/api/characters/${character.id}`).send({ data });
    expect(saved.status).toBe(400);
    expect((saved.body.validationErrors as { path: string }[]).map((issue) => issue.path)).toContain(path);
    expect((await stored(character.id)).data).toEqual({ name: 'Maren Tolk' });
  });

  it.each(['a sheet', ['a', 'list'], 7, true])('is refused when it is no object: %j', async (data) => {
    const created = await player.agent.post('/api/characters').send({ name: 'Maren Tolk', gameSystem: ENABLED, data });
    expect(created.status).toBe(400);
    expect(created.body.message).toBe('Character data does not match game system schema');

    const character = await prisma.character.create({ data: { userId: player.id, name: 'Maren Tolk', gameSystem: ENABLED, data: { name: 'Maren Tolk' } } });
    const saved = await player.agent.put(`/api/characters/${character.id}`).send({ data });
    expect(saved.status).toBe(400);
    expect((await stored(character.id)).data).toEqual({ name: 'Maren Tolk' });
  });

  it('is refused whole when the request is past the size a body may be', async () => {
    const res = await player.agent.post('/api/characters').send({ name: 'Maren Tolk', gameSystem: ENABLED, data: { story: 's'.repeat(1_100_000) } });
    expect(res.status).toBe(413);
  });

  it('stores no key named as what every object inherits, and changes nothing every object inherits', async () => {
    const body = `{"name":"Maren Tolk","gameSystem":"${ENABLED}","data":{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"grit":40}}`;
    const res = await player.agent.post('/api/characters').set('Content-Type', 'application/json').send(body);
    expect(res.status).toBe(201);
    expect(res.body.character.data).toEqual({ name: 'Maren Tolk', playerName: 'Maren\'s Player', grit: 40 });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    const row = (await stored(res.body.character.id as string)).data as Sheet;
    expect(Object.keys(row).sort()).toEqual(['grit', 'name', 'playerName']);
  });
});

describe('the game system a new character may name', () => {
  it.each([
    ['a number', 7],
    ['an object', { id: ENABLED }],
    ['a list', [ENABLED]],
    ['true', true],
    ['an empty text', ''],
    ['a text of a megabyte', 'x'.repeat(900_000)],
    ['a package that is not installed', 'not-installed-here'],
    ['the id in other letters', ENABLED.toUpperCase()],
    ['a member of every object', 'toString'],
    ['__proto__', '__proto__'],
    ['hasOwnProperty', 'hasOwnProperty'],
  ])('is refused with 400 and the same words, whatever its shape: %s', async (_name, gameSystem) => {
    const res = await player.agent.post('/api/characters').send({ name: 'Maren Tolk', gameSystem, data: {} });
    expect(res.status).toBe(400);
    expect(res.body).toEqual(NOT_SUPPORTED);
  });

  it('is a disabled package only where the character joins a campaign already on it', async () => {
    // On its own, a disabled package is answered as one that is not installed.
    const alone = await player.agent.post('/api/characters').send({ name: 'Maren Tolk', gameSystem: DISABLED });
    expect(alone.status).toBe(400);
    expect(alone.body).toEqual(NOT_SUPPORTED);

    // Into a campaign of another system: the same answer, which says nothing of whether it is installed.
    for (const campaignId of [enabledCampaign, builtInCampaign]) {
      const other = await player.agent.post('/api/characters').send({ name: 'Maren Tolk', gameSystem: DISABLED, campaignId });
      expect(other.status).toBe(400);
      expect(other.body).toEqual(NOT_SUPPORTED);
    }

    // Into the campaign on it, named or taken from the campaign.
    for (const body of [{ gameSystem: DISABLED }, {}]) {
      const joined = await player.agent.post('/api/characters').send({ name: 'Maren Tolk', campaignId: disabledCampaign, data: { grit: 40 }, ...body });
      expect(joined.status).toBe(201);
      expect(joined.body.character.gameSystem).toBe(DISABLED);
      expect(joined.body.character.data).toEqual({ name: 'Maren Tolk', playerName: 'Maren\'s Player', grit: 40 });
    }
  });

  it('is an enabled package into a campaign on it, and not into a campaign of another system', async () => {
    const joined = await player.agent.post('/api/characters').send({ name: 'Maren Tolk', campaignId: enabledCampaign });
    expect(joined.status).toBe(201);
    expect(joined.body.character.gameSystem).toBe(ENABLED);

    const mismatch = await player.agent.post('/api/characters').send({ name: 'Maren Tolk', gameSystem: ENABLED, campaignId: builtInCampaign });
    expect(mismatch.status).toBe(400);
    expect(mismatch.body.error).toBe('Game System Mismatch');
  });

  it('is never an id that is the name of a member every object has, even with a row stored under it', async () => {
    const before = await player.agent.post('/api/characters').send({ name: 'Maren Tolk', gameSystem: MEMBER_NAMED });
    expect(before.status).toBe(400);
    expect(before.body).toEqual(NOT_SUPPORTED);

    // The reader refuses such an id, so a row written under it straight into
    // the database is never loaded.
    await storeRowUnderRefusedId(MEMBER_NAMED);
    const after = await player.agent.post('/api/characters').send({ name: 'Maren Tolk', gameSystem: MEMBER_NAMED, data: { grit: 40 } });
    expect(after.status).toBe(400);
    expect(after.body).toEqual(NOT_SUPPORTED);
  });

  it('keeps a disabled package\'s character working: read, saved, copied and moved into a campaign on it', async () => {
    const created = await player.agent.post('/api/characters').send({ name: 'Maren Tolk', campaignId: disabledCampaign });
    const id = created.body.character.id as string;
    expect((await player.agent.get(`/api/characters/${id}`)).status).toBe(200);
    expect((await player.agent.put(`/api/characters/${id}`).send({ data: { name: 'Maren Tolk', grit: 50 } })).status).toBe(200);
    const copied = await player.agent.post(`/api/characters/${id}/copy`);
    expect(copied.status).toBe(201);
    const moved = await player.agent.post(`/api/characters/${copied.body.character.id as string}/assign`).send({ campaignId: disabledCampaign });
    expect(moved.status).toBe(200);
  });
});

describe('a save beside an update of the package', () => {
  const RACED = 'pkg-chars-raced';

  afterAll(() => uninstallPackage(RACED));

  it('creates nothing from a sheet checked against a definition the row no longer holds', async () => {
    await installPackage(RACED);
    // The row is replaced and the registry not told yet, as between an update's commit and its reload.
    await storePackageRow(RACED, { change: (pkg) => put(pkg, 'version', '2.0.0') });
    const count = await prisma.character.count({ where: { gameSystem: RACED } });

    const created = await player.agent.post('/api/characters').send({ name: 'Maren Tolk', gameSystem: RACED });
    expect(created.status).toBe(409);
    expect(created.body).toEqual({
      error: 'Conflict',
      code: 'GAME_SYSTEM_CHANGED',
      message: 'This game system was updated while your change was being saved. Nothing was saved. Try again.',
    });
    const template = await player.agent.post('/api/character-templates').send({ name: 'Raced', gameSystem: RACED });
    expect(template.status).toBe(409);
    expect(template.body.code).toBe('GAME_SYSTEM_CHANGED');
    expect(await prisma.character.count({ where: { gameSystem: RACED } })).toBe(count);
    expect(await prisma.characterTemplate.count({ where: { gameSystem: RACED } })).toBe(0);

    // Once the registry holds the row's package, the same request goes through.
    await reloadInstalledSystem(RACED);
    expect((await player.agent.post('/api/characters').send({ name: 'Maren Tolk', gameSystem: RACED })).status).toBe(201);
  });
});

describe('a character template of a package', () => {
  it('is made on an enabled package, without the GM\'s parts or a player\'s name, and read by anyone signed in', async () => {
    const res = await gm.agent.post('/api/character-templates').send({
      name: 'Harbour pilot',
      gameSystem: ENABLED,
      data: { name: 'Pilot', grit: 40, playerName: 'Someone', gm_notes: 'For the GM', notAPart: 1 },
    });
    expect(res.status).toBe(201);
    expect(res.body.gameSystem).toBe(ENABLED);
    expect(res.body.data).toEqual({ name: 'Pilot', grit: 40 });

    const read = await player.agent.get(`/api/character-templates/${res.body.id as string}`);
    expect(read.status).toBe(200);
    expect(read.body.data).toEqual({ name: 'Pilot', grit: 40 });

    const saved = await gm.agent.put(`/api/character-templates/${res.body.id as string}`).send({ data: { name: 'Pilot', grit: 'forty' } });
    expect(saved.status).toBe(400);
    const kept = await gm.agent.put(`/api/character-templates/${res.body.id as string}`).send({ data: { name: 'Pilot', grit: 45, gm_notes: 'again' } });
    expect(kept.status).toBe(200);
    expect(kept.body.data).toEqual({ name: 'Pilot', grit: 45 });
  });

  it('is not made on a disabled package, or on a value that is no system', async () => {
    for (const gameSystem of [DISABLED, 'not-installed-here', 7, { id: ENABLED }, 'toString']) {
      const res = await gm.agent.post('/api/character-templates').send({ name: 'Harbour pilot', gameSystem, data: {} });
      expect(res.status).toBe(400);
      expect(res.body).toEqual(NOT_SUPPORTED);
    }
  });

  it('is refused past a limit of the sheet', async () => {
    const res = await gm.agent.post('/api/character-templates').send({
      name: 'Harbour pilot', gameSystem: ENABLED, data: { motto: 'm'.repeat(SHEET_SHORT_TEXT_MAX + 1) },
    });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Template data does not match game system schema');
  });

  it('is listed by its package and by no value that is not a system', async () => {
    await gm.agent.post('/api/character-templates').send({ name: 'Listed pilot', gameSystem: ENABLED, data: {} });
    const listed = await player.agent.get('/api/character-templates').query({ gameSystem: ENABLED });
    expect(listed.status).toBe(200);
    expect((listed.body.templates as { gameSystem: string }[]).length).toBeGreaterThan(0);
    expect((listed.body.templates as { gameSystem: string }[]).every((template) => template.gameSystem === ENABLED)).toBe(true);

    for (const gameSystem of ['not-installed-here', 'toString', '__proto__']) {
      const res = await player.agent.get('/api/character-templates').query({ gameSystem });
      expect(res.status).toBe(400);
      expect(res.body).toEqual(NOT_SUPPORTED);
    }
  });

  it('answers a disabled package to a stranger as a package that is not installed, and lists it for a member of a campaign on it', async () => {
    const unknown = await stranger.agent.get('/api/character-templates').query({ gameSystem: 'not-installed-here' });
    const disabled = await stranger.agent.get('/api/character-templates').query({ gameSystem: DISABLED });
    expect(disabled.status).toBe(unknown.status);
    expect(disabled.body).toEqual(unknown.body);
    expect(disabled.status).toBe(400);
    expect(disabled.body).toEqual(NOT_SUPPORTED);

    expect((await player.agent.get('/api/character-templates').query({ gameSystem: DISABLED })).status).toBe(200);
  });
});

describe('the starting sheets of a package', () => {
  it('are served by name, the blank one and each preset, begun from the fields\' defaults', async () => {
    const WITH_DEFAULT = 'pkg-chars-default';
    await installPackage(WITH_DEFAULT, { change: (pkg) => put(pkg, 'sheet.sections.2.fields.2.default', 3) });
    try {
      const blank = await player.agent.get(`/api/characters/templates/${WITH_DEFAULT}/blank`);
      expect(blank.status).toBe(200);
      expect(blank.body).toEqual({
        message: 'Template retrieved successfully', name: 'Blank sheet', description: '', gameSystem: WITH_DEFAULT, data: { grit: 50, knack: 50, nerve: 50, tinker: 0, hammer: 0, luck: 3 },
      });
      const pilot = await player.agent.get(`/api/characters/templates/${WITH_DEFAULT}/pilot`);
      expect(pilot.status).toBe(200);
      expect(pilot.body).toEqual({
        message: 'Template retrieved successfully',
        name: 'Harbour pilot',
        description: 'Quick hands and a steady eye for weather.',
        gameSystem: WITH_DEFAULT,
        data: { grit: 40, knack: 65, nerve: 55, tinker: 0, hammer: 0, luck: 3, calling: 'pilot' },
      });
      // A character made from it passes the package's schema.
      const made = await player.agent.post('/api/characters').send({ name: 'Maren Tolk', gameSystem: WITH_DEFAULT, data: pilot.body.data });
      expect(made.status).toBe(201);
    } finally {
      await uninstallPackage(WITH_DEFAULT);
    }
  });

  it.each(['no-such-preset', 'constructor', 'toString', '__proto__', 'hasOwnProperty'])('answer 404 for a name the package has no preset of: %s', async (name) => {
    const res = await player.agent.get(`/api/characters/templates/${ENABLED}/${name}`);
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Template Not Found');
  });

  it('answer a disabled package as one that is not installed, but for someone with a campaign or a character on it', async () => {
    const stranger = await signedIn('Stranger');
    for (const system of [DISABLED, 'not-installed-here', 'toString']) {
      const res = await stranger.agent.get(`/api/characters/templates/${system}/blank`);
      expect(res.status).toBe(400);
      expect(res.body).toEqual(NOT_SUPPORTED);
    }
    // The player is in a campaign on it.
    const member = await player.agent.get(`/api/characters/templates/${DISABLED}/blank`);
    expect(member.status).toBe(200);
    expect(member.body.gameSystem).toBe(DISABLED);
  });

  it('carry a preset\'s lists as the package wrote them', async () => {
    const WITH_LIST = 'pkg-chars-list';
    await installPackage(WITH_LIST, { change: (pkg) => push(pkg, 'presets', { name: 'laden', label: 'Laden', data: { cargo: [{ id: 'c1', text: 'Sea chest' }] } }) });
    try {
      const laden = await player.agent.get(`/api/characters/templates/${WITH_LIST}/laden`);
      expect(laden.body.data).toEqual({ grit: 50, knack: 50, nerve: 50, tinker: 0, hammer: 0, cargo: [{ id: 'c1', text: 'Sea chest' }] });
    } finally {
      await uninstallPackage(WITH_LIST);
    }
  });
});

describe('a character file exported under another version of the package', () => {
  /** A sheet a file of version 0.9.0 could hold: values this version narrowed, took away or never had. */
  const FROM_FILE = {
    name: 'Ignored',
    grit: 140,
    calling: 'harpooner',
    motto_old: 'Read the water first.',
    tools: [{ id: 'r1', tool: 'Adze', sharpness: 3 }],
    trades: { rig: { value: 20 }, splice: { value: 40 } },
    story: 'Born on the tide flats',
  };

  it('is created, every value this version has no place for kept in the record with the file\'s version, by its part or its key, and the answer counts them', async () => {
    const res = await player.agent.post('/api/characters').send({ name: 'Maren Tolk', gameSystem: ENABLED, packageVersion: '0.9.0', data: FROM_FILE });
    expect(res.status).toBe(201);
    expect(res.body.valuesMoved).toBe(5);
    const data = res.body.character.data as Sheet;
    expect(data).toMatchObject({ name: 'Maren Tolk', tools: [{ id: 'r1', tool: 'Adze' }], trades: { rig: { value: 20 } }, story: 'Born on the tide flats' });
    expect(data).not.toHaveProperty('grit');
    expect(data).not.toHaveProperty('calling');
    expect(data).not.toHaveProperty('motto_old');
    const retired = data.retired as Record<string, { label: string; value: unknown; version: string }>;
    expect(Object.keys(retired).sort()).toEqual(['calling', 'grit', 'motto_old', 'tools', 'trades']);
    expect(Object.values(retired).every((value) => value.version === '0.9.0')).toBe(true);
    expect(retired.grit).toMatchObject({ label: 'Grit', value: 140, type: 'number' });
    expect(retired.calling).toMatchObject({ label: 'Calling', value: 'harpooner', type: 'select' });
    expect(retired.motto_old).toMatchObject({ label: 'motto_old', value: 'Read the water first.' });
    expect(retired.tools).toMatchObject({ label: 'Tools', value: [{ id: 'r1', sharpness: 3 }], type: 'table' });
    expect(retired.trades).toMatchObject({ value: { splice: { value: 40 } } });
    expect((await stored(res.body.character.id)).data).toEqual(data);
  });

  it('labels what it keeps with a newer version the file names; a create that names no version is held to the schema, as a save is', async () => {
    const newer = await player.agent.post('/api/characters').send({ name: 'Maren', gameSystem: ENABLED, packageVersion: '2.1.0', data: { grit: 150 } });
    expect(newer.status).toBe(201);
    expect(newer.body.character.data.retired).toEqual({ grit: valueOff('Grit', 150, '2.1.0', { type: 'number' }) });
    const unnamed = await player.agent.post('/api/characters').send({ name: 'Maren', gameSystem: ENABLED, data: { grit: 150 } });
    expect(unnamed.status).toBe(400);
    expect(unnamed.body).not.toHaveProperty('valuesMoved');
    const wrong = await player.agent.post('/api/characters').send({ name: 'Maren', gameSystem: ENABLED, packageVersion: '1.0', data: {} });
    expect(wrong.status).toBe(400);
  });

  it('never stores the file\'s own record, nor a key that could be no part, and keeps a player from planting a value for the GM', async () => {
    const res = await player.agent.post('/api/characters').send({
      name: 'Maren', gameSystem: ENABLED, campaignId: enabledCampaign, packageVersion: '0.9.0',
      data: JSON.parse('{"__proto__": {"grit": 1}, "Grit": 5, "constructor": 1, "retired": {"planted": {"label": "x", "value": 1, "version": "1.0.0", "retiredAt": "2026-01-01T00:00:00.000Z"}}, "gm_notes": 7, "luck": 3}') as Sheet,
    });
    expect(res.status).toBe(201);
    const data = res.body.character.data as Sheet;
    expect(data).toMatchObject({ luck: 3 });
    expect(data).not.toHaveProperty('retired');
    expect(Object.keys(data).sort()).toEqual(['luck', 'name', 'playerName']);
  });

  it('keeps a value for the GM, marked as the GM\'s, when the GM creates it in the campaign', async () => {
    const res = await gm.agent.post('/api/characters').send({ name: 'Harbour master', gameSystem: ENABLED, campaignId: enabledCampaign, packageVersion: '1.0.0', data: { gm_notes: 7 } });
    expect(res.status).toBe(201);
    expect(res.body.character.data.retired).toEqual({ gm_notes: valueOff('GM\'s notes', 7, '1.0.0', { gmOnly: true, type: 'longtext' }) });
  });

  it('makes a template that keeps what has no place, and never a value of a part only the GM reads', async () => {
    const res = await gm.agent.post('/api/character-templates').send({
      name: 'From an old file', gameSystem: ENABLED, packageVersion: '0.9.0', data: { grit: 140, gm_notes: 7, motto_old: 'Steady' },
    });
    expect(res.status).toBe(201);
    expect(res.body.valuesMoved).toBe(2);
    const retired = res.body.data.retired as Record<string, unknown>;
    expect(Object.keys(retired).sort()).toEqual(['grit', 'motto_old']);
    await prisma.characterTemplate.delete({ where: { id: res.body.id } });
  });
});
