/**
 * An update of a game system package that takes away or changes parts the
 * stored sheets hold values in, and restoring the version it replaced.
 *
 * The update goes through, and in its transaction every character and
 * character template on the package has each value the new version has no
 * place for moved into its sheet's `retired` record; everything else stays
 * as stored. The preview and the answer count them. Restoring the previous
 * version is an update back to it, which brings the values back, and keeps
 * the definition it replaced so that a second restore goes forward again.
 * The record is the server's: a request's is never stored, and a value of a
 * part only the GM reads reaches nobody else. Still refused: a part only
 * the GM reads that everyone would read, and a record that would grow past
 * its limit. One sheet that cannot be written leaves everything as it was.
 *
 * That one is refused by a trigger on the characters' table, so the file runs
 * in a schema of its own, where no other file waits for that table.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { dropOwnSchema } from '../../__tests__/helpers/onOwnSchema';
import { randomBytes } from 'crypto';
import request from 'supertest';
import type { Socket as ClientSocket } from 'socket.io-client';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { createWsTestServer, waitForEvent, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import type { GameSystemChangedBroadcast } from '../adminGameSystems';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { bytesOf, exampleCopy, push, put } from '../../validators/systemPackage/__fixtures__/refused/cases';
import type { JsonValue } from '../../validators/systemPackage/canonical';
import { ADMIN_MFA_POLICY_MESSAGE, resetAdminMfaPolicyCache } from '../../services/adminMfaPolicy';
import { PACKAGE_RETIRED_MAX_BYTES } from '../../game-systems/retiredValues';
import { toJson } from '../../utils/prisma-json';
import { creatureField, withCreature } from '../../__tests__/helpers/creaturePackage';
import logger from '../../utils/logger';

jest.setTimeout(120_000);

type Json = { [key: string]: JsonValue };
type Sheet = Record<string, unknown>;
type Agent = ReturnType<typeof request.agent>;
type Member = { id: string; agent: Agent };

const app = createTestApp();
const DAY = 24 * 60 * 60 * 1000;
const ROOT = '/api/admin/game-systems';

const users: string[] = [];
const campaigns: string[] = [];
const systems: string[] = [];

let admin: Member;
let gm: Member;
let owner: Member;
let other: Member;
let spectator: Member;
let campaignId: string;
let server: WsTestServer;

async function signedIn(opts: Parameters<typeof createTestUser>[0]): Promise<Member> {
  const user = await createTestUser(opts);
  users.push(user.id);
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
  return { id: user.id, agent };
}

const sections = (pkg: Json): Json[] => (pkg.sheet as Json).sections as Json[];

function part(pkg: Json, id: string): Json {
  for (const section of sections(pkg)) {
    if (section.id === id && section.type !== 'group') return section;
    for (const field of (section.fields as Json[] | undefined) ?? []) if (field.id === id) return field;
  }
  throw new Error(`no part ${id}`);
}

function removePart(pkg: Json, id: string): void {
  for (const section of sections(pkg)) {
    const fields = (section.fields as Json[] | undefined) ?? [];
    const at = fields.findIndex((field) => field.id === id);
    if (at >= 0) fields.splice(at, 1);
  }
  (pkg.sheet as Json).sections = sections(pkg).filter((section) => section.id !== id || section.type === 'group');
}

/** The example under `id`, with `change` made to it, as a file's bytes. */
function fileOf(id: string, change: (pkg: Json) => void = () => {}): Buffer {
  const pkg = exampleCopy();
  pkg.id = id;
  change(pkg);
  return bytesOf(pkg);
}

/**
 * Version 2.0.0 of the example: the motto, the GM's notes and the Swim row
 * taken away, Grit no higher than 30, the Practised column taken away, and
 * Cargo no longer ticked.
 */
const V2 = (pkg: Json): void => {
  pkg.version = '2.0.0';
  removePart(pkg, 'motto');
  removePart(pkg, 'gm_notes');
  part(pkg, 'grit').max = 30;
  delete part(pkg, 'grit').default;
  for (const preset of pkg.presets as Json[]) delete (preset.data as Json).grit;
  const trades = part(pkg, 'trades');
  trades.fixedRows = (trades.fixedRows as Json[]).filter((row) => row.id !== 'swim');
  // Total reads Practised, so it goes with it.
  trades.columns = (trades.columns as Json[]).filter((column) => column.id !== 'practised' && column.id !== 'total');
  delete part(pkg, 'cargo').checkable;
};

const send = (agent: Agent, method: 'post' | 'put', url: string, bytes: Buffer): request.Test =>
  agent[method](url).attach('file', bytes, { filename: 'package.json', contentType: 'application/json' });

function newId(): string {
  const id = `pkg-${randomBytes(8).toString('hex')}`;
  systems.push(id);
  return id;
}

async function imported(): Promise<string> {
  const id = newId();
  expect((await send(admin.agent, 'post', ROOT, fileOf(id))).status).toBe(201);
  return id;
}

/** What the GM wrote in the GM's notes; found nowhere else on the sheet. */
const GM_WROTE = 'Owes the lighthouse keeper a favour';

/** A sheet of the example with every part filled in. */
const FILLED: Sheet = {
  themeColor: '#336699',
  playerName: 'Ines',
  name: 'Maren Tolk',
  calling: 'pilot',
  motto: 'Read the water first.',
  veteran: true,
  grit: 40,
  knack: 65,
  nerve: 55,
  strain: { current: 3 },
  luck: 12,
  debts: 'Owes the harbourmaster a barrel.',
  stamina: { current: 6 },
  trades: { caulk: { value: 40, practised: true }, swim: { value: 25 } },
  tools: [{ id: 'row-1', tool: 'Adze', condition: 'sound', edge: 3 }],
  cargo: [{ id: 'entry-1', text: 'Rope', checked: true }, { id: 'entry-2', text: 'Tar' }],
  story: 'Came ashore in the spring.',
  gm_notes: GM_WROTE,
};

/** The keys V2 changes, and so the only ones whose stored value may differ afterwards. */
const CHANGED_BY_V2 = ['motto', 'gm_notes', 'grit', 'trades', 'cargo', 'retired'];

/** The owner's character in the campaign, as stored. */
async function characterOn(id: string, data: Sheet = FILLED, userId = owner.id) {
  const character = await prisma.character.create({ data: { userId, campaignId, name: 'Maren Tolk', gameSystem: id, data: toJson(data) } });
  await prisma.campaignMembership.update({ where: { userId_campaignId: { userId, campaignId } }, data: { characterIds: { push: character.id } } });
  return character;
}

const storedSheet = async (characterId: string): Promise<Sheet> =>
  (await prisma.character.findUniqueOrThrow({ where: { id: characterId } })).data as Sheet;

/** Each top-level value of a stored sheet as the database writes it out. */
async function storedText(table: 'Character' | 'CharacterTemplate', id: string): Promise<Map<string, string>> {
  const rows = table === 'Character'
    ? await prisma.$queryRaw<{ key: string; value: string }[]>`SELECT key, value::text AS value FROM "Character", jsonb_each(data) WHERE id = ${id}`
    : await prisma.$queryRaw<{ key: string; value: string }[]>`SELECT key, value::text AS value FROM "CharacterTemplate", jsonb_each(data) WHERE id = ${id}`;
  return new Map(rows.map((row) => [row.key, row.value]));
}

const RETIRED_V2 = {
  motto: { label: 'Motto', value: 'Read the water first.', version: '1.0.0', retiredAt: expect.any(String), type: 'text' },
  gm_notes: { label: "GM's notes", value: GM_WROTE, version: '1.0.0', retiredAt: expect.any(String), gmOnly: true, type: 'longtext' },
  grit: { label: 'Grit', value: 40, version: '1.0.0', retiredAt: expect.any(String), type: 'number' },
  trades: {
    label: 'Trades', value: { caulk: { practised: true }, swim: { value: 25 } }, version: '1.0.0', retiredAt: expect.any(String), type: 'table',
    columns: [{ id: 'value', label: 'Value', type: 'number' }, { id: 'practised', label: 'Practised', type: 'boolean' }],
    rows: [{ id: 'caulk', label: 'Caulk' }, { id: 'swim', label: 'Swim' }],
  },
  cargo: { label: 'Cargo', value: [{ id: 'entry-1', checked: true }], version: '1.0.0', retiredAt: expect.any(String), type: 'list' },
};

const logged = (id: string) => prisma.systemLog.findMany({
  where: { context: { path: ['packageId'], equals: id } },
  orderBy: { createdAt: 'asc' },
  select: { level: true, message: true, context: true },
});

beforeAll(async () => {
  await prisma.systemLog.updateMany({ where: { message: ADMIN_MFA_POLICY_MESSAGE }, data: { createdAt: new Date(Date.now() - 30 * DAY) } });
  if ((await prisma.systemLog.count({ where: { message: ADMIN_MFA_POLICY_MESSAGE } })) === 0) {
    await prisma.systemLog.create({ data: { level: 'INFO', message: ADMIN_MFA_POLICY_MESSAGE, createdAt: new Date(Date.now() - 30 * DAY) } });
  }
  resetAdminMfaPolicyCache();
  // One after another: sign-ins at once are refused as too many password checks.
  admin = await signedIn({ role: 'ADMIN', displayName: 'Retirement admin' });
  gm = await signedIn({ displayName: 'Retirement GM' });
  owner = await signedIn({ displayName: 'Retirement owner' });
  other = await signedIn({ displayName: 'Retirement player' });
  spectator = await signedIn({ displayName: 'Retirement spectator' });
  const campaign = await createTestCampaign(gm.id, { name: 'Retirement table' });
  campaignId = campaign.id;
  campaigns.push(campaignId);
  await prisma.campaignMembership.createMany({
    data: [
      { userId: gm.id, campaignId, role: 'GM', characterIds: [] },
      { userId: owner.id, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: other.id, campaignId, role: 'PLAYER', characterIds: [] },
      { userId: spectator.id, campaignId, role: 'SPECTATOR', characterIds: [] },
    ],
  });
  server = await createWsTestServer();
});

afterAll(async () => {
  try {
    await server?.close();
    await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS retirement_test_refuses ON "Character"');
    await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS retirement_test_refuses()');
    await prisma.character.deleteMany({ where: { gameSystem: { in: systems } } });
    await prisma.characterTemplate.deleteMany({ where: { gameSystem: { in: systems } } });
    await cleanupCampaigns(campaigns);
    await prisma.installedGameSystem.deleteMany({ where: { id: { in: systems }, builtIn: false } });
    await prisma.systemLog.deleteMany({ where: { userId: { in: users } } });
    await cleanupUsers(users);
  } finally {
    await dropOwnSchema();
  }
});

describe('an update that takes away or changes parts a sheet holds values in', () => {
  it('goes through, and moves each value the new version has no place for into the record, in every character and template', async () => {
    const id = await imported();
    const character = await characterOn(id);
    const template = await prisma.characterTemplate.create({ data: { name: 'Start', gameSystem: id, data: toJson({ ...FILLED, gm_notes: undefined, playerName: undefined }) } });
    const untouched = await characterOn(id, { name: 'Tam Wick', knack: 30, story: 'Never left the harbour.' });
    const before = await storedText('Character', character.id);
    const untouchedBefore = await prisma.character.findUniqueOrThrow({ where: { id: untouched.id } });

    const res = await send(admin.agent, 'put', `${ROOT}/${id}`, fileOf(id, V2));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      message: 'Game system updated',
      characters: 2,
      characterTemplates: 1,
      retiredValues: { characters: { moved: 1, back: 0 }, characterTemplates: { moved: 1, back: 0 }, overLimit: 0 },
    });

    const sheet = await storedSheet(character.id);
    for (const key of ['motto', 'gm_notes', 'grit']) expect(sheet).not.toHaveProperty(key);
    expect(sheet.trades).toEqual({ caulk: { value: 40 } });
    expect(sheet.cargo).toEqual([{ id: 'entry-1', text: 'Rope' }, { id: 'entry-2', text: 'Tar' }]);
    expect(sheet.retired).toEqual(RETIRED_V2);

    // Every other part as the database held it before, byte for byte.
    const after = await storedText('Character', character.id);
    for (const [key, text] of before) if (!CHANGED_BY_V2.includes(key)) expect({ key, text: after.get(key) }).toEqual({ key, text });

    const templateSheet = (await prisma.characterTemplate.findUniqueOrThrow({ where: { id: template.id } })).data as Sheet;
    expect(templateSheet).not.toHaveProperty('motto');
    expect(Object.keys(templateSheet.retired as Sheet).sort()).toEqual(['cargo', 'grit', 'motto', 'trades']);

    // A sheet with nothing to move is not written at all.
    expect(await prisma.character.findUniqueOrThrow({ where: { id: untouched.id } })).toEqual(untouchedBefore);
    expect((await prisma.character.findUniqueOrThrow({ where: { id: character.id } })).updatedAt.getTime()).toBeGreaterThan(character.updatedAt.getTime());
  });

  it('the preview says how many characters and templates will have values moved, and nothing is written', async () => {
    const id = await imported();
    const character = await characterOn(id);
    await characterOn(id, { name: 'Tam Wick' });
    await prisma.characterTemplate.create({ data: { name: 'Start', gameSystem: id, data: toJson({ name: 'Start', motto: 'Steady' }) } });

    const preview = await send(admin.agent, 'post', `${ROOT}/preview`, fileOf(id, V2));
    expect(preview.status).toBe(200);
    expect(preview.body.summary.installed).toMatchObject({
      characters: 2,
      characterTemplates: 1,
      updateRefused: false,
      refusal: null,
      retiredValues: { characters: { moved: 1, back: 0 }, characterTemplates: { moved: 1, back: 0 }, overLimit: 0 },
    });
    expect(await storedSheet(character.id)).toEqual(FILLED);
  });

  it('a GM-only part that everyone would read goes through: its value moves to the record as the GM\'s, and every other value stays', async () => {
    const id = await imported();
    const character = await characterOn(id);
    const res = await send(admin.agent, 'put', `${ROOT}/${id}`, fileOf(id, (pkg) => { pkg.version = '1.1.0'; delete part(pkg, 'gm_notes').gmOnly; }));
    expect(res.status).toBe(200);
    const { gm_notes: gmNotes, ...rest } = FILLED;
    const sheet = await storedSheet(character.id);
    expect(sheet).toEqual({ ...rest, retired: { gm_notes: expect.objectContaining({ value: gmNotes, gmOnly: true, version: '1.0.0' }) } });
    expect((await prisma.installedGameSystem.findUniqueOrThrow({ where: { id } })).version).toBe('1.1.0');
  });

  it('is refused while a sheet\'s record would grow past its limit, and nothing is changed', async () => {
    const id = await imported();
    // A record a few bytes inside its limit, which any value that moves takes past it.
    const full = { label: 'Old', value: 'x'.repeat(PACKAGE_RETIRED_MAX_BYTES - 100), version: '0.9.0', retiredAt: '2026-01-01T00:00:00.000Z' };
    const character = await characterOn(id, { ...FILLED, retired: { old: full } });
    const template = await prisma.characterTemplate.create({ data: { name: 'Full start', gameSystem: id, data: toJson({ name: 'Start', motto: 'Steady', retired: { old: full } }) } });
    const kept = await characterOn(id);
    const ownerRow = await prisma.user.findUniqueOrThrow({ where: { id: owner.id }, select: { displayName: true, email: true } });
    // Each sheet that holds the update back is named, the characters with their owners.
    const blocking = [
      { kind: 'character', id: character.id, name: 'Maren Tolk', owner: { displayName: ownerRow.displayName, email: ownerRow.email } },
      { kind: 'characterTemplate', id: template.id, name: 'Full start', owner: null },
    ];

    const preview = await send(admin.agent, 'post', `${ROOT}/preview`, fileOf(id, V2));
    expect(preview.body.summary.installed).toMatchObject({ updateRefused: true, refusal: 'retiredFull', retiredValues: { overLimit: 2, overLimitSheets: blocking } });

    const res = await send(admin.agent, 'put', `${ROOT}/${id}`, fileOf(id, V2));
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      error: 'Conflict',
      message: 'This update would move values from characters or character templates on this game system into their values no longer on the sheet, and some of them already keep as many there as a sheet can. Nothing was changed.',
      retiredValues: { overLimit: 2, overLimitSheets: blocking },
    });
    expect((await storedSheet(character.id)).retired).toEqual({ old: full });
    expect(await storedSheet(kept.id)).toEqual(FILLED);
    expect((await prisma.installedGameSystem.findUniqueOrThrow({ where: { id } })).version).toBe('1.0.0');
  });

  it('names at most 20 of the sheets that hold an update back, with how many there are', async () => {
    const id = await imported();
    // A record a few bytes inside its limit, which any value that moves takes past it.
    const full = { label: 'Old', value: 'x'.repeat(PACKAGE_RETIRED_MAX_BYTES - 100), version: '0.9.0', retiredAt: '2026-01-01T00:00:00.000Z' };
    await prisma.characterTemplate.createMany({
      data: Array.from({ length: 22 }, (_, n) => ({ name: `Full ${n}`, gameSystem: id, data: toJson({ name: 'Start', motto: 'Steady', retired: { old: full } }) })),
    });
    const res = await send(admin.agent, 'put', `${ROOT}/${id}`, fileOf(id, V2));
    expect(res.status).toBe(409);
    expect(res.body.retiredValues.overLimit).toBe(22);
    expect(res.body.retiredValues.overLimitSheets).toHaveLength(20);
  });

  it('changes nothing when one sheet cannot be written', async () => {
    const id = await imported();
    const first = await characterOn(id);
    const failing = await characterOn(id);
    const row = await prisma.installedGameSystem.findUniqueOrThrow({ where: { id } });
    await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION retirement_test_refuses() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'refused for the test'; END; $$ LANGUAGE plpgsql`);
    await prisma.$executeRawUnsafe(`CREATE TRIGGER retirement_test_refuses BEFORE UPDATE ON "Character" FOR EACH ROW WHEN (OLD.id = '${failing.id}') EXECUTE FUNCTION retirement_test_refuses()`);
    const error = jest.spyOn(logger, 'error').mockImplementation(() => logger);
    try {
      const res = await send(admin.agent, 'put', `${ROOT}/${id}`, fileOf(id, V2));
      expect(res.status).toBe(500);
      expect(res.body).toEqual({ error: 'Internal Server Error', message: 'Failed to update the game system. Try again in a moment.' });
    } finally {
      error.mockRestore();
      await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS retirement_test_refuses ON "Character"');
    }
    expect(await storedSheet(first.id)).toEqual(FILLED);
    expect(await storedSheet(failing.id)).toEqual(FILLED);
    expect(await prisma.installedGameSystem.findUniqueOrThrow({ where: { id } })).toEqual(row);
    expect((await logged(id)).map((entry) => entry.message)).toEqual([expect.stringContaining('Imported')]);
  });

  it('writes the counts to the activity log', async () => {
    const id = await imported();
    await characterOn(id);
    expect((await send(admin.agent, 'put', `${ROOT}/${id}`, fileOf(id, V2))).status).toBe(200);
    expect((await logged(id)).at(-1)).toEqual({
      level: 'INFO',
      message: `Updated the game system package ${id} from version 1.0.0 to 2.0.0`,
      context: expect.objectContaining({ charactersMoved: 1, charactersBack: 0, templatesMoved: 0, templatesBack: 0 }),
    });
  });
});

describe('restoring the previous version', () => {
  it('previews the update back, then makes it: the values come back, and a second restore goes forward again', async () => {
    const id = await imported();
    const character = await characterOn(id);
    expect((await send(admin.agent, 'put', `${ROOT}/${id}`, fileOf(id, V2))).status).toBe(200);
    const v2 = await prisma.installedGameSystem.findUniqueOrThrow({ where: { id } });

    const preview = await admin.agent.get(`${ROOT}/${id}/restore`);
    expect(preview.status).toBe(200);
    expect(preview.body.summary).toMatchObject({ id, version: '1.0.0' });
    expect(preview.body.summary.installed).toMatchObject({
      version: '2.0.0', updateRefused: false,
      retiredValues: { characters: { moved: 0, back: 1 }, characterTemplates: { moved: 0, back: 0 }, overLimit: 0 },
    });
    expect((await prisma.installedGameSystem.findUniqueOrThrow({ where: { id } })).version).toBe('2.0.0');

    const listed = async () => ((await admin.agent.get(ROOT)).body.systems as { id: string; previousVersion: string | null }[]).find((system) => system.id === id);
    expect(await listed()).toMatchObject({ version: '2.0.0', previousVersion: '1.0.0' });

    const restored = await admin.agent.post(`${ROOT}/${id}/restore`);
    expect(restored.status).toBe(200);
    expect(restored.body.system).toMatchObject({ version: '1.0.0', previousVersion: '2.0.0' });
    expect(await listed()).toMatchObject({ version: '1.0.0', previousVersion: '2.0.0' });
    expect(restored.body).toMatchObject({
      message: 'Game system restored',
      system: { id, version: '1.0.0' },
      retiredValues: { characters: { moved: 0, back: 1 }, characterTemplates: { moved: 0, back: 0 }, overLimit: 0 },
    });
    expect(await storedSheet(character.id)).toEqual(FILLED);
    const row = await prisma.installedGameSystem.findUniqueOrThrow({ where: { id } });
    expect(row.previousDefinition).toEqual(v2.definition);

    // The second restore is the update to 2.0.0 again.
    const forward = await admin.agent.post(`${ROOT}/${id}/restore`);
    expect(forward.status).toBe(200);
    expect(forward.body.system.version).toBe('2.0.0');
    expect((await storedSheet(character.id)).retired).toEqual(RETIRED_V2);
    expect((await prisma.installedGameSystem.findUniqueOrThrow({ where: { id } })).checksum).toBe(v2.checksum);

    expect((await logged(id)).map((entry) => entry.message)).toEqual([
      `Imported the game system package ${id}, version 1.0.0`,
      `Updated the game system package ${id} from version 1.0.0 to 2.0.0`,
      `Restored the game system package ${id} to version 1.0.0, from version 2.0.0`,
      `Restored the game system package ${id} to version 2.0.0, from version 1.0.0`,
    ]);
  });

  it('after two updates in a row, puts back the version the last one replaced, one step at a time', async () => {
    const id = await imported();
    const character = await characterOn(id);
    // 2.0.0 takes the motto away; 3.0.0 also holds Grit to 30.
    const v2 = (pkg: Json): void => { pkg.version = '2.0.0'; removePart(pkg, 'motto'); };
    const v3 = (pkg: Json): void => {
      v2(pkg);
      pkg.version = '3.0.0';
      part(pkg, 'grit').max = 30;
      delete part(pkg, 'grit').default;
      for (const preset of pkg.presets as Json[]) delete (preset.data as Json).grit;
    };
    expect((await send(admin.agent, 'put', `${ROOT}/${id}`, fileOf(id, v2))).status).toBe(200);
    expect((await send(admin.agent, 'put', `${ROOT}/${id}`, fileOf(id, v3))).status).toBe(200);
    expect(Object.keys((await storedSheet(character.id)).retired as Sheet).sort()).toEqual(['grit', 'motto']);

    // Back to 2.0.0: Grit comes back, the motto, which 2.0.0 has no place for either, stays.
    const back = await admin.agent.post(`${ROOT}/${id}/restore`);
    expect(back.body.system).toMatchObject({ version: '2.0.0' });
    const sheet = await storedSheet(character.id);
    expect(sheet.grit).toBe(40);
    expect(Object.keys(sheet.retired as Sheet)).toEqual(['motto']);

    // Again: forward to 3.0.0, never back to 1.0.0.
    const forward = await admin.agent.post(`${ROOT}/${id}/restore`);
    expect(forward.body.system).toMatchObject({ version: '3.0.0' });
    expect(Object.keys((await storedSheet(character.id)).retired as Sheet).sort()).toEqual(['grit', 'motto']);
  });

  it('is held to the same rules as an update: one that would show everyone a part only the GM reads moves its values to the record as the GM\'s', async () => {
    const id = await imported();
    // 1.1.0 makes the debts the GM's; going back shows them to everyone.
    expect((await send(admin.agent, 'put', `${ROOT}/${id}`, fileOf(id, (pkg) => { pkg.version = '1.1.0'; part(pkg, 'debts').gmOnly = true; }))).status).toBe(200);
    const character = await characterOn(id);
    const preview = await admin.agent.get(`${ROOT}/${id}/restore`);
    expect(preview.body.summary.installed).toMatchObject({ updateRefused: false, refusal: null, retiredValues: { characters: { moved: 1, back: 0 } } });
    const res = await admin.agent.post(`${ROOT}/${id}/restore`);
    expect(res.status).toBe(200);
    expect((await prisma.installedGameSystem.findUniqueOrThrow({ where: { id } })).version).toBe('1.0.0');
    const { debts, ...rest } = FILLED;
    expect(await storedSheet(character.id)).toEqual({ ...rest, retired: { debts: expect.objectContaining({ value: debts, gmOnly: true, version: '1.1.0' }) } });
  });

  it('is refused for a package with no earlier version, a system CozyVTT ships and an id not installed, by an administrator alone', async () => {
    const id = await imported();
    const row = ((await admin.agent.get(ROOT)).body.systems as { id: string; previousVersion: string | null }[]).find((system) => system.id === id);
    expect(row?.previousVersion).toBeNull();
    const none = { error: 'Conflict', message: 'This game system has no earlier version to restore. Nothing was changed.' };
    expect((await admin.agent.get(`${ROOT}/${id}/restore`)).body).toEqual(none);
    const post = await admin.agent.post(`${ROOT}/${id}/restore`);
    expect({ status: post.status, body: post.body }).toEqual({ status: 409, body: none });
    expect((await admin.agent.post(`${ROOT}/FIFTH_EDITION/restore`)).status).toBe(409);
    expect((await admin.agent.get(`${ROOT}/${newId()}/restore`)).status).toBe(404);
    for (const member of [gm, owner]) {
      expect((await member.agent.get(`${ROOT}/${id}/restore`)).status).toBe(403);
      expect((await member.agent.post(`${ROOT}/${id}/restore`)).status).toBe(403);
    }
    expect((await request(app).post(`${ROOT}/${id}/restore`)).status).toBe(401);
  });
});

describe('the open pages of the campaigns on the package', () => {
  it('are told of an update and of a restore, each campaign on it and no other', async () => {
    const id = await imported();
    const onIt = await createTestCampaign(gm.id, { name: 'On the package', gameSystem: id });
    campaigns.push(onIt.id);
    await prisma.campaignMembership.create({ data: { userId: gm.id, campaignId: onIt.id, role: 'GM', characterIds: [] } });
    const cookie = await server.loginAs(gm.id);
    const atIt = await server.connectAndAuth(cookie, onIt.id);
    const elsewhere = await server.connectAndAuth(cookie, campaignId);
    const heardElsewhere: unknown[] = [];
    elsewhere.on('gameSystem.changed', (event: unknown) => heardElsewhere.push(event));
    try {
      const updated = waitForEvent<GameSystemChangedBroadcast>(atIt, 'gameSystem.changed');
      expect((await send(admin.agent, 'put', `${ROOT}/${id}`, fileOf(id, V2))).status).toBe(200);
      expect(await updated).toEqual({ campaignId: onIt.id, gameSystem: id, change: 'updated' });

      const restored = waitForEvent<GameSystemChangedBroadcast>(atIt, 'gameSystem.changed');
      expect((await admin.agent.post(`${ROOT}/${id}/restore`)).status).toBe(200);
      expect(await restored).toEqual({ campaignId: onIt.id, gameSystem: id, change: 'restored' });

      // The same file again changes nothing, and tells nobody. Anything sent goes before the answer.
      const heardAfter: unknown[] = [];
      atIt.on('gameSystem.changed', (event: unknown) => heardAfter.push(event));
      expect((await send(admin.agent, 'put', `${ROOT}/${id}`, fileOf(id))).body.message).toBe('This is the package already installed. Nothing was changed.');
      await new Promise((resolve) => { setTimeout(resolve, 300); });
      expect({ heardAfter, heardElsewhere }).toEqual({ heardAfter: [], heardElsewhere: [] });
    } finally {
      atIt.disconnect();
      elsewhere.disconnect();
    }
  });
});

describe('the open pages of a campaign not on the package', () => {
  it('are told of an update that wrote a token on one of its maps; a campaign it wrote nothing of is told nothing', async () => {
    const id = newId();
    expect((await send(admin.agent, 'post', ROOT, fileOf(id, withCreature()))).status).toBe(201);
    // A campaign on no system, with a token labelled with the package from before a stat block had to name its campaign's.
    const notOn = await createTestCampaign(gm.id, { name: 'Not on the package' });
    campaigns.push(notOn.id);
    await prisma.campaignMembership.create({ data: { userId: gm.id, campaignId: notOn.id, role: 'GM', characterIds: [] } });
    const eel = {
      gameSystem: id, ac: 0, speed: '', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, hpMax: 34, notes: '', values: { grit: 61, nerve: 283 },
    };
    await prisma.map.create({
      data: {
        campaignId: notOn.id, name: 'Quay', imageUrl: '', baseLayerUrl: '', width: 20, height: 20, gridSize: 50, annotations: [], wallSegments: [],
        tokens: toJson([{ id: 'eel-1', name: 'Harbour eel', imageUrl: '', position: { x: 2, y: 2 }, size: { width: 1, height: 1 }, rotation: 0, layer: 'token', visible: true, conditions: [], type: 'npc', statBlock: eel }]),
      },
    });
    const cookie = await server.loginAs(gm.id);
    const atIt = await server.connectAndAuth(cookie, notOn.id);
    const elsewhere = await server.connectAndAuth(cookie, campaignId);
    const heardElsewhere: unknown[] = [];
    elsewhere.on('gameSystem.changed', (event: unknown) => heardElsewhere.push(event));
    try {
      const updated = waitForEvent<GameSystemChangedBroadcast>(atIt, 'gameSystem.changed');
      const narrowed = fileOf(id, (pkg) => { pkg.version = '2.0.0'; withCreature((creatures) => { creatureField(creatures, 'nerve').max = 200; })(pkg); });
      expect((await send(admin.agent, 'put', `${ROOT}/${id}`, narrowed)).status).toBe(200);
      expect(await updated).toEqual({ campaignId: notOn.id, gameSystem: id, change: 'updated' });
      await new Promise((resolve) => { setTimeout(resolve, 300); });
      expect(heardElsewhere).toEqual([]);
    } finally {
      atIt.disconnect();
      elsewhere.disconnect();
    }
  });
});

describe('the record is the server\'s', () => {
  /** A package updated to V2 with the owner's character on it, and the character. */
  async function updatedCharacter(): Promise<{ id: string; characterId: string }> {
    const id = await imported();
    const character = await characterOn(id);
    expect((await send(admin.agent, 'put', `${ROOT}/${id}`, fileOf(id, V2))).status).toBe(200);
    return { id, characterId: character.id };
  }

  const FORGED = { motto: { label: 'Motto', value: 'Forged', version: '1.0.0', retiredAt: '2026-01-01T00:00:00.000Z' } };

  it('a value only the GM read never reaches the owner, another player, a spectator or someone signed out', async () => {
    const { characterId } = await updatedCharacter();
    const asGm = await gm.agent.get(`/api/characters/${characterId}`);
    expect(JSON.stringify(asGm.body)).toContain(GM_WROTE);
    for (const member of [owner, other, spectator]) {
      const res = await member.agent.get(`/api/characters/${characterId}`);
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toContain(GM_WROTE);
      expect(res.body.character.data.retired).toEqual({ ...RETIRED_V2, gm_notes: undefined });
    }
    expect(JSON.stringify((await request(app).get(`/api/characters/${characterId}`)).body)).not.toContain(GM_WROTE);
    expect(JSON.stringify((await owner.agent.get('/api/characters')).body)).not.toContain(GM_WROTE);
  });

  it('nor anyone but the GM at the table, when the sheet is saved', async () => {
    const { characterId } = await updatedCharacter();
    const sockets: [string, ClientSocket][] = [];
    try {
      for (const [name, member] of [['gm', gm], ['owner', owner], ['other', other], ['spectator', spectator]] as [string, Member][]) {
        sockets.push([name, await server.connectAndAuth(await server.loginAs(member.id), campaignId)]);
      }
      const heard = sockets.map(([name, socket]) => [name, waitForEvent<{ character: { data: Sheet } }>(socket, 'character.updated')] as const);
      const saved = await owner.agent.put(`/api/characters/${characterId}`).send({ data: { ...(await storedSheet(characterId)), retired: undefined, knack: 70 } });
      expect(saved.status).toBe(200);
      expect(JSON.stringify(saved.body)).not.toContain(GM_WROTE);
      for (const [name, event] of heard) {
        const payload = await event;
        expect({ name, gm: JSON.stringify(payload).includes(GM_WROTE) }).toEqual({ name, gm: name === 'gm' });
      }
    } finally {
      for (const [, socket] of sockets) socket.disconnect();
    }
  });

  it('a change of hit points at the table keeps the record, and sends nothing of it', async () => {
    const { characterId } = await updatedCharacter();
    // Stamina's maximum is worked out from Grit, which the update emptied: a Grit the new version takes gives it one.
    await prisma.character.update({ where: { id: characterId }, data: { data: toJson({ ...(await storedSheet(characterId)), grit: 20 }) } });
    const socket = await server.connectAndAuth(await server.loginAs(gm.id), campaignId);
    try {
      const heard = waitForEvent<{ hp: { current: number } }>(socket, 'character.hp.updated');
      socket.emit('character.hp.update', { characterId, delta: -1 });
      expect((await heard).hp.current).toBe(5);
    } finally {
      socket.disconnect();
    }
    const sheet = await storedSheet(characterId);
    expect(sheet.stamina).toEqual({ current: 5 });
    expect(sheet.retired).toEqual(RETIRED_V2);
  });

  it('a character that enters another campaign leaves the GM\'s values behind, as it leaves the GM-only parts; a copy takes the rest of the record', async () => {
    const { id, characterId } = await updatedCharacter();
    const copy = await owner.agent.post(`/api/characters/${characterId}/copy`);
    expect(copy.status).toBe(201);
    const copied = await storedSheet(copy.body.character.id as string);
    expect(copied.retired).toEqual({ ...RETIRED_V2, gm_notes: undefined });
    expect(JSON.stringify(copy.body)).not.toContain(GM_WROTE);

    const elsewhere = await createTestCampaign(owner.id, { name: 'Elsewhere', gameSystem: id });
    campaigns.push(elsewhere.id);
    await prisma.campaignMembership.create({ data: { userId: owner.id, campaignId: elsewhere.id, role: 'GM', characterIds: [] } });
    const moved = await owner.agent.post(`/api/characters/${characterId}/assign`).send({ campaignId: elsewhere.id });
    expect(moved.status).toBe(200);
    expect(JSON.stringify(moved.body)).not.toContain(GM_WROTE);
    expect((await storedSheet(characterId)).retired).toEqual({ ...RETIRED_V2, gm_notes: undefined });
  });

  it('a player\'s save keeps the GM\'s values and the whole record, whatever it sent for it', async () => {
    const { characterId } = await updatedCharacter();
    const sent = (await owner.agent.get(`/api/characters/${characterId}`)).body.character.data as Sheet;
    const res = await owner.agent.put(`/api/characters/${characterId}`).send({ data: { ...sent, knack: 70, retired: FORGED } });
    expect(res.status).toBe(200);
    const sheet = await storedSheet(characterId);
    expect(sheet.knack).toBe(70);
    expect(sheet.retired).toEqual(RETIRED_V2);
  });

  it('the GM\'s save keeps the record too, whatever it sent for it', async () => {
    const { characterId } = await updatedCharacter();
    const res = await gm.agent.put(`/api/characters/${characterId}`).send({ data: { name: 'Maren Tolk', knack: 70, retired: FORGED } });
    expect(res.status).toBe(200);
    expect((await storedSheet(characterId)).retired).toEqual(RETIRED_V2);
  });

  it('a new character, a copy of a file and a template take no record from a request', async () => {
    const id = await imported();
    const created = await owner.agent.post('/api/characters').send({ name: 'Maren Tolk', gameSystem: id, data: { name: 'Maren Tolk', retired: FORGED } });
    expect(created.status).toBe(201);
    expect(await storedSheet(created.body.character.id as string)).not.toHaveProperty('retired');

    const template = await owner.agent.post('/api/character-templates').send({ name: 'Start', gameSystem: id, data: { name: 'Start', retired: FORGED } });
    expect(template.status).toBe(201);
    expect((await prisma.characterTemplate.findUniqueOrThrow({ where: { id: template.body.id as string } })).data).not.toHaveProperty('retired');

    const updatedTemplate = await owner.agent.put(`/api/character-templates/${template.body.id as string}`).send({ data: { name: 'Start', retired: FORGED } });
    expect(updatedTemplate.status).toBe(200);
    expect((await prisma.characterTemplate.findUniqueOrThrow({ where: { id: template.body.id as string } })).data).not.toHaveProperty('retired');
  });

  it('a template\'s save keeps the record it holds', async () => {
    const id = await imported();
    const template = await prisma.characterTemplate.create({ data: { name: 'Start', gameSystem: id, data: toJson({ name: 'Start', motto: 'Steady' }), createdById: owner.id } });
    expect((await send(admin.agent, 'put', `${ROOT}/${id}`, fileOf(id, V2))).status).toBe(200);
    const record = ((await prisma.characterTemplate.findUniqueOrThrow({ where: { id: template.id } })).data as Sheet).retired;
    expect(record).toMatchObject({ motto: { value: 'Steady' } });
    const res = await owner.agent.put(`/api/character-templates/${template.id}`).send({ data: { name: 'Start', knack: 20, retired: FORGED } });
    expect(res.status).toBe(200);
    expect(((await prisma.characterTemplate.findUniqueOrThrow({ where: { id: template.id } })).data as Sheet).retired).toEqual(record);
    expect(res.body.data.retired).toEqual(record);
  });
});

describe('a page opened before the update saves the sheet it holds', () => {
  it('a save of the version it loaded is refused as stale, and nothing is put back', async () => {
    const id = await imported();
    const character = await characterOn(id);
    const loaded = (await owner.agent.get(`/api/characters/${character.id}`)).body.character as { data: Sheet; updatedAt: string };
    expect((await send(admin.agent, 'put', `${ROOT}/${id}`, fileOf(id, V2))).status).toBe(200);

    const stale = await owner.agent.put(`/api/characters/${character.id}`).send({ data: { ...loaded.data, knack: 70 }, updatedAt: loaded.updatedAt });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('CHARACTER_CHANGED');
    expect((await storedSheet(character.id)).retired).toEqual(RETIRED_V2);
  });

  it('a save of the old sheet with no version to check brings back no value that left, and keeps the record', async () => {
    const id = await imported();
    const character = await characterOn(id);
    const loaded = (await owner.agent.get(`/api/characters/${character.id}`)).body.character as { data: Sheet };
    expect((await send(admin.agent, 'put', `${ROOT}/${id}`, fileOf(id, V2))).status).toBe(200);

    // Grit 40 no longer fits: the save is refused, with nothing stored.
    const refused = await owner.agent.put(`/api/characters/${character.id}`).send({ data: loaded.data });
    expect(refused.status).toBe(400);
    expect((await storedSheet(character.id)).retired).toEqual(RETIRED_V2);

    // The motto's part is gone: the value sent for it is not stored, and the record is kept.
    const { grit: _grit, trades: _trades, ...rest } = loaded.data;
    const saved = await owner.agent.put(`/api/characters/${character.id}`).send({ data: rest });
    expect(saved.status).toBe(200);
    const sheet = await storedSheet(character.id);
    expect(sheet).not.toHaveProperty('motto');
    expect(sheet).not.toHaveProperty('grit');
    expect(sheet.retired).toEqual(RETIRED_V2);
  });

  it('a change of hit points at the table made by the definition an update has just replaced is not stored', async () => {
    // Stamina with temporary points, so that both events have something to write.
    const id = newId();
    expect((await send(admin.agent, 'post', ROOT, fileOf(id, (pkg) => { part(pkg, 'stamina').temporary = true; }))).status).toBe(201);
    const character = await characterOn(id);
    // The row is replaced and the registry not told yet, as between an update's commit and its reload.
    await prisma.installedGameSystem.update({ where: { id }, data: { checksum: 'e'.repeat(64) } });
    const socket = await server.connectAndAuth(await server.loginAs(gm.id), campaignId);
    try {
      for (const [event, payload] of [['character.hp.update', { characterId: character.id, delta: -1 }], ['character.hp.temporary', { characterId: character.id, temporary: 2 }]] as const) {
        const refused = waitForEvent<{ message: string }>(socket, 'error');
        socket.emit(event, payload);
        expect((await refused).message).toBe('This game system was updated while your change was being saved. Nothing was saved. Try again.');
      }
    } finally {
      socket.disconnect();
    }
    expect(await storedSheet(character.id)).toEqual(FILLED);
  });

  it('a save checked against the definition an update has just replaced is not stored', async () => {
    const id = await imported();
    const character = await characterOn(id);
    // The row is replaced and the registry not told yet, as between an update's commit and its reload.
    const next = JSON.parse(fileOf(id, V2).toString('utf8')) as Json;
    await prisma.installedGameSystem.update({ where: { id }, data: { definition: toJson(next), version: '2.0.0', checksum: 'f'.repeat(64) } });
    const res = await owner.agent.put(`/api/characters/${character.id}`).send({ data: { ...FILLED, gm_notes: undefined } });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('GAME_SYSTEM_CHANGED');
    expect(await storedSheet(character.id)).toEqual(FILLED);
  });
});

describe('discarding a value no longer on the sheet', () => {
  /** A package updated to V2 with the owner's character on it, and the character. */
  async function updated(): Promise<{ id: string; characterId: string }> {
    const id = await imported();
    const character = await characterOn(id);
    expect((await send(admin.agent, 'put', `${ROOT}/${id}`, fileOf(id, V2))).status).toBe(200);
    return { id, characterId: character.id };
  }
  const NOT_KEPT = { error: 'Not Found', message: 'No such value is kept on this sheet.' };
  const discard = (agent: Agent | ReturnType<typeof request>, characterId: string, partId: string) =>
    agent.delete(`/api/characters/${characterId}/retired/${partId}`);

  it('by the owner: the whole entry goes, and the answer is the sheet as the owner reads it with its new version', async () => {
    const { characterId } = await updated();
    const before = await prisma.character.findUniqueOrThrow({ where: { id: characterId } });
    const res = await discard(owner.agent, characterId, 'grit');
    expect(res.status).toBe(200);
    expect(res.body.character.data.retired).toEqual({ ...RETIRED_V2, grit: undefined, gm_notes: undefined });
    expect(JSON.stringify(res.body)).not.toContain(GM_WROTE);
    const after = await prisma.character.findUniqueOrThrow({ where: { id: characterId } });
    expect((after.data as Sheet).retired).toEqual({ ...RETIRED_V2, grit: undefined });
    expect(new Date(res.body.character.updatedAt).getTime()).toBe(after.updatedAt.getTime());
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
    // The open editor saves on the version the answer gave without being told it is stale.
    const saved = await owner.agent.put(`/api/characters/${characterId}`).send({ data: { name: 'Maren Tolk', knack: 70 }, updatedAt: res.body.character.updatedAt });
    expect(saved.status).toBe(200);
  });

  it('by the GM, a GM-only entry too; the table is told as for a save', async () => {
    const { characterId } = await updated();
    const socket = await server.connectAndAuth(await server.loginAs(other.id), campaignId);
    try {
      const told = waitForEvent<{ character: { data: Sheet } }>(socket, 'character.updated');
      const res = await discard(gm.agent, characterId, 'gm_notes');
      expect(res.status).toBe(200);
      expect((await told).character.data.retired).toEqual({ ...RETIRED_V2, gm_notes: undefined });
    } finally {
      socket.disconnect();
    }
    expect((await storedSheet(characterId)).retired).toEqual({ ...RETIRED_V2, gm_notes: undefined });
  });

  it('a GM-only entry asked for by the owner, any entry by another player or a spectator, and an entry not kept are all answered alike', async () => {
    const { characterId } = await updated();
    for (const [agent, part] of [[owner.agent, 'gm_notes'], [other.agent, 'grit'], [spectator.agent, 'grit'], [owner.agent, 'luck'], [gm.agent, 'luck']] as const) {
      const res = await discard(agent, characterId, part);
      expect({ part, status: res.status, body: res.body }).toEqual({ part, status: 404, body: NOT_KEPT });
    }
    expect((await request(app).delete(`/api/characters/${characterId}/retired/grit`)).status).toBe(401);
    expect((await storedSheet(characterId)).retired).toEqual(RETIRED_V2);
  });

  it('an entry with values only the GM read and values everyone read loses, by the owner, only those the owner reads', async () => {
    const { characterId } = await updated();
    const mixed = {
      label: 'Motto', value: 'Open', version: '1.0.0', retiredAt: '2026-02-01T00:00:00.000Z', type: 'text',
      earlier: [{ label: 'Motto', value: 'For the GM', version: '0.9.0', retiredAt: '2026-01-01T00:00:00.000Z', gmOnly: true }],
    };
    await prisma.character.update({ where: { id: characterId }, data: { data: toJson({ ...(await storedSheet(characterId)), retired: { motto: mixed } }) } });
    expect((await discard(owner.agent, characterId, 'motto')).status).toBe(200);
    expect((await storedSheet(characterId)).retired).toEqual({ motto: { label: 'Motto', value: 'For the GM', version: '0.9.0', retiredAt: '2026-01-01T00:00:00.000Z', gmOnly: true } });
  });

  it('refuses a part id that is no id', async () => {
    const { characterId } = await updated();
    for (const part of ['Not%20an%20id', '__proto__', 'x'.repeat(41)]) {
      const res = await discard(owner.agent, characterId, part);
      expect({ part, status: res.status }).toEqual({ part, status: 400 });
    }
  });

  it('from a template, by whoever may edit it and nobody else', async () => {
    const id = await imported();
    const template = await prisma.characterTemplate.create({ data: { name: 'Start', gameSystem: id, data: toJson({ name: 'Start', motto: 'Steady' }), createdById: owner.id } });
    expect((await send(admin.agent, 'put', `${ROOT}/${id}`, fileOf(id, V2))).status).toBe(200);
    const refused = await other.agent.delete(`/api/character-templates/${template.id}/retired/motto`);
    expect({ status: refused.status, body: refused.body }).toEqual({ status: 404, body: NOT_KEPT });
    const res = await owner.agent.delete(`/api/character-templates/${template.id}/retired/motto`);
    expect(res.status).toBe(200);
    expect(res.body.data).not.toHaveProperty('retired');
    expect((await prisma.characterTemplate.findUniqueOrThrow({ where: { id: template.id } })).data).not.toHaveProperty('retired');
  });

  it('beside a save made at the same moment: both are kept, one after the other', async () => {
    const { characterId } = await updated();
    const [saved, discarded] = await Promise.all([
      owner.agent.put(`/api/characters/${characterId}`).send({ data: { name: 'Maren Tolk', knack: 71 } }),
      discard(owner.agent, characterId, 'grit'),
    ]);
    expect([saved.status, discarded.status]).toEqual([200, 200]);
    const sheet = await storedSheet(characterId);
    expect(sheet.knack).toBe(71);
    expect(sheet.retired).toEqual({ ...RETIRED_V2, grit: undefined });
  });
});

describe('a column made one worked out for each row, and back', () => {
  /** Version 2.0.0 of the example, its Tools table's Edge column worked out from Grit. */
  const WORKED_EDGE = (pkg: Json): void => {
    pkg.version = '2.0.0';
    put(pkg, 'sheet.sections.5.columns.2', { id: 'edge', label: 'Edge', type: 'computed', formula: 'floor(grit / 10)' });
  };
  const RETIRED_EDGE = {
    tools: {
      label: 'Tools', value: [{ id: 'row-1', edge: 3 }], version: '1.0.0', retiredAt: expect.any(String), type: 'table',
      columns: [{ id: 'edge', label: 'Edge', type: 'number' }],
    },
  };

  it('the preview names the column among those the table no longer stores, the update moves its cells to the record, and a restore brings them back', async () => {
    const id = await imported();
    const character = await characterOn(id);

    const preview = await send(admin.agent, 'post', `${ROOT}/preview`, fileOf(id, WORKED_EDGE));
    expect(preview.status).toBe(200);
    expect(preview.body.summary.installed).toMatchObject({
      updateRefused: false,
      retiredValues: { characters: { moved: 1, back: 0 }, characterTemplates: { moved: 0, back: 0 }, overLimit: 0 },
      changes: {
        changed: [{ id: 'tools', type: 'table', label: 'Tools', section: null, changes: [{ kind: 'columnsRemoved', columns: [{ id: 'edge', label: 'Edge' }] }] }],
        widened: [],
      },
    });
    expect(await storedSheet(character.id)).toEqual(FILLED);

    expect((await send(admin.agent, 'put', `${ROOT}/${id}`, fileOf(id, WORKED_EDGE))).status).toBe(200);
    const updated = await storedSheet(character.id);
    expect(updated.tools).toEqual([{ id: 'row-1', tool: 'Adze', condition: 'sound' }]);
    expect(updated.retired).toEqual(RETIRED_EDGE);
    const { tools: _tools, ...rest } = FILLED;
    expect(updated).toEqual({ ...rest, tools: [{ id: 'row-1', tool: 'Adze', condition: 'sound' }], retired: RETIRED_EDGE });

    const back = await admin.agent.get(`${ROOT}/${id}/restore`);
    expect(back.body.summary.installed).toMatchObject({
      retiredValues: { characters: { moved: 0, back: 1 }, characterTemplates: { moved: 0, back: 0 }, overLimit: 0 },
      changes: {
        changed: [],
        widened: [{ id: 'tools', type: 'table', label: 'Tools', section: null, widenings: [{ kind: 'columnsAdded', columns: [{ id: 'edge', label: 'Edge' }] }] }],
      },
    });
    expect((await admin.agent.post(`${ROOT}/${id}/restore`)).status).toBe(200);
    expect(await storedSheet(character.id)).toEqual(FILLED);
  });

  it('an update that only adds one, or changes its formula, moves nothing and names nothing', async () => {
    const id = await imported();
    const character = await characterOn(id);
    const added = (pkg: Json): void => {
      pkg.version = '1.1.0';
      push(pkg, 'sheet.sections.5.columns', { id: 'reach', label: 'Reach', type: 'computed', formula: 'edge * 2' });
    };
    const preview = await send(admin.agent, 'post', `${ROOT}/preview`, fileOf(id, added));
    expect(preview.body.summary.installed).toMatchObject({
      retiredValues: { characters: { moved: 0, back: 0 }, characterTemplates: { moved: 0, back: 0 }, overLimit: 0 },
      changes: { added: [], removed: [], changed: [], widened: [] },
    });
    expect((await send(admin.agent, 'put', `${ROOT}/${id}`, fileOf(id, added))).status).toBe(200);
    expect(await storedSheet(character.id)).toEqual(FILLED);
    const reformed = (pkg: Json): void => {
      added(pkg);
      pkg.version = '1.2.0';
      put(pkg, 'sheet.sections.5.columns.3.formula', 'edge + 1');
    };
    expect((await send(admin.agent, 'put', `${ROOT}/${id}`, fileOf(id, reformed))).body).toMatchObject({
      retiredValues: { characters: { moved: 0, back: 0 }, characterTemplates: { moved: 0, back: 0 }, overLimit: 0 },
    });
    expect(await storedSheet(character.id)).toEqual(FILLED);
  });

  it('a stored sheet of 1,000 rows sharing one id, each with a cell of the wrong kind under one, is previewed, updated and restored', async () => {
    const id = await imported();
    expect((await send(admin.agent, 'put', `${ROOT}/${id}`, fileOf(id, WORKED_EDGE))).status).toBe(200);
    const rows = Array.from({ length: 1_000 }, () => ({ id: 'same', tool: 'Adze', edge: 'sharp' }));
    const character = await characterOn(id, { ...FILLED, tools: rows });
    const back = await admin.agent.get(`${ROOT}/${id}/restore`);
    expect(back.status).toBe(200);
    expect(back.body.summary.installed.updateRefused).toBe(false);
    expect((await admin.agent.post(`${ROOT}/${id}/restore`)).status).toBe(200);
    const sheet = await storedSheet(character.id);
    expect(sheet.tools).toEqual(rows.map(({ edge: _edge, ...kept }) => kept));
    expect(sheet).toMatchObject({ retired: { tools: { value: rows.map(({ edge }) => ({ id: 'same', edge })) } } });
  });
});
